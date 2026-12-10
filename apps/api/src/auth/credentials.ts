import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { Pool, PoolClient } from 'pg';
import { AuthError, notFound, unauthorized } from './errors.js';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const guestPattern = /^pfg1_[A-Za-z0-9_-]{43}$/;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function bearer(header: unknown): string {
  if (typeof header !== 'string' || header.length > 8192) throw unauthorized();
  const m = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(header);
  if (!m?.[1]) throw unauthorized();
  return m[1];
}
export function tokenDigest(token: string): Buffer {
  return createHash('sha256').update(token,'utf8').digest();
}
export function joinSecret(value: string | undefined): Buffer {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('JOIN_CODE_HMAC_SECRET must be base64url');
  const secret = Buffer.from(value,'base64url');
  if (secret.length < 32 || secret.toString('base64url') !== value) throw new Error('JOIN_CODE_HMAC_SECRET requires at least 32 random bytes');
  return secret;
}
export function newJoinCode(): string {
  return Array.from(randomBytes(12), b => alphabet[b & 31]!).join('');
}
export function normalizeJoinCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{12}$/.test(code)) throw notFound();
  return code;
}
export function joinCodeDigest(secret: Buffer, code: string): Buffer {
  return createHmac('sha256',secret).update('join:v1:').update(normalizeJoinCode(code)).digest();
}

// Called before any join-code lookup, including malformed codes. Pool autocommit
// makes a failed join consume its allowance, not roll it back. request.ip must be
// the trusted network source; never read X-Forwarded-For directly. F001-05 invokes this from the join onRequest hook.
export async function consumeJoinAttempt(pool: Pool, secret: Buffer, sourceIp: string): Promise<void> {
  if (!isIP(sourceIp)) throw new AuthError(429,'JOIN_RATE_LIMITED');
  const key = createHmac('sha256',secret).update('source:v1:').update(sourceIp.toLowerCase()).digest();
  const global = createHmac('sha256',secret).update('join-global:v1').digest();
  const { rows } = await pool.query<{ scope: string; attempts: number }>(`
    WITH bucket AS (SELECT date_trunc('minute',clock_timestamp()) AS start),
      global_attempt AS (
        INSERT INTO join_attempt_windows(scope,key_digest,window_start,attempts)
        SELECT 'global',$1::bytea,start,1 FROM bucket
        ON CONFLICT (scope,key_digest,window_start) DO UPDATE
          SET attempts=LEAST(join_attempt_windows.attempts+1,1201)
        RETURNING window_start,attempts
      )
    INSERT INTO join_attempt_windows(scope,key_digest,window_start,attempts)
      SELECT 'source',$2::bytea,window_start,1 FROM global_attempt WHERE attempts<=1200
    ON CONFLICT (scope,key_digest,window_start) DO UPDATE
      SET attempts=LEAST(join_attempt_windows.attempts+1,121)
    RETURNING scope,attempts
  `,[global,key]);
  if (rows.length !== 1 || rows.some(row=>row.attempts > 120)) {
    throw new AuthError(429,'JOIN_RATE_LIMITED');
  }
}

// F001-05 calls this only inside its trusted join transaction, AFTER verifying
// the code and creating participant membership. Never expose as a public API.
// Projector credential issuance belongs to 004. No host opaque credentials.
export async function issueParticipantCredential(client: PoolClient, membershipId: string) {
  const token = 'pfg1_' + randomBytes(32).toString('base64url');
  const { rows } = await client.query<{ expires_at: Date }>(`
    INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at)
    SELECT $1,m.id,m.session_id,'participant',$2,clock_timestamp()+interval '4 hours'
    FROM memberships m JOIN sessions s ON s.id=m.session_id
    WHERE m.id=$3 AND m.role='participant' AND m.revoked_at IS NULL
      AND s.state='live' AND s.join_expires_at>clock_timestamp()
    RETURNING expires_at
  `,[randomUUID(),tokenDigest(token),membershipId]);
  if (!rows[0]) throw notFound();
  return {token,expiresAt:rows[0].expires_at.toISOString()};
}

// Run only against the application database, with a bounded retention policy.
export async function pruneJoinAttempts(pool: Pool): Promise<void> {
  await pool.query("DELETE FROM join_attempt_windows WHERE window_start<clock_timestamp()-interval '24 hours'");
}
