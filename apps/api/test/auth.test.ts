import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { Pool, type PoolClient } from 'pg';
import { io as connect, type Socket } from 'socket.io-client';
import { migrate } from '../src/db/migrate.js';
import { buildServer } from '../src/server.js';
import { AuthService } from '../src/auth/service.js';
import { AuthError } from '../src/auth/errors.js';
import { createOidcVerifier } from '../src/auth/oidc.js';
import { consumeJoinAttempt, issueParticipantCredential, tokenDigest, guestPattern } from '../src/auth/credentials.js';

const url=process.env.TEST_DATABASE_URL;
const config={issuer:'https://auth.example.test',audience:'presentflow-api',jwksUrl:'https://auth.example.test/jwks'};
const status=(code:number)=>(error:unknown)=>error instanceof AuthError&&error.status===code;

async function transaction<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const value=await fn(db);await db.query('COMMIT');return value;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
async function waitEvent(socket:Socket,event:string):Promise<unknown>{
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{cleanup();reject(new Error('Socket timeout: '+event));},5000);
    function cleanup(){clearTimeout(timer);socket.off(event,done);if(event!=='connect_error')socket.off('connect_error',fail);}
    function done(value:unknown){cleanup();resolve(value);}
    function fail(error:Error){cleanup();reject(error);}
    socket.once(event,done);if(event!=='connect_error')socket.once('connect_error',fail);
  });
}

