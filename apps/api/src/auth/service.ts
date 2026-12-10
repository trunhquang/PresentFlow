import type { Pool, PoolClient } from 'pg';
import type { VerifyIdentity } from './oidc.js';
import { guestPattern, tokenDigest, uuidPattern } from './credentials.js';
import { ended, forbidden, notFound, unauthorized } from './errors.js';

export type Role = 'host' | 'participant' | 'projector';
export type Principal =
  | { kind: 'user'; userId: string; teacherEntitled: boolean; expiresAt: number }
  | { kind: 'guest'; credentialId: string; membershipId: string; sessionId: string; role: 'participant' | 'projector'; expiresAt: number };
export type Capability = 'snapshot' | 'slide' | 'asset' | 'host_command' | 'receipt' | 'note' | 'socket';
type Queryable = Pick<Pool,'query'> | Pick<PoolClient,'query'>;
export interface SessionAccess { sessionId: string; membershipId: string; role: Role; state: 'live' | 'ended'; currentSlideId: string }
type AccessRow = { session_id: string; membership_id: string; role: Role; state: 'live' | 'ended'; current_slide_id: string };

export class AuthService {
  constructor(private readonly pool: Pool, private readonly verifyIdentity: VerifyIdentity) {}
  async authenticate(token: unknown): Promise<Principal> {
    if (typeof token !== 'string' || token.length < 1 || token.length > 8192) throw unauthorized();
    if (guestPattern.test(token)) {
      const { rows } = await this.pool.query<{
        credential_id: string; membership_id: string; session_id: string;
        role: 'participant' | 'projector'; expires_at: Date;
      }>(`
        SELECT c.id AS credential_id,m.id AS membership_id,m.session_id,m.role,c.expires_at
        FROM guest_credentials c JOIN memberships m
          ON (m.id,m.session_id,m.role)=(c.membership_id,c.session_id,c.member_role)
        WHERE c.token_hash=$1 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
          AND m.revoked_at IS NULL AND m.role IN ('participant','projector')
      `,[tokenDigest(token)]);
      const row=rows[0];
      if (!row || row.expires_at.getTime()<=Date.now()) throw unauthorized();
      return {kind:'guest',credentialId:row.credential_id,membershipId:row.membership_id,
        sessionId:row.session_id,role:row.role,expiresAt:row.expires_at.getTime()};
    }
    // Namespace separation: a malformed opaque token is not a JWT.
    if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw unauthorized();
    const identity = await this.verifyIdentity(token);
    const {rows}=await this.pool.query<{id:string;teacher_entitled:boolean}>(
      'SELECT id,teacher_entitled FROM users WHERE oidc_issuer=$1 AND oidc_subject=$2',
      [identity.issuer,identity.subject]);
    const row=rows[0];
    if (!row || identity.expiresAt<=Date.now()) throw unauthorized();
    return {kind:'user',userId:row.id,teacherEntitled:row.teacher_entitled,expiresAt:identity.expiresAt};
  }

  async requireTeacher(principal: Principal, db: Queryable = this.pool, lock = false): Promise<string> {
    if (principal.expiresAt <= Date.now()) throw unauthorized();
    if (principal.kind !== 'user') throw forbidden();
    // Re-read entitlement; avoid trusting stale claims/principal.
    const {rows}=await db.query('SELECT id FROM users WHERE id=$1 AND teacher_entitled=true'+(lock?' FOR SHARE':''),[principal.userId]);
    if (!rows[0]) throw forbidden();
    if (principal.expiresAt <= Date.now()) throw unauthorized();
    return principal.userId;
  }

  // Internal, session-scoped decision only. Resource routes do not exist yet.
  // Revalidate inside the same transaction as future protected writes/reads and
  // lock relevant session/membership rows where required (F001-05/06/07/09).
  async requireSession(principal: Principal, sessionId: string, capability: Capability,
      db: Queryable = this.pool, lock: 'none'|'read'|'write' = 'none'): Promise<SessionAccess> {
    if (principal.expiresAt <= Date.now()) throw unauthorized();
    if (!uuidPattern.test(sessionId)) throw notFound();
    let rows: AccessRow[];
    if (principal.kind === 'guest') {
      if (principal.sessionId !== sessionId) throw notFound();
      ({rows}=await db.query<AccessRow>(`
        SELECT s.id AS session_id,m.id AS membership_id,m.role,s.state,s.current_slide_id
        FROM guest_credentials c JOIN memberships m
          ON (m.id,m.session_id,m.role)=(c.membership_id,c.session_id,c.member_role)
        JOIN sessions s ON s.id=m.session_id AND s.room_id=m.room_id
        WHERE c.id=$1 AND m.id=$2 AND s.id=$3 AND c.revoked_at IS NULL
          AND c.expires_at>clock_timestamp() AND m.revoked_at IS NULL
          AND m.role IN ('participant','projector')
        ${lock==='write'?'FOR UPDATE OF s FOR SHARE OF m,c':lock==='read'?'FOR SHARE OF s,m,c':''}
      `,[principal.credentialId,principal.membershipId,sessionId]));
    } else {
      ({rows}=await db.query<AccessRow>(`
        SELECT s.id AS session_id,m.id AS membership_id,m.role,s.state,s.current_slide_id
        FROM memberships m JOIN sessions s ON s.id=m.session_id AND s.room_id=m.room_id
        JOIN rooms r ON r.id=s.room_id JOIN users u ON u.id=m.user_id
        WHERE s.id=$1 AND u.id=$2 AND m.revoked_at IS NULL AND m.role='host'
          AND u.teacher_entitled=true AND r.owner_user_id=u.id
        ${lock==='write'?'FOR UPDATE OF s FOR SHARE OF m,u,r':lock==='read'?'FOR SHARE OF s,m,u,r':''}
      `,[sessionId,principal.userId]));
    }
    const row=rows[0];
    if (!row) throw notFound();
    if (principal.expiresAt <= Date.now()) throw unauthorized();
    if ((capability==='host_command' || capability==='receipt') && row.role!=='host') throw forbidden();
    if (capability==='note' && row.role!=='participant') throw forbidden();
    if (row.state==='ended' && capability!=='snapshot' && capability!=='receipt') throw ended();
    return {sessionId:row.session_id,membershipId:row.membership_id,role:row.role,
      state:row.state,currentSlideId:row.current_slide_id};
  }

  // Policy primitive for a specific slide. No content is returned. Authorization
  // and protected retrieval must be atomic when F001-07 implements the route.
  async requireSlide(principal: Principal, sessionId: string, slideId: string,
      capability: 'slide'|'asset'|'note', db: Queryable = this.pool, lock: 'none'|'read' = 'none'): Promise<SessionAccess> {
    if (!uuidPattern.test(slideId)) throw notFound();
    const access=await this.requireSession(principal,sessionId,capability,db,lock);
    if (access.role==='projector' && slideId!==access.currentSlideId) throw notFound();
    const {rows}=await db.query(`
      SELECT 1 FROM sessions s JOIN slides d ON d.revision_id=s.deck_revision_id
      WHERE s.id=$1 AND d.id=$2 AND s.state='live'
        AND ($3='host' OR ($3='projector' AND s.current_slide_id=d.id)
          OR ($3='participant' AND EXISTS(
             SELECT 1 FROM releases r WHERE r.session_id=s.id AND r.slide_id=d.id)))
    `,[sessionId,slideId,access.role]);
    if (!rows[0]) throw notFound();
    return access;
  }
}
