import type {Pool,PoolClient} from 'pg';
import type {Socket} from 'socket.io';
import {AuthService,type Principal,type SessionAccess} from '../auth/service.js';
import {AuthError} from '../auth/errors.js';

type Kind='session.changed'|'session.ended';
export type SessionEvent={sessionId:string;sequence:number;kind:Kind};
type OutboxRow={session_id:string;sequence:string;event_type:Kind};
type Subscriber={socket:Socket;principal:Principal;scope:SessionAccess};
const MAX_PER_SESSION=150,MAX_TOTAL=1000,MAX_BATCH=20;
const scopeRoom=(id:string)=>'pf:session:'+id;

export class RealtimeDispatcher {
  private readonly subscribers=new Map<string,Map<string,Subscriber>>();
  private count=0;
  private client:PoolClient|undefined;
  private timer:NodeJS.Timeout|undefined;
  private running:Promise<number>|undefined;
  private locked=false;
  private broken=false;
  private closing=false;
  private lastPollFailed=false;

  // pollMs=0 is a deterministic integration-test control; the production
  // entrypoint always uses the 200ms scheduler.
  constructor(private readonly pool:Pool,private readonly auth:AuthService,
    private readonly pollMs=200,private readonly reportFailure:()=>void=()=>{}){}
  get accepting(){return this.locked&&!this.broken&&!this.closing;}
  get healthy(){return this.accepting&&!this.lastPollFailed;}

  async start(){
    if(this.client||this.closing)throw new Error('invalid realtime lifecycle');
    const client=await this.pool.connect();
    try{
      const r=await client.query<{acquired:boolean}>('SELECT pg_try_advisory_lock(186230071, 8) AS acquired');
      if(!r.rows[0]?.acquired)throw new Error('Realtime requires exactly one active API instance per database');
    }catch(error){client.release(true);throw error;}
    this.client=client;this.locked=true;
    client.on('error',this.connectionLost);
    if(this.pollMs>0){
      const tick=()=>{void this.runOnce().catch(()=>this.reportFailure());};
      this.timer=setInterval(tick,this.pollMs);this.timer.unref();tick();
    }
  }
  private readonly connectionLost=()=>{
    this.broken=true;this.locked=false;
    if(this.timer)clearInterval(this.timer);
    this.reportFailure();
    this.disconnectAll();
  };
  private disconnectAll(){
    for(const room of this.subscribers.values())for(const s of room.values())s.socket.disconnect(true);
    this.subscribers.clear();this.count=0;
  }
  subscribe(socket:Socket,principal:Principal,scope:SessionAccess):boolean{
    if(!this.accepting||scope.state!=='live'||principal.expiresAt<=Date.now()||
      this.count>=MAX_TOTAL)return false;
    let room=this.subscribers.get(scope.sessionId);
    if((room?.size??0)>=MAX_PER_SESSION)return false;
    if(!room){room=new Map();this.subscribers.set(scope.sessionId,room);}
    if(room.has(socket.id))return false;
    // Server-owned Socket.IO room. Never accept client-provided room join
    // commands. Delivery is individual after fresh authorization, not io.to().
    void socket.join(scopeRoom(scope.sessionId));
    room.set(socket.id,{socket,principal,scope});this.count++;
    socket.once('disconnect',()=>{
      const active=this.subscribers.get(scope.sessionId);
      if(active?.delete(socket.id)){this.count--;if(active.size===0)this.subscribers.delete(scope.sessionId);}
    });
    return true;
  }

  runOnce():Promise<number>{
    if(!this.accepting||!this.client)return Promise.resolve(0);
    if(this.running)return this.running;
    this.running=this.drain(this.client).then(n=>{this.lastPollFailed=false;return n;})
      .catch((error:unknown)=>{this.lastPollFailed=true;throw error;})
      .finally(()=>{this.running=undefined;});
    return this.running;
  }

