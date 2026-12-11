// F001-16: real PostgreSQL transaction acceptance, not mocked SQL.
// Fresh disposable sessions and signed fixtures exercise the production routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join as joinPath} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {buildServer} from '../src/server.js';
import type {SlideCommand} from '../src/sessions/service.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://transactions.example.test',audience:'presentflow-api',jwksUrl:'https://transactions.example.test/jwks'};
const ordinals=[1,2,3,4,5,6,7,10];
type EndCommand={commandId:string;expectedSequence:number};
type Deck={room:string;revision:string;slides:Map<number,string>};
type Session={id:string;code:string;deck:Deck;membership:string};
type Ledger={
  sequence:number;current:string;revision:string;state:'live'|'ended';endedAt:string|null;
  releases:{slideId:string;revision:string;ordinal:number;releasedAt:string}[];
  receipts:{commandId:string;sequence:number;slideId:string;operation:'slide'|'end';actor:string;digest:string;createdAt:string}[];
  events:{sequence:number;kind:string;createdAt:string;publishedAt:string|null}[];
};
type ExpectedReceipt={commandId:string;sequence:number;slideId:string;operation:'slide'|'end';actor:string;digest:string};

function slide(deck:Deck,n:number):string {
  const id=deck.slides.get(n);assert.ok(id,'fixture ordinal exists');return id;
}
function move(action:'next'|'previous',expectedSequence:number):SlideCommand {
  return {commandId:randomUUID(),expectedSequence,action};
}
function jump(deck:Deck,n:number,expectedSequence:number):SlideCommand {
  return {commandId:randomUUID(),expectedSequence,action:'jump',slideId:slide(deck,n)};
}
function end(expectedSequence:number):EndCommand {return {commandId:randomUUID(),expectedSequence};}
function receipt(s:Session,c:SlideCommand|EndCommand,sequence:number,n:number):ExpectedReceipt {
  const payload='action' in c
    ?{action:c.action,expectedSequence:c.expectedSequence,slideId:c.action==='jump'?c.slideId:null}
    :{action:'end',expectedSequence:c.expectedSequence};
  return {commandId:c.commandId,sequence,slideId:slide(s.deck,n),
    operation:'action' in c?'slide':'end',actor:s.membership,
    digest:createHash('sha256').update(JSON.stringify(payload)).digest('hex')};
}
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
}

// One MVCC statement reads all ledger tables, including immutable timestamps.
async function ledger(pool:Pool,id:string):Promise<Ledger>{
  const result=await pool.query<{value:Ledger}>(`
    SELECT jsonb_build_object(
      'sequence',s.sequence,'current',s.current_slide_id,'revision',s.deck_revision_id,
      'state',s.state,'endedAt',s.ended_at,
      'releases',COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'slideId',r.slide_id,'revision',r.deck_revision_id,'ordinal',sl.ordinal,
        'releasedAt',r.released_at) ORDER BY sl.ordinal)
        FROM releases r JOIN slides sl ON (sl.id,sl.revision_id)=(r.slide_id,r.deck_revision_id)
        WHERE r.session_id=s.id),'[]'::jsonb),
      'receipts',COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'commandId',c.command_id,'sequence',c.response_sequence,'slideId',c.response_slide_id,
        'operation',c.operation,'actor',c.actor_membership_id,'digest',encode(c.payload_hash,'hex'),
        'createdAt',c.created_at) ORDER BY c.response_sequence,c.command_id)
        FROM command_receipts c WHERE c.session_id=s.id),'[]'::jsonb),
      'events',COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'sequence',o.sequence,'kind',o.event_type,'createdAt',o.created_at,'publishedAt',o.published_at)
        ORDER BY o.sequence,o.event_type) FROM outbox o WHERE o.session_id=s.id),'[]'::jsonb)
    ) AS value FROM sessions s WHERE s.id=$1
  `,[id]);
  assert.equal(result.rowCount,1);return result.rows[0]!.value;
}
async function verify(pool:Pool,s:Session,n:number,released:number[],receipts:ExpectedReceipt[],state:'live'|'ended'='live'){
  const actual=await ledger(pool,s.id),sequence=receipts.length;
  assert.equal(actual.sequence,sequence);assert.equal(actual.current,slide(s.deck,n));
  assert.equal(actual.revision,s.deck.revision);assert.equal(actual.state,state);
  assert.equal(actual.endedAt!==null,state==='ended');
  assert.deepEqual(actual.releases.map(r=>({slideId:r.slideId,revision:r.revision,ordinal:r.ordinal})),
    released.map(ordinal=>({slideId:slide(s.deck,ordinal),revision:s.deck.revision,ordinal})));
  assert.ok(actual.releases.some(r=>r.slideId===actual.current));
  assert.deepEqual(actual.receipts.map(({commandId,sequence,slideId,operation,actor,digest})=>
    ({commandId,sequence,slideId,operation,actor,digest})),receipts);
  assert.deepEqual(actual.events.map(({sequence,kind})=>({sequence,kind})),
    Array.from({length:sequence+1},(_,i)=>({sequence:i,kind:state==='ended'&&i===sequence?'session.ended':'session.changed'})));
  // Dispatcher deliberately off: persistence, not socket delivery.
  assert.ok(actual.events.every(e=>e.publishedAt===null));
  return actual;
}

