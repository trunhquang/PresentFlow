import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { migrate } from '../src/db/migrate.js';
import { AuthService } from '../src/auth/service.js';
import { createOidcVerifier } from '../src/auth/oidc.js';
import { joinCodeDigest, tokenDigest, pruneJoinAttempts } from '../src/auth/credentials.js';
import { buildServer } from '../src/server.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://sessions.example.test',audience:'presentflow-api',jwksUrl:'https://sessions.example.test/jwks'};
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}

test('F001-05 HTTP room/session lifecycle on real PostgreSQL with signed JWT and guest tokens',{skip:!url,timeout:90000},async t=>{
  const pool=new Pool({connectionString:url});
  let app:ReturnType<typeof buildServer>['app']|undefined;
  try{
    await migrate(pool);
    const key=await generateKeyPair('RS256');
    const jwks=createLocalJWKSet({keys:[{...await exportJWK(key.publicKey),kid:'session-ci',alg:'RS256',use:'sig'}]});
    const auth=new AuthService(pool,createOidcVerifier(oidc,jwks));
    const joinKey=randomBytes(32);
    const users=[randomUUID(),randomUUID(),randomUUID()] as const;
    for(let i=0;i<users.length;i++){
      await pool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,$4)',[users[i],oidc.issuer,users[i],i!==2]);
    }
    async function signed(subject:string){
      return new SignJWT({client_id:'presentflow-web',jti:randomUUID(),role:'host'})
        .setProtectedHeader({alg:'RS256',kid:'session-ci',typ:'at+jwt'})
        .setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(subject).setIssuedAt()
        .setExpirationTime('10m').sign(key.privateKey);
    }
    const teacher=await signed(users[0]),foreign=await signed(users[1]),nonTeacher=await signed(users[2]);
    const disabled=buildServer({pool,auth,joinKey});
    try{
      assert.equal((await disabled.app.inject({method:'POST',url:'/v1/rooms',headers:{authorization:'Bearer '+teacher},payload:{name:'Disabled'}})).statusCode,404);
    }finally{await disabled.app.close();}
    assert.throws(()=>buildServer({pool,enableRoomSessions:true}),/requires database/);
    app=buildServer({pool,auth,joinKey,enableRoomSessions:true}).app;
    const api=app;
    function request(method:'GET'|'POST',path:string,token?:string,body?:Record<string,unknown>,remoteAddress='192.0.2.20',extraHeaders:Record<string,string>={}){
      return api.inject({method,url:path,headers:{...extraHeaders,...(token?{authorization:'Bearer '+token}:{})},payload:body,remoteAddress});
    }
    async function seedDeck(roomId:string,approved:boolean){
      return tx(pool,async db=>{
        const deck=randomUUID(),revision=randomUUID(),first=randomUUID(),second=randomUUID(),future=randomUUID(),asset=randomUUID(),futureAsset=randomUUID();
        await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Fixture deck')",[deck,roomId]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[revision,deck,roomId]);
        await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$4,1,'Welcome','First content','PRIVATE_NOTES'),($2,$4,2,'Second','Second content','PRIVATE_SECOND'),($3,$4,3,'FUTURE_TITLE','FUTURE_ANSWER','PRIVATE_FUTURE')",[first,second,future,revision]);
        await db.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image'),($4,$5,$6,'image/png','thumbnail')",[asset,first,'private/'+asset,futureAsset,future,'private/'+futureAsset]);
        if(approved)await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[revision]);
        return {revision,first,second,future,asset,futureAsset};
      });
    }
    let roomA='',roomB='',sessionA='',sessionB='',sameRoomSession='',codeA='',codeB='',codeSame='',guestA='',guestB='',guestLate='',memberA='';
    let a:Awaited<ReturnType<typeof seedDeck>>,b:Awaited<ReturnType<typeof seedDeck>>;
    await t.test('room creation is teacher-only, validates strict body, and derives ownership from identity',async()=>{
      assert.equal((await request('POST','/v1/rooms',undefined,{name:'Room'})).statusCode,401);
      assert.equal((await request('POST','/v1/rooms',nonTeacher,{name:'Room'})).statusCode,403);
      assert.equal((await request('POST','/v1/rooms',teacher,{name:'Room',ownerUserId:users[1]})).statusCode,422);
      assert.equal((await request('POST','/v1/rooms',teacher,{name:'   '})).statusCode,422);
      const ra=await request('POST','/v1/rooms',teacher,{name:'  Lớp A  '});
      assert.equal(ra.statusCode,201,ra.body);
      assert.equal(ra.json().name,'Lớp A');
      roomA=ra.json().roomId;
      const rb=await request('POST','/v1/rooms',foreign,{name:'Lớp B'});
      assert.equal(rb.statusCode,201,rb.body);roomB=rb.json().roomId;
      assert.equal((await pool.query('SELECT owner_user_id FROM rooms WHERE id=$1',[roomA])).rows[0].owner_user_id,users[0]);
    });
    await t.test('start requires owner and approved same-room revision; atomically releases only first slide',async()=>{
      a=await seedDeck(roomA,true);b=await seedDeck(roomB,true);
      const draft=await seedDeck(roomA,false);
      assert.equal((await request('POST','/v1/rooms/'+roomA+'/sessions',foreign,{deckRevisionId:a.revision})).statusCode,404);
      assert.equal((await request('POST','/v1/rooms/'+roomA+'/sessions',teacher,{deckRevisionId:b.revision})).statusCode,404);
      assert.equal((await request('POST','/v1/rooms/'+roomA+'/sessions',teacher,{deckRevisionId:draft.revision})).statusCode,404);
      const result=await request('POST','/v1/rooms/'+roomA+'/sessions',teacher,{deckRevisionId:a.revision});
      assert.equal(result.statusCode,201,result.body);
      const s=result.json();sessionA=s.sessionId;codeA=s.joinCode;
      assert.match(codeA,/^[A-HJ-NP-Z2-9]{12}$/);
      assert.ok(Date.parse(s.joinExpiresAt)>Date.now());
      assert.equal(s.snapshot.currentSlideId,a.first);
      assert.equal(s.snapshot.sequence,0);
      assert.deepEqual(s.snapshot.releasedSlides,[{slideId:a.first,ordinal:1}]);
      assert.deepEqual(s.snapshot.currentSlide.authorizedAssetIds,[a.asset]);
      assert.equal(result.headers['cache-control'],'no-store');
      for(const forbidden of ['PRIVATE_NOTES','FUTURE_TITLE','FUTURE_ANSWER',a.future,a.futureAsset,'private/'])assert.ok(!result.body.includes(forbidden));
      const stored=(await pool.query('SELECT join_code_digest,deck_revision_id FROM sessions WHERE id=$1',[sessionA])).rows[0];
      assert.deepEqual(stored.join_code_digest,joinCodeDigest(joinKey,codeA));
      assert.equal(stored.deck_revision_id,a.revision);
      assert.equal(Number((await pool.query('SELECT count(*) FROM releases WHERE session_id=$1',[sessionA])).rows[0].count),1);
      assert.equal(Number((await pool.query("SELECT count(*) FROM memberships WHERE session_id=$1 AND role='host'",[sessionA])).rows[0].count),1);
      const rb=await request('POST','/v1/rooms/'+roomB+'/sessions',foreign,{deckRevisionId:b.revision});
      assert.equal(rb.statusCode,201,rb.body);sessionB=rb.json().sessionId;codeB=rb.json().joinCode;
      const rc=await request('POST','/v1/rooms/'+roomA+'/sessions',teacher,{deckRevisionId:a.revision});
      assert.equal(rc.statusCode,201,rc.body);sameRoomSession=rc.json().sessionId;codeSame=rc.json().joinCode;
      assert.notEqual(codeSame,codeA);
    });
    await t.test('teacher workspace lists only owned rooms, approved revisions and active host sessions',async()=>{
      const r=await request('GET','/v1/teacher/workspace',teacher);
      assert.equal(r.statusCode,200,r.body);
      const w=r.json();
      assert.deepEqual(Object.keys(w).sort(),['limited','revisions','rooms','sessions']);
      assert.deepEqual(w.rooms,[{roomId:roomA,name:'Lớp A'}]);
      assert.deepEqual(w.revisions.map((x:{revisionId:string})=>x.revisionId),[a.revision]);
      assert.deepEqual(w.sessions.map((x:{sessionId:string})=>x.sessionId).sort(),[sessionA,sameRoomSession].sort());
      for(const hidden of [roomB,b.revision,sessionB,codeA,codeB,'join_code_digest','PRIVATE_NOTES','FUTURE_ANSWER'])assert.ok(!r.body.includes(hidden));
      assert.equal(r.headers['cache-control'],'no-store');
      const other=await request('GET','/v1/teacher/workspace',foreign);
      assert.equal(other.statusCode,200,other.body);assert.deepEqual(other.json().rooms,[{roomId:roomB,name:'Lớp B'}]);
      assert.equal((await request('GET','/v1/teacher/workspace',nonTeacher)).statusCode,403);
      assert.equal((await request('GET','/v1/teacher/workspace')).statusCode,401);
      assert.equal((await request('GET','/v1/teacher/workspace?ownerUserId='+users[1],teacher)).statusCode,422);
    });
    await t.test('join counts invalid attempts, rejects role injection, returns a scoped opaque participant token',async()=>{
      const invalid=await request('POST','/v1/join',undefined,{code:'invalid',displayName:'Learner'});
      assert.equal(invalid.statusCode,404);
      assert.equal((await request('POST','/v1/join',undefined,{code:codeA,displayName:'Learner',role:'host'})).statusCode,422);
      assert.equal((await request('POST','/v1/join','fake',{code:codeA,displayName:'Learner'})).statusCode,401);
      const r=await request('POST','/v1/join',undefined,{code:codeA.toLowerCase(),displayName:'Sinh viên A'});
      assert.equal(r.statusCode,201,r.body);
      const j=r.json();guestA=j.token;memberA=j.membershipId;
      assert.equal(j.role,'participant');assert.equal(j.sessionId,sessionA);
      assert.match(guestA,/^pfg1_[A-Za-z0-9_-]{43}$/);
      assert.equal(j.snapshot.currentSlideId,a.first);
      assert.equal(r.headers['cache-control'],'no-store');
      assert.deepEqual((await pool.query('SELECT token_hash FROM guest_credentials WHERE membership_id=$1',[memberA])).rows[0].token_hash,tokenDigest(guestA));
      const r2=await request('POST','/v1/join',nonTeacher,{code:codeB,displayName:'Sinh viên B'});
      assert.equal(r2.statusCode,201,r2.body);guestB=r2.json().token;
      assert.equal(r2.json().role,'participant');
      assert.equal((await request('POST','/v1/rooms',guestA,{name:'No'})).statusCode,403);
      const source=createHmac('sha256',joinKey).update('source:v1:192.0.2.20').digest();
      const count=await pool.query('SELECT sum(attempts) AS attempts FROM join_attempt_windows WHERE scope=\'source\' AND key_digest=$1',[source]);
      assert.ok(Number(count.rows[0].attempts)>=5);
    });
    await t.test('late join and snapshot return only current/released data and preserve cross-session isolation',async()=>{
      // Seed a committed second release to exercise late-join semantics. The
      // actual navigation HTTP command is deliberately not implemented here.
      await tx(pool,async db=>{
        await db.query('INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)',[sessionA,a.revision,a.second]);
        await db.query('UPDATE sessions SET current_slide_id=$1,sequence=1 WHERE id=$2',[a.second,sessionA]);
      });
      const late=await request('POST','/v1/join',undefined,{code:codeA,displayName:'Late learner'});
      assert.equal(late.statusCode,201,late.body);guestLate=late.json().token;
      assert.equal(late.json().snapshot.currentSlideId,a.second);
      assert.deepEqual(late.json().snapshot.releasedSlides,[{slideId:a.first,ordinal:1},{slideId:a.second,ordinal:2}]);
      const get=await request('GET','/v1/sessions/'+sessionA+'/snapshot',guestA);
      assert.equal(get.statusCode,200,get.body);
      assert.deepEqual(get.json(),late.json().snapshot);
      for(const v of [a.future,a.futureAsset,'FUTURE_ANSWER','FUTURE_TITLE','PRIVATE_SECOND','joinCode','speaker_notes','object_key'])assert.ok(!get.body.includes(v));
      assert.equal((await request('GET','/v1/sessions/'+sessionA+'/snapshot')).statusCode,401);
      for(const id of [sessionB,sameRoomSession])assert.equal((await request('GET','/v1/sessions/'+id+'/snapshot',guestA)).statusCode,404);
      assert.equal((await request('GET','/v1/sessions/'+sessionA+'/snapshot',guestB)).statusCode,404);
      assert.equal((await request('GET','/v1/sessions/'+sessionA+'/snapshot',foreign)).statusCode,404);
      assert.equal((await request('GET','/v1/sessions/'+sessionA.toUpperCase()+'/snapshot',guestA)).statusCode,200);
      // Projector issuance belongs to 004; seed its credential only for policy test.
      const projection='pfg1_'+randomBytes(32).toString('base64url'),member=randomUUID();
      await tx(pool,async db=>{
        await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Projector')",[member,sessionA,roomA]);
        await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),member,sessionA,tokenDigest(projection)]);
      });
      const p=await request('GET','/v1/sessions/'+sessionA+'/snapshot',projection);
      assert.equal(p.statusCode,200,p.body);
      assert.deepEqual(Object.keys(p.json()).sort(),['currentSlide','currentSlideId','sequence','sessionId','state']);
      assert.equal(p.json().currentSlideId,a.second);assert.ok(!p.body.includes(a.first));
      const endedByProjector=await request('POST','/v1/sessions/'+sessionA+'/end',projection,{commandId:randomUUID(),expectedSequence:1});
      assert.equal(endedByProjector.statusCode,403);
    });
    await t.test('end is host-only, sequence-checked and exact-command idempotent; ended snapshots contain metadata only',async()=>{
      const endpoint='/v1/sessions/'+sessionA+'/end';
      assert.equal((await request('POST',endpoint,guestA,{commandId:randomUUID(),expectedSequence:1})).statusCode,403);
      assert.equal((await request('POST',endpoint,foreign,{commandId:randomUUID(),expectedSequence:1})).statusCode,404);
      const stale=await request('POST',endpoint,teacher,{commandId:randomUUID(),expectedSequence:0});
      assert.equal(stale.statusCode,409);assert.equal(stale.json().code,'STALE_SEQUENCE');
      const command={commandId:randomUUID(),expectedSequence:1};
      const [x,y]=await Promise.all([request('POST',endpoint,teacher,command),request('POST',endpoint,teacher,command)]);
      assert.equal(x.statusCode,200,x.body);assert.equal(y.statusCode,200,y.body);
      const expected={sessionId:sessionA,state:'ended',sequence:2};
      assert.deepEqual(x.json(),expected);assert.deepEqual(y.json(),expected);
      assert.equal((await request('POST',endpoint,teacher,{...command,expectedSequence:2})).json().code,'COMMAND_CONFLICT');
      assert.equal((await request('POST',endpoint,teacher,{commandId:randomUUID(),expectedSequence:2})).json().code,'SESSION_ENDED');
      for(const token of [teacher,guestA,guestLate]){
        const snap=await request('GET','/v1/sessions/'+sessionA+'/snapshot',token);
        assert.equal(snap.statusCode,200,snap.body);assert.deepEqual(snap.json(),expected);
      }
      assert.equal((await request('POST','/v1/join',undefined,{code:codeA,displayName:'Too late'})).statusCode,404);
      assert.equal(Number((await pool.query("SELECT count(*) FROM command_receipts WHERE session_id=$1 AND operation='end'",[sessionA])).rows[0].count),1);
      assert.equal(Number((await pool.query("SELECT count(*) FROM outbox WHERE session_id=$1 AND event_type='session.ended'",[sessionA])).rows[0].count),1);
      const other=await request('GET','/v1/sessions/'+sessionB+'/snapshot',guestB);
      assert.equal(other.json().state,'live');
    });
    await t.test('concurrent join/end serializes, expired codes fail and resource routes remain closed',async()=>{
      const [j,e]=await Promise.all([
        request('POST','/v1/join',undefined,{code:codeSame,displayName:'Race learner'}),
        request('POST','/v1/sessions/'+sameRoomSession+'/end',teacher,{commandId:randomUUID(),expectedSequence:0})
      ]);
      assert.equal(e.statusCode,200,e.body);
      assert.ok([201,404].includes(j.statusCode),j.body);
      if(j.statusCode===201){
        const s=await request('GET','/v1/sessions/'+sameRoomSession+'/snapshot',j.json().token);
        assert.deepEqual(s.json(),{sessionId:sameRoomSession,state:'ended',sequence:1});
      }
      assert.equal((await request('POST','/v1/join',undefined,{code:codeSame,displayName:'After end'})).statusCode,404);
      await pool.query("UPDATE sessions SET created_at=now()-interval '2 hours',join_expires_at=now()-interval '1 hour' WHERE id=$1",[sessionB]);
      assert.equal((await request('POST','/v1/join',undefined,{code:codeB,displayName:'Expired'})).statusCode,404);
      await pool.query('UPDATE guest_credentials SET revoked_at=now() WHERE membership_id=$1',[memberA]);
      assert.equal((await request('GET','/v1/sessions/'+sessionA+'/snapshot',guestA)).statusCode,401);
      for(const path of ['/v1/sessions/'+sessionB+'/slides/'+b.future,'/v1/sessions/'+sessionB+'/assets/'+b.futureAsset,'/v1/sessions/'+sessionB+'/slides/'+b.first+'/note']){
        assert.equal((await request('GET',path,guestB)).statusCode,404);
        assert.equal((await request('POST',path,foreign,{})).statusCode,404);
      }
    });
    await t.test('join limiter runs before body validation, ignores spoofed forwarding and prunes old buckets',async()=>{
      const ip='192.0.2.99',digest=createHmac('sha256',joinKey).update('source:v1:'+ip).digest();
      await pool.query("INSERT INTO join_attempt_windows(scope,key_digest,window_start,attempts) VALUES('source',$1,date_trunc('minute',clock_timestamp()),120),('source',$1,date_trunc('minute',clock_timestamp())-interval '25 hours',1)",[digest]);
      const limit=await request('POST','/v1/join',undefined,{unexpected:'shape'},ip,{'x-forwarded-for':'203.0.113.100'});
      assert.equal(limit.statusCode,429,limit.body);assert.equal(limit.headers['retry-after'],'60');
      await pruneJoinAttempts(pool);
      assert.equal(Number((await pool.query("SELECT count(*) FROM join_attempt_windows WHERE key_digest=$1 AND window_start<now()-interval '24 hours'",[digest])).rows[0].count),0);
    });
    // Immutable approved fixture revisions remain only in the explicitly
    // disposable TEST_DATABASE_URL database. Never run this test in production.
  }finally{if(app)await app.close();await pool.end();}
});