  private async drain(client:PoolClient):Promise<number>{
    let processed=0;
    const blockedSessions=new Set<string>();
    let firstError:unknown;
    let failed=false;
    for(let i=0;i<MAX_BATCH&&this.accepting;i++){
      let selected:OutboxRow|undefined;
      await client.query('BEGIN');
      try{
        await client.query("SET LOCAL lock_timeout='1500ms'");
        await client.query("SET LOCAL statement_timeout='3000ms'");
        // Only committed outbox rows are visible. Pick the earliest pending
        // sequence for each session, independent of transaction start times.
        const r=await client.query<OutboxRow>(`
          SELECT o.session_id,o.sequence,o.event_type FROM outbox o
          WHERE o.published_at IS NULL AND NOT (o.session_id=ANY($1::uuid[])) AND NOT EXISTS(
            SELECT 1 FROM outbox p WHERE p.session_id=o.session_id
              AND p.published_at IS NULL AND p.sequence<o.sequence
          )
          ORDER BY o.created_at,o.session_id,o.sequence LIMIT 1 FOR UPDATE OF o SKIP LOCKED
        `,[[...blockedSessions]]);
        const row=r.rows[0];selected=row;
        if(!row){await client.query('COMMIT');break;}
        const current=(await client.query<{state:'live'|'ended';sequence:string}>(
          'SELECT state,sequence FROM sessions WHERE id=$1 FOR SHARE',[row.session_id])).rows[0];
        const sequence=Number(row.sequence);
        if(!current||!Number.isSafeInteger(sequence)||sequence<0||sequence>Number(current.sequence)||
          (row.event_type==='session.ended'&&(current.state!=='ended'||sequence!==Number(current.sequence)))){
          throw new Error('invalid committed outbox event');
        }
        if(!this.accepting)throw new Error('realtime stopped');
        // Skip obsolete change hints when the session has already ended.
        // The end event is processed in order and contains metadata only.
        if(current.state==='live'||row.event_type==='session.ended'){
          await this.deliver(client,{sessionId:row.session_id,sequence,kind:row.event_type});
        }
        // Mark after enqueue, not client acknowledgement. Crash/failure before
        // commit may duplicate a hint; disconnected clients recover via snapshot.
        await client.query('UPDATE outbox SET published_at=clock_timestamp() WHERE session_id=$1 AND sequence=$2 AND event_type=$3',
          [row.session_id,sequence,row.event_type]);
        await client.query('COMMIT');processed++;
      }catch(error){
        try{await client.query('ROLLBACK');}catch{this.connectionLost();}
        if(!selected||!this.accepting)throw error;
        // A failing row remains pending. Do not skip ahead within its session,
        // but allow other sessions to progress in this batch. Retry next poll.
        blockedSessions.add(selected.session_id);
        if(!failed){firstError=error;failed=true;}
      }
    }
    if(failed)throw firstError;
    return processed;
  }
  private async deliver(client:PoolClient,event:SessionEvent){
    const room=this.subscribers.get(event.sessionId);
    if(!room)return;
    for(const sub of [...room.values()]){
      if(!this.accepting)throw new Error('realtime stopped');
      if(!sub.socket.connected)continue;
      try{
        // Revalidate membership, guest revocation/expiry or teacher entitlement
        // for every recipient under transaction locks. No credentials or
        // content in the allowlisted hint; ended snapshot permission is valid.
        const scope=await this.auth.requireSession(sub.principal,event.sessionId,'snapshot',client,'read');
        if(scope.membershipId!==sub.scope.membershipId||scope.role!==sub.scope.role||
          (event.kind==='session.changed'&&scope.state!=='live')){
          sub.socket.disconnect(true);continue;
        }
        if(sub.socket.connected&&sub.principal.expiresAt>Date.now()&&this.accepting){
          sub.socket.emit(event.kind,event);
          if(event.kind==='session.ended')sub.socket.disconnect(false);
        }else{sub.socket.disconnect(true);}
      }catch(error){
        if(error instanceof AuthError&&[401,403,404,409].includes(error.status)){
          sub.socket.disconnect(true);continue;
        }
        // Unexpected database/authorization errors leave the event pending.
        throw error;
      }
    }
  }
  async stop(){
    this.closing=true;
    if(this.timer)clearInterval(this.timer);
    if(this.running)await this.running.catch(()=>{});
    this.disconnectAll();
    const client=this.client;this.client=undefined;
    if(!client)return;
    client.off('error',this.connectionLost);
    try{
      if(this.locked&&!this.broken)await client.query('SELECT pg_advisory_unlock(186230071, 8)');
    }catch{this.broken=true;}
    finally{this.locked=false;client.release(this.broken);}
  }
}