// Hold the session row in a third transaction; observe both real waiters.
type Waiter={pid:number;blockers:number[]};
type RaceProof={caseId:string;observedWaiters:number[];ordered:boolean};
async function waitForQueue(pool:Pool,applicationName:string,holder:number,count:number,first?:number){
  const deadline=Date.now()+8000;
  while(Date.now()<deadline){
    const {rows}=await pool.query<Waiter>(`
      SELECT pid,pg_blocking_pids(pid) AS blockers FROM pg_stat_activity
      WHERE application_name=$1 AND pid<>$2 AND wait_event_type='Lock'
        AND position('FOR UPDATE OF s' in query)>0
    `,[applicationName,holder]);
    const links=new Map(rows.map(r=>[r.pid,r.blockers]));
    function reaches(pid:number,target:number,seen=new Set<number>()):boolean{
      if(pid===target)return true;
      if(seen.has(pid))return false;
      seen.add(pid);
      return (links.get(pid)??[]).some(p=>reaches(p,target,seen));
    }
    const waiting=rows.filter(r=>reaches(r.pid,holder));
    if(waiting.length===count&&
      (first===undefined||waiting.some(r=>r.pid!==first&&reaches(r.pid,first))))return waiting;
    await delay(40);
  }
  assert.fail('did not observe expected real PostgreSQL row-lock queue');
}
async function race<T>(pool:Pool,applicationName:string,s:Session,caseId:string,
    first:()=>Promise<T>,second:()=>Promise<T>,proofs:RaceProof[],
    during:()=>Promise<void>,ordered=false):Promise<[T,T]>{
  const guard=await pool.connect(),pending:Promise<T>[]=[];
  let open=false;
  try{
    await guard.query('BEGIN');open=true;
    const held=await guard.query<{pid:number}>('SELECT pg_backend_pid() AS pid FROM sessions WHERE id=$1 FOR UPDATE',[s.id]);
    assert.equal(held.rowCount,1);
    const holder=held.rows[0]!.pid;
    const a=first();pending.push(a);void a.catch(()=>{});
    const one=await waitForQueue(pool,applicationName,holder,1);
    const b=second();pending.push(b);void b.catch(()=>{});
    const two=await waitForQueue(pool,applicationName,holder,2,ordered?one[0]!.pid:undefined);
    proofs.push({caseId,observedWaiters:[one.length,two.length],ordered});
    console.log('PF_TX_LOCK_QUEUE '+caseId+' waiters=1,2 ordered='+ordered);
    await during();await guard.query('COMMIT');open=false;
    return await Promise.all([a,b]);
  }finally{
    try{if(open)await guard.query('ROLLBACK');}
    finally{guard.release();await Promise.allSettled(pending);}
  }
}

