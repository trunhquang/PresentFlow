import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {issueParticipantCredential,tokenDigest} from '../src/auth/credentials.js';
import {buildServer} from '../src/server.js';
import {MAX_NOTE_LENGTH,MAX_NOTE_VERSION} from '../src/notes/service.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://notes.example.test',audience:'presentflow-api',jwksUrl:'https://notes.example.test/jwks'};
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
async function waitForLock(pool:Pool,pattern:string){
  const until=Date.now()+2000;
  while(Date.now()<until){
    const {rows}=await pool.query<{waiting:boolean}>(`
      SELECT EXISTS(SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock'
          AND pid<>pg_backend_pid() AND query LIKE $1) AS waiting
    `,[pattern]);
    if(rows[0]?.waiting)return;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  throw new Error('expected PostgreSQL lock wait not observed');
}

test('F001-09 real PostgreSQL private notes, optimistic versioning and retry',{skip:!url,timeout:90000},async t=>{
  // Disposable isolated schema. No destructive operations on existing app rows.
  const admin=new Pool({connectionString:url});
  const schema='notes_'+randomBytes(8).toString('hex');
  let pool:Pool|undefined;
  let app:ReturnType<typeof buildServer>['app']|undefined;
  try{
    await admin.query('CREATE SCHEMA '+schema);
    const dbPool=new Pool({connectionString:url,options:'-c search_path='+schema,max:12,query_timeout:8000});
    pool=dbPool;await migrate(dbPool);
    const keys=await generateKeyPair('RS256');
    const auth=new AuthService(dbPool,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(keys.publicKey),kid:'notes-ci',alg:'RS256',use:'sig'}]})));
    const joinKey=randomBytes(32);
    async function teacher(){
      const id=randomUUID();
      await dbPool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,true)',[id,oidc.issuer,id]);
      const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID(),role:'host'})
        .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'notes-ci'})
        .setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(id).setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
      return {id,token};
    }
    const host=await teacher(),foreign=await teacher();
    const options={pool:dbPool,auth,joinKey,enableRoomSessions:true};
    assert.throws(()=>buildServer({pool:dbPool,auth,enablePrivateNotes:true}),/Private notes require/);
    const off=buildServer(options);
    try{
      const path='/v1/sessions/'+randomUUID()+'/slides/'+randomUUID()+'/note';
      assert.equal((await off.app.inject(path)).statusCode,404);
      assert.equal((await off.app.inject({url:path,method:'PUT',payload:{body:'test',expectedVersion:0}})).statusCode,404);
    }finally{await off.app.close();}
    app=buildServer({...options,enablePrivateNotes:true,enableSlideAssets:true,
      assetStore:{readVerified:async()=>{throw new Error('no asset fixture');}}}).app;
    const origin=await app.listen({host:'127.0.0.1',port:0});
    type HttpResult={status:number;data:Record<string,unknown>;text:string;headers:Headers};
    async function http(method:'GET'|'POST'|'PUT',path:string,token?:string,body?:Record<string,unknown>):Promise<HttpResult>{
      const response=await fetch(origin+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
      const text=await response.text();return {status:response.status,data:JSON.parse(text) as Record<string,unknown>,text,headers:response.headers};
    }
    async function room(token:string){
      const r=await http('POST','/v1/rooms',token,{name:'Notes test'});
      assert.equal(r.status,201,r.text);return String(r.data.roomId);
    }
    const roomA=await room(host.token),roomB=await room(foreign.token);
    async function deck(roomId:string){
      const deckId=randomUUID(),rev=randomUUID(),first=randomUUID(),skipped=randomUUID(),last=randomUUID();
      await tx(dbPool,async db=>{
        await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Notes deck')",[deckId,roomId]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[rev,deckId,roomId]);
        await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$4,1,'First','Slide content','HOST_ONLY'),($2,$4,2,'Skipped','LOCKED_CONTENT',''),($3,$4,3,'Last','Last slide','')",[first,skipped,last,rev]);
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[rev]);
      });
      return {rev,first,skipped,last};
    }
    const a=await deck(roomA),different=await deck(roomA),b=await deck(roomB);
    async function start(roomId:string,rev:string,token:string){
      const r=await http('POST','/v1/rooms/'+roomId+'/sessions',token,{deckRevisionId:rev});
      assert.equal(r.status,201,r.text);return {id:String(r.data.sessionId),code:String(r.data.joinCode)};
    }
    const sa=await start(roomA,a.rev,host.token),same=await start(roomA,a.rev,host.token),sb=await start(roomB,b.rev,foreign.token);
    async function join(code:string,name:string){
      const r=await http('POST','/v1/join',undefined,{code,displayName:name});
      assert.equal(r.status,201,r.text);return {token:String(r.data.token),member:String(r.data.membershipId)};
    }
    // Identical display names do not imply shared note identity.
    const student=await join(sa.code,'Same name'),other=await join(sa.code,'Same name'),
      sameStudent=await join(same.code,'Same name'),outside=await join(sb.code,'Same name');
    const secondDevice=await tx(dbPool,db=>issueParticipantCredential(db,student.member));
    const pm=randomUUID(),projector='pfg1_'+randomBytes(32).toString('base64url');
    await tx(dbPool,async db=>{
      await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Projector')",[pm,sa.id,roomA]);
      await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),pm,sa.id,tokenDigest(projector)]);
    });
    const path=(slide:string=a.first,session:string=sa.id)=>'/v1/sessions/'+session+'/slides/'+slide+'/note';
    const get=(token=student.token,slide:string=a.first,session:string=sa.id)=>http('GET',path(slide,session),token);
    const put=(body:string,expectedVersion:number,token=student.token,slide:string=a.first,session:string=sa.id)=>
      http('PUT',path(slide,session),token,{body,expectedVersion});
    function result(r:HttpResult,body:string,version:number){
      assert.equal(r.status,200,r.text);assert.deepEqual(r.data,{body,version});assert.equal(r.headers.get('cache-control'),'no-store');
    }
    function conflict(r:HttpResult,code='NOTE_VERSION_CONFLICT'){
      assert.equal(r.status,409,r.text);assert.deepEqual(r.data,{code,message:code});
      assert.equal(r.headers.get('cache-control'),'no-store');
    }
    async function state(){
      const r=(await dbPool.query('SELECT sequence FROM sessions WHERE id=$1',[sa.id])).rows[0];
      const n=(await dbPool.query('SELECT count(*) AS count FROM outbox WHERE session_id=$1',[sa.id])).rows[0];
      return {sequence:Number(r.sequence),events:Number(n.count)};
    }
    await t.test('strict ownership, released-only scope, empty version zero and no GET write',async()=>{
      result(await get(),'',0);result(await get(other.token),'',0);
      assert.equal(Number((await dbPool.query('SELECT count(*) AS count FROM notes')).rows[0].count),0);
      assert.equal((await http('GET',path())).status,401);
      assert.equal((await http('PUT',path(),undefined,{body:'no',expectedVersion:0})).status,401);
      for(const token of [host.token,projector]){
        assert.equal((await get(token)).status,403);assert.equal((await put('no',0,token)).status,403);
      }
      for(const token of [foreign.token,sameStudent.token,outside.token]){
        assert.equal((await get(token)).status,404);assert.equal((await put('no',0,token)).status,404);
      }
      for(const slide of [a.skipped,a.last,different.first,b.first,randomUUID()]){
        assert.equal((await get(student.token,slide)).status,404);
        assert.equal((await put('no',0,student.token,slide)).status,404);
      }
      for(const session of [same.id,sb.id]){
        assert.equal((await get(student.token,a.first,session)).status,404);
        assert.equal((await put('no',0,student.token,a.first,session)).status,404);
      }
      assert.equal((await http('GET',path()+'?membershipId='+other.member,student.token)).status,422);
      assert.equal((await http('PUT',path(),student.token,{body:'no',expectedVersion:0,membershipId:other.member})).status,422);
      result(await get(student.token,a.first.toUpperCase(),sa.id.toUpperCase()),'',0);
    });
    const privateBody='  PRIVATE_STUDENT_A — Ghi chú tiếng Việt 🐎\nDòng thứ hai\t  ';
    await t.test('save preserves exact text; own note across credentials, isolation from learner/room/slide/presenter DTO',async()=>{
      const before=await state();
      result(await put(privateBody,0),privateBody,1);
      result(await get(),privateBody,1);
      result(await get(secondDevice.token),privateBody,1);
      result(await get(other.token),'',0);
      result(await put('PRIVATE_STUDENT_B',0,other.token),'PRIVATE_STUDENT_B',1);
      result(await get(),privateBody,1);
      result(await get(sameStudent.token,a.first,same.id),'',0);
      result(await get(outside.token,b.first,sb.id),'',0);
      const rows=await dbPool.query('SELECT membership_id,body,version FROM notes WHERE session_id=$1 AND slide_id=$2',[sa.id,a.first]);
      assert.equal(rows.rows.length,2);assert.equal(rows.rows.find(r=>r.membership_id===student.member)?.body,privateBody);
      for(const [url,token] of [
        ['/v1/sessions/'+sa.id+'/snapshot',student.token],
        ['/v1/sessions/'+sa.id+'/snapshot',host.token],
        ['/v1/sessions/'+sa.id+'/snapshot',projector],
        ['/v1/sessions/'+sa.id+'/slides/'+a.first,other.token],
        ['/v1/sessions/'+sa.id+'/presenter',host.token]
      ] as const){
        const r=await http('GET',url,token);assert.equal(r.status,200,r.text);
        assert.ok(!r.text.includes('PRIVATE_STUDENT_'));assert.ok(!r.text.includes(student.member));
      }
      assert.deepEqual(await state(),before,'private note writes must not advance live state or outbox');
    });
    await t.test('lost response retry is convergent; stale different content conflicts; clear does not reset version',async()=>{
      const before=(await dbPool.query('SELECT updated_at FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3',[sa.id,student.member,a.first])).rows[0].updated_at;
      result(await put(privateBody,0,secondDevice.token),privateBody,1);
      assert.deepEqual((await dbPool.query('SELECT updated_at FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3',[sa.id,student.member,a.first])).rows[0].updated_at,before);
      conflict(await put('STALE_DRAFT',0));
      conflict(await put('FUTURE_BASE',8));
      result(await put('Device B edit',1,secondDevice.token),'Device B edit',2);
      conflict(await put(privateBody,0));
      conflict(await put('Device A draft',1));
      result(await get(),'Device B edit',2);
      result(await put('',2),'',3);
      result(await put('',2,secondDevice.token),'',3);
      result(await get(),'',3);
      conflict(await put('Cannot recreate',0));
      result(await get(other.token),'PRIVATE_STUDENT_B',1);
    });
    await t.test('concurrent same-note edits: one winner, identical duplicate increments only once',async()=>{
      const values=['Concurrent A','Concurrent B'];
      const [x,y]=await Promise.all([put(values[0]!,3),put(values[1]!,3,secondDevice.token)]);
      assert.deepEqual([x.status,y.status].sort(),[200,409]);
      const winner=x.status===200?x:y,loser=x.status===409?x:y;
      result(winner,String(winner.data.body),4);conflict(loser);
      result(await get(),String(winner.data.body),4);
      const duplicates=await Promise.all([put('Identical retry',4),put('Identical retry',4,secondDevice.token)]);
      for(const d of duplicates)result(d,'Identical retry',5);
      result(await get(),'Identical retry',5);
      result(await get(other.token),'PRIVATE_STUDENT_B',1);
    });
    await t.test('invalid schemas, unicode boundaries, oversized bodies, max version fail closed',async()=>{
      for(const body of [
        {body:'x',expectedVersion:-1},{body:'x',expectedVersion:1.5},
        {body:'x',expectedVersion:'5'},{body:'x',expectedVersion:MAX_NOTE_VERSION+1},
        {body:'x'},{expectedVersion:5},{body:null,expectedVersion:5},
        {body:'x',expectedVersion:5,role:'host'},{body:'\u0000',expectedVersion:5},
        {body:'\uD800',expectedVersion:5},{body:'a'.repeat(MAX_NOTE_LENGTH+1),expectedVersion:5},
        {body:'\u0001'.repeat(120000),expectedVersion:5}
      ]){
        const r=await http('PUT',path(),student.token,body);assert.equal(r.status,422,r.text.slice(0,200));
      }
      result(await get(),'Identical retry',5);
      const large='🐎'.repeat(MAX_NOTE_LENGTH);
      result(await put(large,5),large,6);result(await get(),large,6);
      const markup='<script>text, not markup</script>';
      result(await put(markup,6),markup,7);
      // Use a different note for extreme-version fixture, not the primary one.
      await dbPool.query('UPDATE notes SET version=$1 WHERE session_id=$2 AND membership_id=$3 AND slide_id=$4',[MAX_NOTE_VERSION,sa.id,other.member,a.first]);
      conflict(await put('overflow',MAX_NOTE_VERSION,other.token),'NOTE_VERSION_EXHAUSTED');
      result(await get(other.token),'PRIVATE_STUDENT_B',MAX_NOTE_VERSION);
    });
    await t.test('release and backtracking: independent per-slide note, concurrent first saves and late join isolation',async()=>{
      const moved=await http('POST','/v1/sessions/'+sa.id+'/commands',host.token,{commandId:randomUUID(),expectedSequence:0,action:'jump',slideId:a.last});
      assert.equal(moved.status,200,moved.text);
      result(await get(student.token,a.last),'',0);
      const [x,y]=await Promise.all([put('New A',0,student.token,a.last),put('New B',0,secondDevice.token,a.last)]);
      assert.deepEqual([x.status,y.status].sort(),[200,409]);
      const saved=x.status===200?x:y;
      result(await get(student.token,a.last),String(saved.data.body),1);
      assert.equal((await get(student.token,a.skipped)).status,404);
      assert.equal((await put('Locked',0,student.token,a.skipped)).status,404);
      const back=await http('POST','/v1/sessions/'+sa.id+'/commands',host.token,{commandId:randomUUID(),expectedSequence:1,action:'jump',slideId:a.first});
      assert.equal(back.status,200,back.text);
      result(await get(student.token,a.last),String(saved.data.body),1);
      result(await get(),'<script>text, not markup</script>',7);
      const late=await join(sa.code,'Same name');
      result(await get(late.token),'',0);result(await get(late.token,a.last),'',0);
      assert.equal((await get(late.token,a.skipped)).status,404);
    });
    await t.test('database rejects nonparticipant, foreign membership and unpublished note insert',async()=>{
      const rejects=(s:string,m:string,slide:string)=>assert.rejects(dbPool.query(
        "INSERT INTO notes(session_id,membership_id,slide_id,body) VALUES($1,$2,$3,'forbidden')",[s,m,slide]),
        (e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code==='23503');
      await rejects(sa.id,pm,a.first);
      await rejects(sa.id,sameStudent.member,a.first);
      await rejects(sa.id,student.member,a.skipped);
    });
    await t.test('revoked/expired credentials and ended sessions deny reads, writes and retries',async()=>{
      await dbPool.query('UPDATE guest_credentials SET revoked_at=now() WHERE token_hash=$1',[tokenDigest(secondDevice.token)]);
      assert.equal((await get(secondDevice.token)).status,401);
      assert.equal((await put('revoked',7,secondDevice.token)).status,401);
      result(await get(),'<script>text, not markup</script>',7);
      const exp=await join(sa.code,'Expired');
      await dbPool.query("UPDATE guest_credentials SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE membership_id=$1",[exp.member]);
      assert.equal((await get(exp.token)).status,401);assert.equal((await put('expired',0,exp.token)).status,401);
      const end=await http('POST','/v1/sessions/'+sa.id+'/end',host.token,{commandId:randomUUID(),expectedSequence:2});
      assert.equal(end.status,200,end.text);
      conflict(await get(),'SESSION_ENDED');
      conflict(await put('late edit',7),'SESSION_ENDED');
      conflict(await put('<script>text, not markup</script>',6),'SESSION_ENDED');
      assert.equal((await dbPool.query('SELECT version FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3',[sa.id,student.member,a.first])).rows[0].version,7);
    });
    await t.test('note update and concurrent end serialize at database lock; no new read or save after end',async()=>{
      result(await put('Before race',0,sameStudent.token,a.first,same.id),'Before race',1);
      const blocker=await dbPool.connect();
      let writing:Promise<HttpResult>|undefined,ending:Promise<HttpResult>|undefined;
      try{
        await blocker.query('BEGIN');
        await blocker.query('SELECT 1 FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3 FOR UPDATE',[same.id,sameStudent.member,a.first]);
        writing=put('Committed before end',1,sameStudent.token,a.first,same.id);
        await waitForLock(dbPool,'%UPDATE notes SET body%');
        ending=http('POST','/v1/sessions/'+same.id+'/end',host.token,{commandId:randomUUID(),expectedSequence:0});
        await waitForLock(dbPool,'%FOR UPDATE OF s FOR SHARE OF m,u,r%');
      }finally{await blocker.query('COMMIT');blocker.release();}
      result(await writing,'Committed before end',2);
      const stopped=await ending;assert.equal(stopped.status,200,stopped.text);
      conflict(await get(sameStudent.token,a.first,same.id),'SESSION_ENDED');
      conflict(await put('after end',2,sameStudent.token,a.first,same.id),'SESSION_ENDED');
      const row=(await dbPool.query('SELECT body,version FROM notes WHERE session_id=$1 AND membership_id=$2 AND slide_id=$3',[same.id,sameStudent.member,a.first])).rows[0];
      assert.deepEqual(row,{body:'Committed before end',version:2});
      const snap=await http('GET','/v1/sessions/'+sb.id+'/snapshot',outside.token);
      assert.equal(snap.status,200,snap.text);assert.equal(snap.data.state,'live');
    });
  }finally{
    if(app)await app.close();if(pool)await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await admin.end();
  }
});
