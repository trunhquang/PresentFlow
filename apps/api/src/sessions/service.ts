import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AuthService, type Principal, type Role } from '../auth/service.js';
import { AuthError, ended, notFound } from '../auth/errors.js';
import { consumeJoinAttempt, issueParticipantCredential, joinCodeDigest, newJoinCode, uuidPattern } from '../auth/credentials.js';

type EndedSnapshot={sessionId:string;state:'ended';sequence:number};
type SlideDto={slideId:string;title:string;body:string;authorizedAssetIds:string[]};
type ReleasedSlide={slideId:string;ordinal:number};
type LiveSnapshot={sessionId:string;state:'live';sequence:number;currentSlideId:string;currentSlide:SlideDto;releasedSlides?:ReleasedSlide[]};
export type Snapshot=EndedSnapshot|LiveSnapshot;
export type SlideCommand={commandId:string;expectedSequence:number}&(
  {action:'next'|'previous'}|{action:'jump';slideId:string}
);
export type SlideReceipt={commandId:string;sequence:number;currentSlideId:string};
type EndInput={commandId:string;expectedSequence:number};
type SessionRow={id:string;state:'live'|'ended';sequence:string;current_slide_id:string};
const badInput=()=>new AuthError(422,'INVALID_INPUT');
const conflict=()=>new AuthError(409,'COMMAND_CONFLICT');
const stale=()=>new AuthError(409,'STALE_SEQUENCE');
function identifier(value:string):string {
  if(typeof value!=='string'||!uuidPattern.test(value))throw badInput();
  return value.toLowerCase();
}
function label(value:string,max:number):string {
  if(typeof value!=='string')throw badInput();
  const result=value.trim();
  if(!result||Array.from(result).length>max||/[\u0000-\u001f\u007f]/u.test(result))throw badInput();
  return result;
}
function sequence(value:string|number):number {
  const n=Number(value);
  if(!Number.isSafeInteger(n)||n<0)throw new Error('invalid stored sequence');
  return n;
}

export class RoomSessionService {
  constructor(private readonly pool:Pool,private readonly auth:AuthService,private readonly joinKey:Buffer){}
  private async transaction<T>(fn:(db:PoolClient)=>Promise<T>):Promise<T>{
    const db=await this.pool.connect();
    try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
    catch(e){await db.query('ROLLBACK');throw e;}
    finally{db.release();}
  }
  async countJoinAttempt(ip:string){await consumeJoinAttempt(this.pool,this.joinKey,ip);}

  async workspace(principal:Principal){
    return this.transaction(async db=>{
      const owner=await this.auth.requireTeacher(principal,db,true);
      // Bound the response and lock the selected rooms against owner changes.
      // Return only metadata, never codes, digests, note bodies or slide content.
      const rooms=await db.query<{id:string;name:string}>(
        'SELECT id,name FROM rooms WHERE owner_user_id=$1 ORDER BY created_at DESC,id LIMIT 101 FOR SHARE',[owner]);
      const selected=rooms.rows.slice(0,100),ids=selected.map(r=>r.id);
      const revisions=await db.query<{id:string;room_id:string;title:string;revision:number}>(`
        SELECT v.id,v.room_id,COALESCE(v.revision_title,d.title) AS title,v.revision FROM deck_revisions v
        JOIN decks d ON (d.id,d.room_id)=(v.deck_id,v.room_id)
        WHERE v.room_id=ANY($1::uuid[]) AND v.approved_at IS NOT NULL
        ORDER BY v.approved_at DESC,v.id LIMIT 201
      `,[ids]);
      const active=await db.query<{id:string;room_id:string;title:string}>(`
        SELECT s.id,s.room_id,COALESCE(v.revision_title,d.title) AS title FROM sessions s
        JOIN memberships m ON (m.session_id,m.room_id)=(s.id,s.room_id)
        JOIN deck_revisions v ON (v.id,v.room_id)=(s.deck_revision_id,s.room_id)
        JOIN decks d ON (d.id,d.room_id)=(v.deck_id,v.room_id)
        WHERE s.room_id=ANY($1::uuid[]) AND s.state='live'
          AND m.user_id=$2 AND m.role='host' AND m.revoked_at IS NULL
        ORDER BY s.created_at DESC,s.id LIMIT 201
      `,[ids,owner]);
      return {rooms:selected.map(r=>({roomId:r.id,name:r.name})),
        revisions:revisions.rows.slice(0,200).map(r=>({revisionId:r.id,roomId:r.room_id,title:r.title,revision:r.revision})),
        sessions:active.rows.slice(0,200).map(r=>({sessionId:r.id,roomId:r.room_id,title:r.title})),
        limited:rooms.rows.length>100||revisions.rows.length>200||active.rows.length>200};
    });
  }

