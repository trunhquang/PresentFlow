import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {io as connect,type Socket} from 'socket.io-client';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {tokenDigest} from '../src/auth/credentials.js';
import {buildServer} from '../src/server.js';
import type {SessionEvent} from '../src/realtime/dispatcher.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://realtime.example.test',audience:'presentflow-api',jwksUrl:'https://realtime.example.test/jwks'};
const sleep=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
async function until(predicate:()=>boolean|Promise<boolean>,label:string,ms=6000){
  const deadline=Date.now()+ms;
  while(Date.now()<deadline){if(await predicate())return;await sleep(15);}
  throw new Error('timeout: '+label);
}
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const v=await fn(db);await db.query('COMMIT');return v;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
function once(socket:Socket,event:string):Promise<unknown>{
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{clear();reject(new Error('socket timeout '+event));},6000);
    function clear(){clearTimeout(timeout);socket.off(event,received);if(event!=='connect_error')socket.off('connect_error',failed);}
    function received(value:unknown){clear();resolve(value);}
    function failed(error:Error){clear();reject(error);}
    socket.once(event,received);if(event!=='connect_error')socket.once('connect_error',failed);
  });
}

test('F001-08 committed outbox with real WebSocket clients, recovery and isolation',{skip:!url,timeout:90000},async t=>{
  // Dedicated schema isolates dispatcher from other test files running in parallel.
  const admin=new Pool({connectionString:url});
  const schema='rt_'+randomBytes(8).toString('hex');
  let pool:Pool|undefined;
  let server:ReturnType<typeof buildServer>|undefined;
  const sockets:Socket[]=[];
  try{
    await admin.query('CREATE SCHEMA '+schema);
    const dbPool=new Pool({connectionString:url,options:'-c search_path='+schema,max:12,query_timeout:8000});
    pool=dbPool;
    await migrate(dbPool);
    const rsa=await generateKeyPair('RS256');
    const auth=new AuthService(dbPool,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(rsa.publicKey),kid:'rt-ci',alg:'RS256',use:'sig'}]})));
    const joinKey=randomBytes(32);
    const baseOptions={pool:dbPool,auth,joinKey,enableRoomSessions:true,enableRealtime:true,enablePrivateNotes:true,socketRecheckMs:60000};
    assert.throws(()=>buildServer({pool:dbPool,auth,enableRealtime:true}),/Realtime requires/);
    server=buildServer({...baseOptions,realtimePollMs:0});
    let origin=await server.app.listen({host:'127.0.0.1',port:0});
    const dispatcher=server.realtime!;
    assert.ok(dispatcher.accepting);
    async function http(method:'GET'|'POST',path:string,token?:string,body?:Record<string,unknown>){
      const response=await fetch(origin+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
      return {status:response.status,data:await response.json() as Record<string,unknown>};
    }
    async function teacher(){
      const id=randomUUID();
      await dbPool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,true)',[id,oidc.issuer,id]);
      const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID(),role:'host'})
        .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'rt-ci'}).setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(id)
        .setIssuedAt().setExpirationTime('10m').sign(rsa.privateKey);
      return {id,token};
    }
    const host=await teacher(),foreign=await teacher();
    async function makeRoom(token:string){
      const r=await http('POST','/v1/rooms',token,{name:'Realtime room'});
      assert.equal(r.status,201,JSON.stringify(r.data));return String(r.data.roomId);
    }
    const roomA=await makeRoom(host.token),roomB=await makeRoom(foreign.token);
    async function seed(room:string){
      const rev=randomUUID(),deck=randomUUID(),slides=new Map<number,string>();
      await tx(dbPool,async db=>{
        await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Realtime test')",[deck,room]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[rev,deck,room]);
        for(const n of [1,2,3,7]){
          const id=randomUUID();slides.set(n,id);
          await db.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',[id,rev,n,'Slide '+n,'CONTENT_'+n,'PRIVATE_'+n]);
        }
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[rev]);
      });
      const slide=(n:number)=>{const id=slides.get(n);if(!id)throw Error('missing fixture');return id;};
      return {rev,slide};
    }
    const a=await seed(roomA),b=await seed(roomB);
    async function start(room:string,rev:string,token:string){
      const r=await http('POST','/v1/rooms/'+room+'/sessions',token,{deckRevisionId:rev});
      assert.equal(r.status,201,JSON.stringify(r.data));return {id:String(r.data.sessionId),code:String(r.data.joinCode)};
    }
    const sa=await start(roomA,a.rev,host.token),same=await start(roomA,a.rev,host.token),sb=await start(roomB,b.rev,foreign.token);
    async function join(code:string){
      const r=await http('POST','/v1/join',undefined,{code,displayName:'Learner'});
      assert.equal(r.status,201,JSON.stringify(r.data));return {token:String(r.data.token),member:String(r.data.membershipId)};
    }
    const s1=await join(sa.code),s2=await join(sa.code),sSame=await join(same.code),sOther=await join(sb.code);
    const projector='pfg1_'+randomBytes(32).toString('base64url'),pm=randomUUID();
    await tx(dbPool,async db=>{
      await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Projector')",[pm,sa.id,roomA]);
      await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),pm,sa.id,tokenDigest(projector)]);
    });
    const endpoint=(session:string,route:string)=>'/v1/sessions/'+session+'/'+route;
    async function snapshot(session:string,token:string){
      const r=await http('GET',endpoint(session,'snapshot'),token);
      assert.equal(r.status,200,JSON.stringify(r.data));return r.data;
    }
    async function move(session:string,token:string,seq:number,target:string){
      const r=await http('POST',endpoint(session,'commands'),token,{commandId:randomUUID(),expectedSequence:seq,action:'jump',slideId:target});
      assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.sequence,seq+1);return r.data;
    }
    async function end(session:string,token:string,seq:number){
      const r=await http('POST',endpoint(session,'end'),token,{commandId:randomUUID(),expectedSequence:seq});
      assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.sequence,seq+1);
    }
    function client(authData:Record<string,unknown>){
      const socket=connect(origin,{auth:authData,transports:['websocket'],autoConnect:false,reconnection:false,forceNew:true,timeout:4000});
      const events:SessionEvent[]=[];
      socket.on('session.changed',(event:SessionEvent)=>events.push(event));
      socket.on('session.ended',(event:SessionEvent)=>events.push(event));
      sockets.push(socket);return {socket,events};
    }
    type Client=ReturnType<typeof client>;
    async function subscribed(token:string,id:string,extra:Record<string,unknown>={}){
      const c=client({token,sessionId:id,...extra});
      const waiting=once(c.socket,'session.ready');c.socket.connect();
      assert.deepEqual(await waiting,{sessionId:id.toLowerCase()});return c;
    }
    async function denied(authData:Record<string,unknown>){
      const c=client(authData),waiting=once(c.socket,'connect_error');c.socket.connect();
      const error=await waiting;assert.ok(error instanceof Error);assert.equal(error.message,'UNAUTHORIZED');c.socket.disconnect();
    }
    async function pending(session:string,seq:number){
      const r=await dbPool.query('SELECT published_at FROM outbox WHERE session_id=$1 AND sequence=$2',[session,seq]);
      return r.rows[0]?.published_at===null;
    }
    async function seen(c:Client,seq:number,count=1){
      await until(()=>c.events.filter(x=>x.sequence===seq).length>=count,'event '+seq);
    }
    function hint(c:Client,session:string,seq:number,kind:SessionEvent['kind']='session.changed'){
      const event=c.events.find(x=>x.sequence===seq);
      assert.deepEqual(event,{sessionId:session,sequence:seq,kind});
    }

    let presenter:Client,student:Client,reviewer:Client,projection:Client,other:Client,sameRoom:Client;
    await t.test('single-instance guard, handshake denies wrong scope and server owns subscriptions',async()=>{
      const competing=buildServer({...baseOptions,realtimePollMs:0});
      try{await assert.rejects(async()=>{await competing.app.ready();},/exactly one active API instance/);}
      finally{await competing.app.close().catch(()=>{});}
      assert.equal(await dispatcher.runOnce(),3);
      for(const data of [{},{token:'fake',sessionId:sa.id},{token:s1.token,sessionId:sb.id},{token:s1.token,sessionId:same.id},{token:foreign.token,sessionId:sa.id}]){
        await denied(data);
      }
      presenter=await subscribed(host.token,sa.id);
      student=await subscribed(s1.token,sa.id.toUpperCase(),{role:'host',roomId:roomB});
      reviewer=await subscribed(s2.token,sa.id);
      projection=await subscribed(projector,sa.id);
      other=await subscribed(sOther.token,sb.id);
      sameRoom=await subscribed(sSame.token,same.id);
      assert.equal((await snapshot(sa.id,s1.token)).sequence,0);
      assert.equal((await http('GET','/readyz')).status,200);
      assert.equal(student.events.length,0);
    });
    await t.test('actual committed commands fan out only to matching session, with metadata-only hints',async()=>{
      await move(sa.id,host.token,0,a.slide(2));
      assert.equal(await pending(sa.id,1),true);
      assert.equal(student.events.length,0);
      assert.equal(await dispatcher.runOnce(),1);
      for(const c of [presenter,student,reviewer,projection]){await seen(c,1);hint(c,sa.id,1);}
      const snap=await snapshot(sa.id,s1.token);
      assert.equal(snap.sequence,1);assert.equal(snap.currentSlideId,a.slide(2));
      await move(sa.id,host.token,1,a.slide(7));await dispatcher.runOnce();
      for(const c of [presenter,student,reviewer,projection]){await seen(c,2);hint(c,sa.id,2);}
      const latest=await snapshot(sa.id,s2.token);
      assert.deepEqual(latest.releasedSlides,[{slideId:a.slide(1),ordinal:1},{slideId:a.slide(2),ordinal:2},{slideId:a.slide(7),ordinal:7}]);
      assert.equal(latest.currentSlideId,a.slide(7));assert.ok(!JSON.stringify(latest).includes('PRIVATE_'));
      assert.equal((await snapshot(sa.id,projector)).releasedSlides,undefined);
      assert.equal(other.events.length,0);assert.equal(sameRoom.events.length,0);
      assert.equal((await snapshot(sb.id,sOther.token)).sequence,0);
    });
    await t.test('private note save does not emit shared event or advance lecture sequence',async()=>{
      const before=[presenter,student,reviewer,projection,other,sameRoom].map(c=>c.events.length);
      const note='/v1/sessions/'+sa.id+'/slides/'+a.slide(1)+'/note';
      const saved=await fetch(origin+note,{method:'PUT',headers:{Authorization:'Bearer '+s1.token,'Content-Type':'application/json'},body:JSON.stringify({body:'PRIVATE_REALTIME_TEST',expectedVersion:0})});
      assert.equal(saved.status,200);assert.deepEqual(await saved.json(),{body:'PRIVATE_REALTIME_TEST',version:1});
      assert.equal(await dispatcher.runOnce(),0);
      assert.equal((await snapshot(sa.id,s1.token)).sequence,2);
      assert.ok(!JSON.stringify(await snapshot(sa.id,s2.token)).includes('PRIVATE_REALTIME_TEST'));
      const own=await http('GET',note,s2.token);assert.equal(own.status,200);assert.deepEqual(own.data,{body:'',version:0});
      // Flush loopback event queue; no event is expected (outbox drain was empty).
      await sleep(30);
      assert.deepEqual([presenter,student,reviewer,projection,other,sameRoom].map(c=>c.events.length),before);
    });
    await t.test('uncommitted and rolled-back outbox rows are never delivered',async()=>{
      const db=await dbPool.connect();
      try{
        await db.query('BEGIN');
        await db.query('INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)',[sa.id,a.rev,a.slide(3)]);
        await db.query('UPDATE sessions SET current_slide_id=$1,sequence=3 WHERE id=$2',[a.slide(3),sa.id]);
        await db.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,3,'session.changed')",[sa.id]);
        assert.equal(await dispatcher.runOnce(),0);
        assert.equal(student.events.some(x=>x.sequence===3),false);
      }finally{await db.query('ROLLBACK');db.release();}
      assert.equal(await dispatcher.runOnce(),0);
      assert.equal((await snapshot(sa.id,s1.token)).sequence,2);
      assert.equal(student.events.some(x=>x.sequence===3),false);
    });
    let oldSnapshot:Record<string,unknown>;
    await t.test('failed publish acknowledgement stays pending, does not block another room, retry duplicates safely',async()=>{
      oldSnapshot=await snapshot(sa.id,s1.token);
      await move(sa.id,host.token,2,a.slide(1));
      await move(sb.id,foreign.token,0,b.slide(2));
      // Test-only trigger in isolated schema: fail after enqueue, before publish commit.
      await dbPool.query(`CREATE FUNCTION pf_test_fail_publish() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN IF NEW.session_id=TG_ARGV[0]::uuid AND NEW.sequence=3 THEN
          RAISE EXCEPTION 'synthetic publish failure'; END IF; RETURN NEW; END $$`);
      await dbPool.query("CREATE TRIGGER pf_test_fail_publish BEFORE UPDATE ON outbox FOR EACH ROW EXECUTE FUNCTION pf_test_fail_publish('"+sa.id+"')");
      try{
        await assert.rejects(dispatcher.runOnce(),/synthetic publish failure/);
        await seen(student,3);hint(student,sa.id,3);
        await seen(other,1);hint(other,sb.id,1);
        assert.equal(await pending(sa.id,3),true);
        assert.equal(await pending(sb.id,1),false);
        assert.equal((await http('GET','/readyz')).status,503);
      }finally{await dbPool.query('DROP TRIGGER pf_test_fail_publish ON outbox');await dbPool.query('DROP FUNCTION pf_test_fail_publish()');}
      await dispatcher.runOnce();
      await seen(student,3,2);
      assert.equal(await pending(sa.id,3),false);
      assert.equal((await http('GET','/readyz')).status,200);
      assert.equal((await snapshot(sa.id,s1.token)).sequence,3);
      assert.equal(oldSnapshot.sequence,2);
    });
    await t.test('offline client misses two moves; per-session ordering and snapshot recovery on reconnect',async()=>{
      reviewer.socket.disconnect();
      await move(sa.id,host.token,3,a.slide(7));
      await move(sa.id,host.token,4,a.slide(2));
      // Reverse creation time ordering deliberately. Sequence order must win.
      await dbPool.query("UPDATE outbox SET created_at=clock_timestamp()+interval '1 hour' WHERE session_id=$1 AND sequence=4",[sa.id]);
      await dbPool.query("UPDATE outbox SET created_at=clock_timestamp()-interval '1 hour' WHERE session_id=$1 AND sequence=5",[sa.id]);
      await dispatcher.runOnce();
      await seen(student,5);
      assert.deepEqual(student.events.filter(x=>x.sequence>=4).map(x=>x.sequence),[4,5]);
      assert.equal(reviewer.events.some(x=>x.sequence>=4),false);
      reviewer=await subscribed(s2.token,sa.id);
      const recovered=await snapshot(sa.id,s2.token);
      assert.equal(recovered.sequence,5);assert.equal(recovered.currentSlideId,a.slide(2));
      assert.deepEqual(recovered.releasedSlides,[{slideId:a.slide(1),ordinal:1},{slideId:a.slide(2),ordinal:2},{slideId:a.slide(7),ordinal:7}]);
      assert.equal(reviewer.events.length,0);assert.equal(sameRoom.events.length,0);
      // A higher-sequence invalidation is a watermark, not a slide delta.
      const watermark=Math.max(...student.events.map(x=>x.sequence));
      assert.equal(watermark,5);assert.ok(Number(oldSnapshot.sequence)<watermark);
      assert.equal(Number(recovered.sequence)>=watermark,true);
    });
    await t.test('revocation checked before every delivery; forged client event cannot change room or state',async()=>{
      const revoked=once(student.socket,'disconnect');
      await dbPool.query('UPDATE guest_credentials SET revoked_at=now() WHERE membership_id=$1',[s1.member]);
      await move(sa.id,host.token,5,a.slide(7));await dispatcher.runOnce();
      assert.equal(await revoked,'io server disconnect');
      assert.equal(student.events.some(x=>x.sequence===6),false);
      await seen(reviewer,6);await seen(projection,6);hint(reviewer,sa.id,6);
      await denied({token:s1.token,sessionId:sa.id});
      const malicious=await subscribed(s2.token,sa.id);
      const disconnected=once(malicious.socket,'disconnect');
      malicious.socket.emit('session.changed',{sessionId:sb.id,sequence:999,kind:'session.changed'});
      assert.equal(await disconnected,'io server disconnect');
      assert.equal((await snapshot(sa.id,s2.token)).sequence,6);
      assert.equal((await snapshot(sb.id,sOther.token)).sequence,1);
      assert.equal(other.events.some(x=>x.sequence===999),false);
    });
    await t.test('end suppresses obsolete changes, delivers ended hint and reconnect fetches metadata only',async()=>{
      await move(sa.id,host.token,6,a.slide(1));
      await end(sa.id,host.token,7);
      const disconnected=[presenter,reviewer,projection].map(c=>once(c.socket,'disconnect'));
      await dispatcher.runOnce();
      for(const c of [presenter,reviewer,projection]){
        await seen(c,8);hint(c,sa.id,8,'session.ended');
        assert.equal(c.events.some(x=>x.sequence===7),false);
      }
      for(const promise of disconnected)assert.equal(await promise,'io server disconnect');
      await denied({token:s2.token,sessionId:sa.id});
      assert.deepEqual(await snapshot(sa.id,s2.token),{sessionId:sa.id,state:'ended',sequence:8});
      assert.equal(await pending(sa.id,7),false);assert.equal(await pending(sa.id,8),false);
      assert.equal(other.socket.connected,true);assert.equal(sameRoom.socket.connected,true);
    });
    await t.test('pending outbox survives API restart; automatic polling delivers new moves',async()=>{
      await move(sb.id,foreign.token,1,b.slide(7));
      assert.equal(await pending(sb.id,2),true);
      assert.equal(other.events.some(x=>x.sequence===2),false);
      for(const socket of sockets)socket.disconnect();
      await server!.app.close();server=undefined;
      server=buildServer({...baseOptions,realtimePollMs:30});
      origin=await server.app.listen({host:'127.0.0.1',port:0});
      other=await subscribed(sOther.token,sb.id);
      await until(async()=>!(await pending(sb.id,2)),'pending event recovered on restart');
      const recovered=await snapshot(sb.id,sOther.token);
      assert.equal(recovered.sequence,2);assert.equal(recovered.currentSlideId,b.slide(7));
      await move(sb.id,foreign.token,2,b.slide(1));
      await seen(other,3);hint(other,sb.id,3);
      await until(async()=>!(await pending(sb.id,3)),'automatic event published');
      assert.equal((await snapshot(sb.id,sOther.token)).sequence,3);
      assert.equal((await http('GET','/readyz')).status,200);
    });
  }finally{
    for(const socket of sockets)socket.disconnect();
    if(server)await server.app.close();
    if(pool)await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    await admin.end();
  }
});