test('F001-04 real PostgreSQL authorization, signed JWTs, HTTP and Socket.IO', {skip:!url,timeout:90000},async t=>{
  const pool=new Pool({connectionString:url});
  const users=[randomUUID(),randomUUID(),randomUUID()] as const;
  const roomIds:string[]=[],sessionIds:string[]=[];
  const sockets:Socket[]=[];
  let app:ReturnType<typeof buildServer>['app']|undefined;
  try{
    await migrate(pool);
    const rsa=await generateKeyPair('RS256');
    const jwks=createLocalJWKSet({keys:[{...await exportJWK(rsa.publicKey),kid:'auth-ci',alg:'RS256',use:'sig'}]});
    const verify=createOidcVerifier(config,jwks);
    const token=async(subject:string)=>new SignJWT({role:'host',groups:['admin'],client_id:'presentflow-web',jti:randomUUID()})
      .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'auth-ci'})
      .setIssuer(config.issuer).setAudience(config.audience).setSubject(subject)
      .setIssuedAt().setExpirationTime('10m').sign(rsa.privateKey);
    const auth=new AuthService(pool,verify);
    async function makeRoom(db:PoolClient,owner:string){
      const room=randomUUID(),deck=randomUUID(),rev=randomUUID(),past=randomUUID(),current=randomUUID(),future=randomUUID();
      roomIds.push(room);
      await db.query("INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,'Auth test room')",[room,owner]);
      await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Auth deck')",[deck,room]);
      await db.query("INSERT INTO deck_revisions(id,deck_id,room_id,revision,approved_at) VALUES($1,$2,$3,1,now())",[rev,deck,room]);
      await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$4,1,'Past','Past','private'),($2,$4,2,'Current','Current','private'),($3,$4,3,'Future','Future','private')",[past,current,future,rev]);
      return {room,rev,past,current,future,owner};
    }
    async function makeSession(db:PoolClient,r:Awaited<ReturnType<typeof makeRoom>>){
      const session=randomUUID(),host=randomUUID(),member=randomUUID(),projector=randomUUID(),other=randomUUID();
      sessionIds.push(session);
      await db.query("INSERT INTO sessions(id,room_id,deck_revision_id,current_slide_id,join_code_digest,join_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[session,r.room,r.rev,r.current,randomBytes(32)]);
      await db.query("INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3),($1,$2,$4)",[session,r.rev,r.past,r.current]);
      await db.query("INSERT INTO memberships(id,session_id,room_id,user_id,role,display_name) VALUES($1,$5,$6,$7,'host','Teacher'),($2,$5,$6,NULL,'participant','Learner'),($3,$5,$6,NULL,'projector','Projector'),($4,$5,$6,NULL,'participant','Other learner')",[host,member,projector,other,session,r.room,r.owner]);
      const guest=await issueParticipantCredential(db,member);
      const second=await issueParticipantCredential(db,other);
      // Projector is a seeded credential for policy testing; issuance/pairing belongs to 004.
      const projection='pfg1_'+randomBytes(32).toString('base64url');
      await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),projector,session,tokenDigest(projection)]);
      return {...r,session,host,member,projector,other,guest,second,projection};
    }
    const [a,b,c]=await transaction(pool,async db=>{
      for(let i=0;i<users.length;i++)await db.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,$4)',[users[i],config.issuer,users[i],i!==1]);
      const ra=await makeRoom(db,users[0]),rb=await makeRoom(db,users[2]);
      return [await makeSession(db,ra),await makeSession(db,rb),await makeSession(db,ra)] as const;
    });
    const teacherToken=await token(users[0]),nonTeacherToken=await token(users[1]),foreignToken=await token(users[2]),unknownToken=await token(randomUUID());
    const teacher=await auth.authenticate(teacherToken);
    const learner=await auth.authenticate(a.guest.token);
    const projector=await auth.authenticate(a.projection);
    const nonTeacher=await auth.authenticate(nonTeacherToken);
    const foreign=await auth.authenticate(foreignToken);
    assert.equal(learner.kind,'guest');
    assert.equal(projector.kind,'guest');
    await t.test('entitlement comes from DB, not JWT claims; unprovisioned users denied',async()=>{
      assert.equal(await auth.requireTeacher(teacher),users[0]);
      await assert.rejects(auth.requireTeacher(nonTeacher),status(403));
      await assert.rejects(auth.requireTeacher(learner),status(403));
      await assert.rejects(auth.authenticate(unknownToken),status(401));
      await pool.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[users[0]]);
      try{
        await assert.rejects(auth.requireTeacher(teacher),status(403));
        await assert.rejects(auth.requireSession(teacher,a.session,'host_command'),status(404));
      }finally{await pool.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[users[0]]);}
    });
    await t.test('guest credential is random, hashed, scoped, expiring and cannot be issued to host',async()=>{
      assert.match(a.guest.token,guestPattern);
      const row=(await pool.query('SELECT token_hash,session_id,member_role FROM guest_credentials WHERE membership_id=$1',[a.member])).rows[0];
      assert.deepEqual(row.token_hash,tokenDigest(a.guest.token));
      assert.equal(row.session_id,a.session);assert.equal(row.member_role,'participant');
      assert.ok(Date.parse(a.guest.expiresAt)>Date.now());
      await assert.rejects(transaction(pool,db=>issueParticipantCredential(db,a.host)),status(404));
      await assert.rejects(pool.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'host',$4,now()+interval '1 hour')",[randomUUID(),a.host,a.session,randomBytes(32)]),(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code==='23514');
      await assert.rejects(auth.authenticate('pfg1_'+randomBytes(32).toString('base64url')),status(401));
    });
    await t.test('cross-room and same-room cross-session deny; role-specific permissions',async()=>{
      assert.equal((await auth.requireSession(teacher,a.session,'host_command')).role,'host');
      assert.equal((await auth.requireSession(learner,a.session,'snapshot')).role,'participant');
      assert.equal((await auth.requireSession(projector,a.session,'snapshot')).role,'projector');
      for(const id of [b.session,c.session])await assert.rejects(auth.requireSession(learner,id,'snapshot'),status(404));
      await assert.rejects(auth.requireSession(teacher,b.session,'snapshot'),status(404));
      await assert.rejects(auth.requireSession(foreign,a.session,'snapshot'),status(404));
      await assert.rejects(auth.requireSession(nonTeacher,a.session,'snapshot'),status(404));
      await assert.rejects(auth.requireSession(learner,a.session,'host_command'),status(403));
      await assert.rejects(auth.requireSession(projector,a.session,'host_command'),status(403));
      await assert.rejects(auth.requireSession(learner,a.session,'receipt'),status(403));
      await assert.rejects(auth.requireSession(projector,a.session,'note'),status(403));
      await assert.rejects(auth.requireSession(teacher,a.session,'note'),status(403));
    });
    await t.test('slide-release policy: participant only released, projector current, host own revision',async()=>{
      await auth.requireSlide(learner,a.session,a.past,'slide');
      await auth.requireSlide(learner,a.session,a.current,'asset');
      await auth.requireSlide(learner,a.session,a.past,'note');
      for(const kind of ['slide','asset','note'] as const)await assert.rejects(auth.requireSlide(learner,a.session,a.future,kind),status(404));
      await auth.requireSlide(projector,a.session,a.current,'slide');
      await assert.rejects(auth.requireSlide(projector,a.session,a.past,'slide'),status(404));
      await auth.requireSlide(teacher,a.session,a.future,'slide');
      await assert.rejects(auth.requireSlide(teacher,a.session,b.current,'slide'),status(404));
    });
    await t.test('HTTP auth/me uses explicit allowlist, denies missing and invalid credentials; resource routes remain closed',async()=>{
      const server=buildServer({pool,auth,socketRecheckMs:100});app=server.app;
      const r=await app.inject({url:'/v1/auth/me',headers:{authorization:'Bearer '+teacherToken}});
      assert.equal(r.statusCode,200);
      assert.deepEqual(Object.keys(r.json()).sort(),['expiresAt','kind','teacherEntitled','userId']);
      assert.equal(r.json().teacherEntitled,true);assert.equal(r.headers['cache-control'],'no-store');
      const g=await app.inject({url:'/v1/auth/me?role=host',headers:{authorization:'Bearer '+a.guest.token}});
      assert.equal(g.statusCode,200);assert.equal(g.json().role,'participant');
      assert.deepEqual(Object.keys(g.json()).sort(),['expiresAt','kind','membershipId','role','sessionId']);
      assert.equal((await app.inject('/v1/auth/me?token='+teacherToken)).statusCode,401);
      assert.equal((await app.inject({url:'/v1/auth/me',headers:{authorization:'Bearer invalid'}})).statusCode,401);
      assert.equal((await app.inject({url:'/v1/auth/me',headers:{authorization:'Bearer '+unknownToken}})).statusCode,401);
      for(const path of ['/v1/rooms','/v1/join','/v1/sessions/'+a.session+'/snapshot','/v1/sessions/'+a.session+'/slides/'+a.future]){
        for(const method of ['GET','POST'] as const)assert.equal((await app.inject({url:path,method,headers:{authorization:'Bearer '+teacherToken}})).statusCode,404);
      }
    });
    await t.test('real socket handshake rejects wrong session, accepts verified host/guest, and disconnects revoked token',async()=>{
      if(!app)throw new Error('HTTP app not initialized');
      const address=await app.listen({host:'127.0.0.1',port:0});
      function client(authData:Record<string,unknown>){
        const s=connect(address,{auth:authData,transports:['websocket'],reconnection:false,autoConnect:false,timeout:3000});
        sockets.push(s);return s;
      }
      for(const data of [{token:a.guest.token,sessionId:b.session,role:'host'},{token:a.guest.token,sessionId:c.session},{token:nonTeacherToken,sessionId:a.session,role:'host'},{token:'forged',sessionId:a.session},{}]){
        const s=client(data),waiting=waitEvent(s,'connect_error');s.connect();
        const err=await waiting;assert.ok(err instanceof Error);assert.equal(err.message,'UNAUTHORIZED');s.disconnect();
      }
      const h=client({token:teacherToken,sessionId:a.session});
      const hEvent=waitEvent(h,'foundation.connected');h.connect();assert.deepEqual(await hEvent,{version:'v1'});h.disconnect();
      const g=client({token:a.guest.token,sessionId:a.session,role:'host'});
      const gEvent=waitEvent(g,'foundation.connected');g.connect();assert.deepEqual(await gEvent,{version:'v1'});
      const d=waitEvent(g,'disconnect');
      await pool.query('UPDATE guest_credentials SET revoked_at=now() WHERE token_hash=$1',[tokenDigest(a.guest.token)]);
      assert.equal(await d,'io server disconnect');
      await assert.rejects(auth.authenticate(a.guest.token),status(401));
      await assert.rejects(auth.requireSession(learner,a.session,'snapshot'),status(404));
    });
    await t.test('expired/revoked credentials and revoked membership denied',async()=>{
      const p=await auth.authenticate(a.second.token);
      await pool.query("UPDATE guest_credentials SET created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour' WHERE token_hash=$1",[tokenDigest(a.second.token)]);
      await assert.rejects(auth.authenticate(a.second.token),status(401));
      await assert.rejects(auth.requireSession(p,a.session,'snapshot'),status(404));
      await pool.query('UPDATE memberships SET revoked_at=now() WHERE id=$1',[a.projector]);
      await assert.rejects(auth.authenticate(a.projection),status(401));
    });
    await t.test('ended sessions expose only metadata capability and host immutable-receipt gate',async()=>{
      const p=await auth.authenticate(b.guest.token);
      const h=await auth.authenticate(foreignToken);
      await pool.query("UPDATE sessions SET state='ended',ended_at=now() WHERE id=$1",[b.session]);
      assert.equal((await auth.requireSession(p,b.session,'snapshot')).state,'ended');
      for(const kind of ['slide','asset','note','socket'] as const)await assert.rejects(auth.requireSession(p,b.session,kind),status(409));
      await assert.rejects(auth.requireSession(h,b.session,'host_command'),status(409));
      assert.equal((await auth.requireSession(h,b.session,'receipt')).state,'ended');
      await assert.rejects(transaction(pool,db=>issueParticipantCredential(db,b.member)),status(404));
    });
    await t.test('join attempt limits are atomic across pool clients, with global cap',async()=>{
      const secret=randomBytes(32);
      const source=createHmac('sha256',secret).update('source:v1:').update('192.0.2.11').digest();
      await pool.query("INSERT INTO join_attempt_windows(scope,key_digest,window_start,attempts) VALUES('source',$1,date_trunc('minute',clock_timestamp()),119)",[source]);
      const attempts=await Promise.allSettled(Array.from({length:3},()=>consumeJoinAttempt(pool,secret,'192.0.2.11')));
      assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
      const rejected=attempts.find(x=>x.status==='rejected');
      assert.ok(rejected&&rejected.status==='rejected'&&status(429)(rejected.reason));
      await consumeJoinAttempt(pool,secret,'192.0.2.12');
      const global=createHmac('sha256',secret).update('join-global:v1').digest();
      await pool.query("INSERT INTO join_attempt_windows(scope,key_digest,window_start,attempts) VALUES('global',$1,date_trunc('minute',clock_timestamp()),1200) ON CONFLICT (scope,key_digest,window_start) DO UPDATE SET attempts=1200",[global]);
      await assert.rejects(consumeJoinAttempt(pool,secret,'192.0.2.13'),status(429));
      await assert.rejects(consumeJoinAttempt(pool,secret,'forged-source'),status(429));
    });
  }finally{
    for(const s of sockets)s.disconnect();
    if(app)await app.close();
    if(roomIds.length)await transaction(pool,async db=>{
      await db.query('DELETE FROM guest_credentials WHERE session_id=ANY($1::uuid[])',[sessionIds]);
      await db.query('DELETE FROM memberships WHERE session_id=ANY($1::uuid[])',[sessionIds]);
      await db.query('DELETE FROM releases WHERE session_id=ANY($1::uuid[])',[sessionIds]);
      await db.query('DELETE FROM sessions WHERE id=ANY($1::uuid[])',[sessionIds]);
      await db.query('DELETE FROM slides WHERE revision_id IN(SELECT id FROM deck_revisions WHERE room_id=ANY($1::uuid[]))',[roomIds]);
      await db.query('DELETE FROM deck_revisions WHERE room_id=ANY($1::uuid[])',[roomIds]);
      await db.query('DELETE FROM decks WHERE room_id=ANY($1::uuid[])',[roomIds]);
      await db.query('DELETE FROM rooms WHERE id=ANY($1::uuid[])',[roomIds]);
      await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
    });
    await pool.end();
  }
});