  async createRoom(principal:Principal,name:string){
    const clean=label(name,120);
    return this.transaction(async db=>{
      const userId=await this.auth.requireTeacher(principal,db,true);
      const roomId=randomUUID();
      await db.query('INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,$3)',[roomId,userId,clean]);
      return {roomId,name:clean};
    });
  }

  async startSession(principal:Principal,roomId:string,revisionId:string){
    const rid=identifier(roomId),rev=identifier(revisionId);
    return this.transaction(async db=>{
      const userId=await this.auth.requireTeacher(principal,db,true);
      // Lock owner and revision before pinning it. The immutability trigger is the
      // second line of defense: approved slides/asset metadata cannot change.
      const room=await db.query('SELECT id FROM rooms WHERE id=$1 AND owner_user_id=$2 FOR SHARE',[rid,userId]);
      if(!room.rows[0])throw notFound();
      const revision=await db.query('SELECT id FROM deck_revisions WHERE id=$1 AND room_id=$2 AND approved_at IS NOT NULL FOR SHARE',[rev,rid]);
      if(!revision.rows[0])throw notFound();
      const slide=await db.query<{id:string}>('SELECT id FROM slides WHERE revision_id=$1 ORDER BY ordinal LIMIT 1',[rev]);
      if(!slide.rows[0])throw notFound();
      const first=slide.rows[0].id,sessionId=randomUUID(),hostId=randomUUID(),code=newJoinCode();
      const inserted=await db.query<{join_expires_at:Date}>(`
        INSERT INTO sessions(id,room_id,deck_revision_id,current_slide_id,join_code_digest,join_expires_at)
        VALUES($1,$2,$3,$4,$5,clock_timestamp()+interval '4 hours') RETURNING join_expires_at
      `,[sessionId,rid,rev,first,joinCodeDigest(this.joinKey,code)]);
      const expiry=inserted.rows[0]?.join_expires_at;
      if(!expiry)throw new Error('session insert failed');
      await db.query('INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)',[sessionId,rev,first]);
      await db.query("INSERT INTO memberships(id,session_id,room_id,user_id,role,display_name) VALUES($1,$2,$3,$4,'host','Giảng viên')",[hostId,sessionId,rid,userId]);
      await db.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,0,'session.changed')",[sessionId]);
      // Code is returned once; only its keyed digest is persisted.
      return {sessionId,joinCode:code,joinExpiresAt:expiry.toISOString(),snapshot:await this.readSnapshot(db,sessionId,'host')};
    });
  }

  // Caller must first count the attempt outside the transaction, even if its
  // request body/code is invalid. All joiners get participant credentials only.
  async join(code:string,displayName:string){
    const clean=label(displayName,120),digest=joinCodeDigest(this.joinKey,code);
    return this.transaction(async db=>{
      // Serialize join and end on the same session row. After waiting on an end
      // transaction, the WHERE clause is re-evaluated in READ COMMITTED.
      const found=await db.query<{id:string;room_id:string}>(`
        SELECT id,room_id FROM sessions WHERE join_code_digest=$1 AND state='live'
          AND join_expires_at>clock_timestamp() FOR UPDATE
      `,[digest]);
      const row=found.rows[0];if(!row)throw notFound();
      const member=randomUUID();
      await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'participant',$4)",[member,row.id,row.room_id,clean]);
      const credential=await issueParticipantCredential(db,member);
      return {sessionId:row.id,membershipId:member,role:'participant' as const,...credential,snapshot:await this.readSnapshot(db,row.id,'participant')};
    });
  }

  async snapshot(principal:Principal,sessionId:string):Promise<Snapshot>{
    const id=identifier(sessionId);
    return this.transaction(async db=>{
      // Both the access decision and the data read hold the session and relevant
      // membership/credential/entitlement locks until commit.
      const access=await this.auth.requireSession(principal,id,'snapshot',db,'read');
      return this.readSnapshot(db,id,access.role);
    });
  }

  private async readSnapshot(db:PoolClient,id:string,role:Role):Promise<Snapshot>{
    const {rows}=await db.query<SessionRow>('SELECT id,state,sequence,current_slide_id FROM sessions WHERE id=$1',[id]);
    const row=rows[0];if(!row)throw notFound();
    const seq=sequence(row.sequence);
    if(row.state==='ended')return {sessionId:id,state:'ended',sequence:seq};
    const d=await db.query<{id:string;title:string;body:string}>(`
      SELECT sl.id,sl.title,sl.body FROM sessions s JOIN slides sl
        ON (sl.id,sl.revision_id)=(s.current_slide_id,s.deck_revision_id)
      JOIN releases r ON r.session_id=s.id AND r.slide_id=sl.id WHERE s.id=$1
    `,[id]);
    const current=d.rows[0];if(!current)throw new Error('current release invariant broken');
    const a=await db.query<{id:string}>('SELECT id FROM assets WHERE slide_id=$1 ORDER BY id',[current.id]);
    const result:LiveSnapshot={sessionId:id,state:'live',sequence:seq,currentSlideId:current.id,
      currentSlide:{slideId:current.id,title:current.title,body:current.body,authorizedAssetIds:a.rows.map(x=>x.id)}};
    // Projector receives current content only; neither viewer DTO gets notes,
    // future titles/IDs, storage keys, whole deck or private next preview.
    if(role!=='projector'){
      const released=await db.query<{id:string;ordinal:number}>(`
        SELECT sl.id,sl.ordinal FROM releases r JOIN slides sl
          ON (sl.id,sl.revision_id)=(r.slide_id,r.deck_revision_id)
        WHERE r.session_id=$1 ORDER BY sl.ordinal
      `,[id]);
      result.releasedSlides=released.rows.map(x=>({slideId:x.id,ordinal:x.ordinal}));
    }
    return result;
  }

  async moveSlide(principal:Principal,sessionId:string,input:SlideCommand):Promise<SlideReceipt>{
    const sid=identifier(sessionId),commandId=identifier(input.commandId);
    if(!Number.isSafeInteger(input.expectedSequence)||input.expectedSequence<0)throw badInput();
    if(input.action!=='next'&&input.action!=='previous'&&input.action!=='jump')throw badInput();
    if(input.action!=='jump'&&'slideId' in input)throw badInput();
    const targetId=input.action==='jump'?identifier(input.slideId):null;
    // Hash normalized, typed payload; same UUID casing is the same command.
    const hash=createHash('sha256').update(JSON.stringify({
      action:input.action,expectedSequence:input.expectedSequence,slideId:targetId
    })).digest();
    return this.transaction(async db=>{
      // Identical authorization and session-row locking as endSession.
      // Check receipt before live/sequence checks to permit exact replay after end.
      const access=await this.auth.requireSession(principal,sid,'receipt',db,'write');
      const prior=await db.query<{
        actor_membership_id:string;operation:string;payload_hash:Buffer;response_sequence:string;response_slide_id:string
      }>(`
        SELECT actor_membership_id,operation,payload_hash,response_sequence,response_slide_id
        FROM command_receipts WHERE session_id=$1 AND command_id=$2
      `,[sid,commandId]);
      const receipt=prior.rows[0];
      if(receipt){
        if(receipt.actor_membership_id!==access.membershipId||receipt.operation!=='slide'||!receipt.payload_hash.equals(hash))throw conflict();
        return {commandId,sequence:sequence(receipt.response_sequence),currentSlideId:receipt.response_slide_id};
      }
      if(access.state==='ended')throw ended();
      const state=await db.query<{sequence:string;deck_revision_id:string;current_slide_id:string;ordinal:number}>(`
        SELECT s.sequence,s.deck_revision_id,s.current_slide_id,sl.ordinal
        FROM sessions s JOIN slides sl ON (sl.id,sl.revision_id)=(s.current_slide_id,s.deck_revision_id)
        WHERE s.id=$1
      `,[sid]);
      const row=state.rows[0];if(!row)throw notFound();
      if(sequence(row.sequence)!==input.expectedSequence)throw stale();
      if(input.expectedSequence===Number.MAX_SAFE_INTEGER)throw new AuthError(409,'SEQUENCE_EXHAUSTED');
      // Adjacent slide in immutable deck ORDER, not ordinal +/- 1. Gaps are valid.
      // Jump selects one ID from the pinned revision, never a range.
      const selected=targetId!==null
        ?await db.query<{id:string}>('SELECT id FROM slides WHERE revision_id=$1 AND id=$2',[row.deck_revision_id,targetId])
        :await db.query<{id:string}>(input.action==='next'
          ?'SELECT id FROM slides WHERE revision_id=$1 AND ordinal>$2 ORDER BY ordinal ASC LIMIT 1'
          :'SELECT id FROM slides WHERE revision_id=$1 AND ordinal<$2 ORDER BY ordinal DESC LIMIT 1',
          [row.deck_revision_id,row.ordinal]);
      const next=selected.rows[0]?.id;
      if(!next){if(targetId!==null)throw notFound();throw new AuthError(409,'SLIDE_BOUNDARY');}
      if(next===row.current_slide_id)throw new AuthError(409,'SLIDE_ALREADY_CURRENT');
      // One transaction: release exactly the target, move current, increment
      // sequence, persist immutable receipt and invalidation outbox event.
      // Previously released entries are retained on backtracking or revisiting.
      await db.query(`
        INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)
        ON CONFLICT (session_id,slide_id) DO NOTHING
      `,[sid,row.deck_revision_id,next]);
      const changed=await db.query<{sequence:string}>(`
        UPDATE sessions SET current_slide_id=$1,sequence=sequence+1
        WHERE id=$2 AND state='live' AND sequence=$3 RETURNING sequence
      `,[next,sid,input.expectedSequence]);
      const result=changed.rows[0];if(!result)throw stale();
      const nextSequence=sequence(result.sequence);
      await db.query(`
        INSERT INTO command_receipts(session_id,command_id,actor_membership_id,payload_hash,response_sequence,response_slide_id,operation)
        VALUES($1,$2,$3,$4,$5,$6,'slide')
      `,[sid,commandId,access.membershipId,hash,nextSequence,next]);
      await db.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,$2,'session.changed')",[sid,nextSequence]);
      // No event is emitted from the transaction; delivery belongs to F001-08.
      return {commandId,sequence:nextSequence,currentSlideId:next};
    });
  }

  async endSession(principal:Principal,sessionId:string,input:EndInput):Promise<EndedSnapshot>{
    const id=identifier(sessionId),commandId=identifier(input.commandId);
    if(!Number.isSafeInteger(input.expectedSequence)||input.expectedSequence<0)throw badInput();
    const hash=createHash('sha256').update(JSON.stringify({action:'end',expectedSequence:input.expectedSequence})).digest();
    return this.transaction(async db=>{
      // Receipt capability permits exact replay after end, never a new mutation.
      const access=await this.auth.requireSession(principal,id,'receipt',db,'write');
      const receipts=await db.query<{actor_membership_id:string;operation:string;payload_hash:Buffer;response_sequence:string}>(`
        SELECT actor_membership_id,operation,payload_hash,response_sequence
        FROM command_receipts WHERE session_id=$1 AND command_id=$2
      `,[id,commandId]);
      const receipt=receipts.rows[0];
      if(receipt){
        if(receipt.actor_membership_id!==access.membershipId||receipt.operation!=='end'||!receipt.payload_hash.equals(hash))throw conflict();
        return {sessionId:id,state:'ended',sequence:sequence(receipt.response_sequence)};
      }
      if(access.state==='ended')throw ended();
      const current=await db.query<{sequence:string;current_slide_id:string}>('SELECT sequence,current_slide_id FROM sessions WHERE id=$1',[id]);
      const row=current.rows[0];if(!row)throw notFound();
      if(sequence(row.sequence)!==input.expectedSequence)throw stale();
      const updated=await db.query<{sequence:string}>(`
        UPDATE sessions SET state='ended',ended_at=clock_timestamp(),sequence=sequence+1
        WHERE id=$1 AND state='live' AND sequence=$2 RETURNING sequence
      `,[id,input.expectedSequence]);
      const next=updated.rows[0];if(!next)throw stale();
      const seq=sequence(next.sequence);
      await db.query(`
        INSERT INTO command_receipts(session_id,command_id,actor_membership_id,payload_hash,response_sequence,response_slide_id,operation)
        VALUES($1,$2,$3,$4,$5,$6,'end')
      `,[id,commandId,access.membershipId,hash,seq,row.current_slide_id]);
      await db.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,$2,'session.ended')",[id,seq]);
      return {sessionId:id,state:'ended',sequence:seq};
    });
  }
}