test('F001-16 real PostgreSQL transaction acceptance',{skip:!url&&process.env.CI!=='true',timeout:180000},async t=>{
  assert.ok(url,'TEST_DATABASE_URL is mandatory in CI');
  const applicationName='pf-f00116-'+randomUUID();
  const pool=new Pool({connectionString:url,application_name:applicationName,max:12,
    connectionTimeoutMillis:5000,options:'-c lock_timeout=20000 -c statement_timeout=30000'});
  let app:ReturnType<typeof buildServer>['app']|undefined;
  const proofs:RaceProof[]=[];
  const cases:{id:string;status:'PASS'}[]=[];
  try{
    await migrate(pool);
    const version=(await pool.query<{server_version:string}>('SHOW server_version')).rows[0]!.server_version;
    const keys=await generateKeyPair('RS256');
    const verifyIdentity=createOidcVerifier(oidc,createLocalJWKSet({keys:[
      {...await exportJWK(keys.publicKey),kid:'transaction-ci',alg:'RS256',use:'sig'}
    ]}));
    const auth=new AuthService(pool,verifyIdentity);
    const user=randomUUID();
    await pool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,true)',[user,oidc.issuer,user]);
    const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID()})
      .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'transaction-ci'})
      .setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(user)
      .setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
    app=buildServer({pool,auth,joinKey:randomBytes(32),enableRoomSessions:true}).app;
    const api=app;
    async function request(method:'GET'|'POST',path:string,body?:Record<string,unknown>,bearer:string|null=token){
      return await api.inject({method,url:path,headers:bearer?{authorization:'Bearer '+bearer}:{},
        payload:body,remoteAddress:'192.0.2.116'});
    }
    async function makeDeck(name:string):Promise<Deck>{
      const r=await request('POST','/v1/rooms',{name});assert.equal(r.statusCode,201,r.body);
      const room=r.json().roomId as string,revision=randomUUID(),deck=randomUUID(),slides=new Map<number,string>();
      await tx(pool,async db=>{
        await db.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deck,room,name]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[revision,deck,room]);
        for(const n of ordinals){
          const id=randomUUID();slides.set(n,id);
          await db.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',
            [id,revision,n,'Slide '+n,'FIXTURE_CONTENT_'+n,'FIXTURE_PRIVATE_'+n]);
        }
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[revision]);
      });
      return {room,revision,slides};
    }
    const deck=await makeDeck('Education transaction fixture');
    const otherDeck=await makeDeck('Product workshop transaction fixture');
    async function start(d=deck):Promise<Session>{
      const r=await request('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:d.revision});
      assert.equal(r.statusCode,201,r.body);
      const id=r.json().sessionId as string,code=r.json().joinCode as string;
      const host=await pool.query<{id:string}>("SELECT id FROM memberships WHERE session_id=$1 AND role='host'",[id]);
      assert.equal(host.rowCount,1);
      const s={id,code,deck:d,membership:host.rows[0]!.id};
      await verify(pool,s,1,[1],[]);return s;
    }
    const send=(s:Session,c:SlideCommand)=>request('POST','/v1/sessions/'+s.id+'/commands',c);
    const finish=(s:Session,c:EndCommand)=>request('POST','/v1/sessions/'+s.id+'/end',c);
    type Response=Awaited<ReturnType<typeof request>>;
    function accepted(r:Response,s:Session,c:SlideCommand,sequence:number,n:number){
      assert.equal(r.statusCode,200,r.body);assert.equal(r.headers['cache-control'],'no-store');
      assert.deepEqual(r.json(),{commandId:c.commandId,sequence,currentSlideId:slide(s.deck,n)});
    }
    function ended(r:Response,s:Session,sequence:number){
      assert.equal(r.statusCode,200,r.body);assert.equal(r.headers['cache-control'],'no-store');
      assert.deepEqual(r.json(),{sessionId:s.id,state:'ended',sequence});
    }
    function refused(r:Response,code:string,status=409){
      assert.equal(r.statusCode,status,r.body);assert.equal(r.headers['cache-control'],'no-store');
      assert.deepEqual(r.json(),{code,message:code});
    }
    async function unchanged(s:Session,before:Ledger){
      assert.deepEqual(await ledger(pool,s.id),before,'rejected or replayed operation changed persisted state');
    }
    async function runCase(id:string,label:string,fn:()=>Promise<void>){
      await t.test(id+' '+label,async()=>{await fn();cases.push({id,status:'PASS'});console.log('PF_TX_CASE_PASS '+id);});
    }

    await runCase('TX-01','jump/skip, backtracking, ordinal gaps and immutable ledger',async()=>{
      const s=await start(),rs:ExpectedReceipt[]=[];
      const peer=await start(otherDeck),peerBefore=await ledger(pool,peer.id);
      async function apply(c:SlideCommand,n:number,releases:number[]){
        const seq=rs.length+1;accepted(await send(s,c),s,c,seq,n);
        rs.push(receipt(s,c,seq,n));return verify(pool,s,n,releases,rs);
      }
      await apply(move('next',0),2,[1,2]);
      await apply(move('next',1),3,[1,2,3]);
      const afterJump=await apply(jump(deck,7,2),7,[1,2,3,7]);
      const back=await apply(jump(deck,2,3),2,[1,2,3,7]);
      assert.deepEqual(back.releases,afterJump.releases,'backtracking must retain original release timestamps');
      await apply(jump(deck,7,4),7,[1,2,3,7]);
      await apply(move('next',5),10,[1,2,3,7,10]);
      const before=await ledger(pool,s.id);
      refused(await send(s,move('next',6)),'SLIDE_BOUNDARY');
      refused(await send(s,jump(deck,10,6)),'SLIDE_ALREADY_CURRENT');
      refused(await send(s,jump(deck,4,5)),'STALE_SEQUENCE');
      refused(await send(s,jump(otherDeck,1,6)),'NOT_FOUND',404);
      await unchanged(s,before);await unchanged(peer,peerBefore);
      const guest=await request('POST','/v1/join',{code:s.code,displayName:'Late participant'},null);
      assert.equal(guest.statusCode,201,guest.body);
      const snap=guest.json().snapshot;
      assert.equal(snap.sequence,6);assert.equal(snap.currentSlideId,slide(deck,10));
      assert.deepEqual(snap.releasedSlides,[1,2,3,7,10].map(n=>({slideId:slide(deck,n),ordinal:n})));
      assert.ok(!JSON.stringify(snap).includes('FIXTURE_PRIVATE_'));
      for(const n of [4,5,6])assert.ok(!JSON.stringify(snap).includes(slide(deck,n)));
      await unchanged(s,before);
    });

    await runCase('TX-02','distinct concurrent commands and independent room progress',async()=>{
      const s=await start(),peer=await start(otherDeck),before=await ledger(pool,s.id);
      const a=jump(deck,4,0),b=jump(deck,7,0);
      const [x,y]=await race(pool,applicationName,s,'TX-02',()=>send(s,a),()=>send(s,b),proofs,async()=>{
        await unchanged(s,before);
        const p=jump(otherDeck,7,0);
        accepted(await send(peer,p),peer,p,1,7);
        await verify(pool,peer,7,[1,7],[receipt(peer,p,1,7)]);
        await unchanged(s,before);
      });
      assert.deepEqual([x.statusCode,y.statusCode].sort(),[200,409]);
      const winner=x.statusCode===200?a:b,n=x.statusCode===200?4:7;
      accepted(x.statusCode===200?x:y,s,winner,1,n);
      refused(x.statusCode===200?y:x,'STALE_SEQUENCE');
      const saved=await verify(pool,s,n,[1,n],[receipt(s,winner,1,n)]);
      accepted(await send(s,winner),s,winner,1,n);await unchanged(s,saved);
    });

    await runCase('TX-03','exact duplicate under contention and historical replay',async()=>{
      const s=await start(),c=jump(deck,7,0),before=await ledger(pool,s.id);
      const [x,y]=await race(pool,applicationName,s,'TX-03',()=>send(s,c),()=>send(s,c),proofs,()=>unchanged(s,before));
      accepted(x,s,c,1,7);accepted(y,s,c,1,7);assert.deepEqual(x.json(),y.json());
      await verify(pool,s,7,[1,7],[receipt(s,c,1,7)]);
      const later=jump(deck,2,1);accepted(await send(s,later),s,later,2,2);
      const saved=await verify(pool,s,2,[1,2,7],[receipt(s,c,1,7),receipt(s,later,2,2)]);
      accepted(await send(s,c),s,c,1,7);await unchanged(s,saved);
    });

    await runCase('TX-04','same command ID different payload under contention',async()=>{
      const s=await start(),a=jump(deck,4,0),b={...jump(deck,7,0),commandId:a.commandId};
      const before=await ledger(pool,s.id);
      const [x,y]=await race(pool,applicationName,s,'TX-04',()=>send(s,a),()=>send(s,b),proofs,()=>unchanged(s,before));
      assert.deepEqual([x.statusCode,y.statusCode].sort(),[200,409]);
      const winner=x.statusCode===200?a:b,n=x.statusCode===200?4:7;
      accepted(x.statusCode===200?x:y,s,winner,1,n);refused(x.statusCode===200?y:x,'COMMAND_CONFLICT');
      const saved=await verify(pool,s,n,[1,n],[receipt(s,winner,1,n)]);
      accepted(await send(s,winner),s,winner,1,n);await unchanged(s,saved);
    });

    await runCase('TX-05','end first in observed queue, move denied and historical replay',async()=>{
      const s=await start(otherDeck),initial=jump(otherDeck,3,0);
      accepted(await send(s,initial),s,initial,1,3);
      const before=await verify(pool,s,3,[1,3],[receipt(s,initial,1,3)]);
      const stop=end(1),late=jump(otherDeck,7,1);
      const [e,m]=await race(pool,applicationName,s,'TX-05',()=>finish(s,stop),()=>send(s,late),proofs,()=>unchanged(s,before),true);
      ended(e,s,2);refused(m,'SESSION_ENDED');
      const saved=await verify(pool,s,3,[1,3],[receipt(s,initial,1,3),receipt(s,stop,2,3)],'ended');
      ended(await finish(s,stop),s,2);accepted(await send(s,initial),s,initial,1,3);
      refused(await send(s,jump(otherDeck,7,2)),'SESSION_ENDED');
      refused(await finish(s,end(2)),'SESSION_ENDED');
      refused(await finish(s,{commandId:initial.commandId,expectedSequence:0}),'COMMAND_CONFLICT');
      refused(await send(s,{...late,commandId:stop.commandId}),'COMMAND_CONFLICT');
      const snap=await request('GET','/v1/sessions/'+s.id+'/snapshot');
      assert.equal(snap.statusCode,200,snap.body);assert.deepEqual(snap.json(),{sessionId:s.id,state:'ended',sequence:2});
      await unchanged(s,saved);
    });

    await runCase('TX-06','move first in observed queue, stale end rejected then refreshed end',async()=>{
      const s=await start(),c=jump(deck,7,0),stop=end(0),before=await ledger(pool,s.id);
      const [m,e]=await race(pool,applicationName,s,'TX-06',()=>send(s,c),()=>finish(s,stop),proofs,()=>unchanged(s,before),true);
      accepted(m,s,c,1,7);refused(e,'STALE_SEQUENCE');
      await verify(pool,s,7,[1,7],[receipt(s,c,1,7)]);
      const fresh=end(1);ended(await finish(s,fresh),s,2);
      const saved=await verify(pool,s,7,[1,7],[receipt(s,c,1,7),receipt(s,fresh,2,7)],'ended');
      ended(await finish(s,fresh),s,2);await unchanged(s,saved);
    });

    await runCase('TX-07','concurrent duplicate end exactly once',async()=>{
      const s=await start(),stop=end(0),before=await ledger(pool,s.id);
      const [x,y]=await race(pool,applicationName,s,'TX-07',()=>finish(s,stop),()=>finish(s,stop),proofs,()=>unchanged(s,before));
      ended(x,s,1);ended(y,s,1);assert.deepEqual(x.json(),y.json());
      const saved=await verify(pool,s,1,[1],[receipt(s,stop,1,1)],'ended');
      refused(await finish(s,{...stop,expectedSequence:1}),'COMMAND_CONFLICT');
      refused(await finish(s,end(1)),'SESSION_ENDED');
      refused(await send(s,move('next',1)),'SESSION_ENDED');await unchanged(s,saved);
    });

    await runCase('TX-08','final outbox failure rolls back move and end; exact retry succeeds',async()=>{
      const s=await start(otherDeck),c=jump(otherDeck,7,0);
      async function failAtOutbox(sequence:number,operation:()=>Promise<Response>){
        const clean=await ledger(pool,s.id);
        // Intentional conflict in this disposable fixture at the final write.
        await pool.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,$2,'session.changed')",[s.id,sequence]);
        try{
          const injected=await ledger(pool,s.id);
          refused(await operation(),'SERVICE_UNAVAILABLE',503);await unchanged(s,injected);
        }finally{
          await pool.query("DELETE FROM outbox WHERE session_id=$1 AND sequence=$2 AND event_type='session.changed'",[s.id,sequence]);
        }
        await unchanged(s,clean);
      }
      await failAtOutbox(1,()=>send(s,c));accepted(await send(s,c),s,c,1,7);
      await verify(pool,s,7,[1,7],[receipt(s,c,1,7)]);
      const stop=end(1);await failAtOutbox(2,()=>finish(s,stop));ended(await finish(s,stop),s,2);
      await verify(pool,s,7,[1,7],[receipt(s,c,1,7),receipt(s,stop,2,7)],'ended');
    });

    await runCase('TX-09','deferred current-is-released FK fails actual COMMIT',async()=>{
      const s=await start(),before=await ledger(pool,s.id),db=await pool.connect();
      try{
        await db.query('BEGIN');
        const update=await db.query('UPDATE sessions SET current_slide_id=$1 WHERE id=$2',[slide(deck,7),s.id]);
        assert.equal(update.rowCount,1,'deferred FK allows intermediate statement');
        await assert.rejects(db.query('COMMIT'),(e:unknown)=>
          typeof e==='object'&&e!==null&&'code' in e&&e.code==='23503');
      }finally{try{await db.query('ROLLBACK');}finally{db.release();}}
      await unchanged(s,before);await verify(pool,s,1,[1],[]);
    });

    assert.deepEqual(cases.map(c=>c.id),Array.from({length:9},(_,i)=>'TX-0'+(i+1)));
    assert.deepEqual(proofs.map(p=>p.caseId),['TX-02','TX-03','TX-04','TX-05','TX-06','TX-07']);
    const evidence={status:'PASS',feature:'F001-16',checkout:process.env.PF_TRANSACTION_CHECKOUT??null,
      postgresVersion:version,caseCount:cases.length,cases,lockQueues:proofs,
      data:'synthetic disposable PostgreSQL',scope:'database transactions through Fastify; not socket delivery or full MVP'};
    const dir=process.env.PF_TRANSACTION_EVIDENCE_DIR;
    if(dir){
      await mkdir(dir,{recursive:true});
      await writeFile(joinPath(dir,'transaction-acceptance.json'),JSON.stringify(evidence,null,2)+'\n');
    }
    console.log('PF_TX_ACCEPTANCE_PASS cases='+cases.length+' observed_lock_queues='+proofs.length);
  }finally{try{if(app)await app.close();}finally{await pool.end();}}
});
