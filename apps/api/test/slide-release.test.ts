import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {tokenDigest} from '../src/auth/credentials.js';
import {buildServer} from '../src/server.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://slides.example.test',audience:'presentflow-api',jwksUrl:'https://slides.example.test/jwks'};
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
}

test('F001-06 real PostgreSQL atomic release and HTTP command behavior',{skip:!url,timeout:90000},async t=>{
  const pool=new Pool({connectionString:url});
  let app:ReturnType<typeof buildServer>['app']|undefined;
  try{
    await migrate(pool);
    const keys=await generateKeyPair('RS256');
    const verify=createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(keys.publicKey),kid:'release-ci',alg:'RS256',use:'sig'}]}));
    const auth=new AuthService(pool,verify),joinKey=randomBytes(32);
    async function teacher(){
      const id=randomUUID();
      await pool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,true)',[id,oidc.issuer,id]);
      const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID()})
        .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'release-ci'})
        .setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(id)
        .setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
      return {id,token};
    }
    const host=await teacher(),other=await teacher();
    app=buildServer({pool,auth,joinKey,enableRoomSessions:true}).app;
    const api=app;
    function request(method:'GET'|'POST',path:string,token?:string,body?:Record<string,unknown>){
      return api.inject({method,url:path,headers:token?{authorization:'Bearer '+token}:{},payload:body,remoteAddress:'192.0.2.42'});
    }
    async function room(token:string){
      const r=await request('POST','/v1/rooms',token,{name:'Release test room'});
      assert.equal(r.statusCode,201,r.body);return r.json().roomId as string;
    }
    async function deck(roomId:string){
      const rev=randomUUID(),deckId=randomUUID(),slides=new Map<number,string>();
      await tx(pool,async db=>{
        await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Release test')",[deckId,roomId]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[rev,deckId,roomId]);
        for(const n of [1,2,3,4,5,6,7,10]){
          const id=randomUUID();slides.set(n,id);
          await db.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',[id,rev,n,'Title '+n,'CONTENT_'+n,'PRIVATE_'+n]);
        }
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[rev]);
      });
      return {rev,slide:(ordinal:number)=>{const id=slides.get(ordinal);if(!id)throw Error('missing slide');return id;}};
    }
    async function start(roomId:string,rev:string,token:string){
      const r=await request('POST','/v1/rooms/'+roomId+'/sessions',token,{deckRevisionId:rev});
      assert.equal(r.statusCode,201,r.body);return {id:r.json().sessionId as string,code:r.json().joinCode as string};
    }
    async function join(code:string){
      const r=await request('POST','/v1/join',undefined,{code,displayName:'Learner'});
      assert.equal(r.statusCode,201,r.body);return {token:r.json().token as string,snapshot:r.json().snapshot};
    }
    const ra=await room(host.token),rb=await room(other.token);
    const a=await deck(ra),otherRevision=await deck(ra),b=await deck(rb);
    const sa=await start(ra,a.rev,host.token),same=await start(ra,a.rev,host.token),sb=await start(rb,b.rev,other.token);
    const learner=await join(sa.code),second=await join(sa.code),foreignLearner=await join(sb.code);
    const projector='pfg1_'+randomBytes(32).toString('base64url'),pm=randomUUID();
    await tx(pool,async db=>{
      await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Projector')",[pm,sa.id,ra]);
      await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),pm,sa.id,tokenDigest(projector)]);
    });
    const endpoint='/v1/sessions/'+sa.id+'/commands';
    const input=(action:string,expectedSequence:number,slideId?:string)=>({commandId:randomUUID(),expectedSequence,action,...(slideId===undefined?{}:{slideId})});
    async function command(body:Record<string,unknown>,token=host.token,id=sa.id){
      return request('POST','/v1/sessions/'+id+'/commands',token,body);
    }
    async function snapshot(token=learner.token,id=sa.id){
      const r=await request('GET','/v1/sessions/'+id+'/snapshot',token);
      assert.equal(r.statusCode,200,r.body);return r.json();
    }
    async function check(seq:number,current:number,released:number[]){
      const s=await snapshot();
      assert.equal(s.sequence,seq);assert.equal(s.currentSlideId,a.slide(current));
      assert.deepEqual(s.releasedSlides,released.map(n=>({slideId:a.slide(n),ordinal:n})));
      assert.equal(s.currentSlide.body,'CONTENT_'+current);
      assert.ok(!JSON.stringify(s).includes('PRIVATE_'));
      for(const n of [1,2,3,4,5,6,7,10].filter(x=>!released.includes(x))){
        assert.ok(!JSON.stringify(s).includes(a.slide(n)));
        assert.ok(!JSON.stringify(s).includes('CONTENT_'+n));
      }
      const rows=await pool.query('SELECT slide_id FROM releases WHERE session_id=$1',[sa.id]);
      assert.deepEqual(rows.rows.map(x=>x.slide_id).sort(),released.map(a.slide).sort());
    }
    async function accepted(body:Record<string,unknown>,seq:number,slide:number){
      const r=await command(body);
      assert.equal(r.statusCode,200,r.body);
      assert.deepEqual(r.json(),{commandId:body.commandId,sequence:seq,currentSlideId:a.slide(slide)});
      assert.equal(r.headers['cache-control'],'no-store');return r.json();
    }
    await t.test('authentication, ownership, projector/participant denial and strict schemas',async()=>{
      assert.equal((await request('POST',endpoint,undefined,input('next',0))).statusCode,401);
      for(const token of [learner.token,projector])assert.equal((await command(input('next',0),token)).statusCode,403);
      assert.equal((await command(input('next',0),other.token)).statusCode,404);
      assert.equal((await command(input('next',0),foreignLearner.token)).statusCode,404);
      assert.equal((await command(input('next',0),learner.token,same.id)).statusCode,404);
      assert.equal((await command(input('jump',0,b.slide(1)))).statusCode,404);
      assert.equal((await command(input('jump',0,otherRevision.slide(1)))).statusCode,404);
      for(const body of [input('jump',0),input('next',0,a.slide(2)),input('bad',0),input('next',-1),{...input('next',0),expectedSequence:'0'},{...input('next',0),role:'host'},input('jump',0,'not-uuid')]){
        assert.equal((await command(body)).statusCode,422,JSON.stringify(body));
      }
      await pool.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[host.id]);
      try{assert.equal((await command(input('next',0))).statusCode,404);}
      finally{await pool.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[host.id]);}
      await check(0,1,[1]);
    });
    let jump:Record<string,unknown>={},jumpReceipt:unknown;
    await t.test('next 1→2→3 then jump 3→7 leaves slides 4–6 locked',async()=>{
      await accepted(input('next',0),1,2);
      await accepted(input('next',1),2,3);
      jump=input('jump',2,a.slide(7));
      jumpReceipt=await accepted(jump,3,7);
      await check(3,7,[1,2,3,7]);
      const late=await join(sa.code);
      assert.deepEqual(late.snapshot,await snapshot());
      assert.deepEqual(await snapshot(second.token),await snapshot());
      const p=await snapshot(projector);
      assert.equal(p.currentSlideId,a.slide(7));assert.ok(!('releasedSlides' in p));
      assert.equal((await snapshot(host.token,same.id)).currentSlideId,a.slide(1));
      assert.deepEqual((await snapshot(host.token,same.id)).releasedSlides,[{slideId:a.slide(1),ordinal:1}]);
      assert.equal((await snapshot(other.token,sb.id)).currentSlideId,b.slide(1));
    });
    await t.test('backtracking retains released set, previous explicitly releases 6, next handles ordinal gap',async()=>{
      await accepted(input('jump',3,a.slide(2)),4,2);
      await check(4,2,[1,2,3,7]);
      await accepted(input('jump',4,a.slide(7)),5,7);
      await accepted(input('previous',5),6,6);
      await check(6,6,[1,2,3,6,7]);
      await accepted(input('next',6),7,7);
      await accepted(input('next',7),8,10);
      await check(8,10,[1,2,3,6,7,10]);
    });
    await t.test('exact receipt replay after later moves, changed payload conflict, boundaries and stale sequence',async()=>{
      const replay=await command({...jump,commandId:String(jump.commandId).toUpperCase(),slideId:a.slide(7).toUpperCase()});
      assert.equal(replay.statusCode,200,replay.body);assert.deepEqual(replay.json(),jumpReceipt);
      const conflict=await command({...jump,slideId:a.slide(4)});
      assert.equal(conflict.statusCode,409);assert.equal(conflict.json().code,'COMMAND_CONFLICT');
      const stale=await command(input('jump',2,a.slide(4)));
      assert.equal(stale.statusCode,409);assert.equal(stale.json().code,'STALE_SEQUENCE');
      const boundary=await command(input('next',8));
      assert.equal(boundary.statusCode,409);assert.equal(boundary.json().code,'SLIDE_BOUNDARY');
      const noChange=await command(input('jump',8,a.slide(10)));
      assert.equal(noChange.statusCode,409);assert.equal(noChange.json().code,'SLIDE_ALREADY_CURRENT');
      await check(8,10,[1,2,3,6,7,10]);
      await accepted(input('jump',8,a.slide(1)),9,1);
      assert.equal((await command(input('previous',9))).json().code,'SLIDE_BOUNDARY');
      await check(9,1,[1,2,3,6,7,10]);
    });
    let winning=4;
    await t.test('two different concurrent commands with same expected sequence: exactly one commits',async()=>{
      const commands=[input('jump',9,a.slide(4)),input('jump',9,a.slide(5))];
      const result=await Promise.all(commands.map(c=>command(c)));
      assert.deepEqual(result.map(r=>r.statusCode).sort(),[200,409]);
      const index=result.findIndex(r=>r.statusCode===200);
      winning=index===0?4:5;
      assert.equal(result[1-index]!.json().code,'STALE_SEQUENCE');
      await check(10,winning,[1,2,3,winning,6,7,10].sort((a,b)=>a-b));
      const rows=await pool.query('SELECT count(*) AS count FROM command_receipts WHERE session_id=$1 AND command_id=ANY($2::uuid[])',[sa.id,commands.map(c=>c.commandId)]);
      assert.equal(Number(rows.rows[0].count),1);
    });
    await t.test('concurrent duplicate retry increments once; same ID in another session is independent',async()=>{
      const c=input('jump',10,a.slide(2));
      const [x,y]=await Promise.all([command(c),command(c)]);
      assert.equal(x.statusCode,200,x.body);assert.equal(y.statusCode,200,y.body);
      assert.deepEqual(x.json(),y.json());
      await check(11,2,[1,2,3,winning,6,7,10].sort((a,b)=>a-b));
      const sameId=await command({...c,expectedSequence:0},host.token,same.id);
      assert.equal(sameId.statusCode,200,sameId.body);
      assert.equal(sameId.json().sequence,1);
      await check(11,2,[1,2,3,winning,6,7,10].sort((a,b)=>a-b));
    });
    await t.test('outbox insert failure rolls back release, cursor, sequence and receipt; retry succeeds',async()=>{
      const target=winning===4?5:4,body=input('jump',11,a.slide(target));
      // Artificial conflict in a disposable test DB forces the LAST write to fail.
      // Remove the injected row before retry; production code is unchanged.
      await pool.query("INSERT INTO outbox(session_id,sequence,event_type) VALUES($1,12,'session.changed')",[sa.id]);
      try{
        const r=await command(body);assert.equal(r.statusCode,503,r.body);
        assert.deepEqual(r.json(),{code:'SERVICE_UNAVAILABLE',message:'SERVICE_UNAVAILABLE'});
        await check(11,2,[1,2,3,winning,6,7,10].sort((a,b)=>a-b));
        assert.equal(Number((await pool.query('SELECT count(*) AS count FROM command_receipts WHERE session_id=$1 AND command_id=$2',[sa.id,body.commandId])).rows[0].count),0);
      }finally{await pool.query("DELETE FROM outbox WHERE session_id=$1 AND sequence=12 AND event_type='session.changed'",[sa.id]);}
      await accepted(body,12,target);
      await check(12,target,[1,2,3,4,5,6,7,10]);
      const receipts=await pool.query("SELECT response_sequence FROM command_receipts WHERE session_id=$1 AND operation='slide' ORDER BY response_sequence",[sa.id]);
      assert.deepEqual(receipts.rows.map(x=>Number(x.response_sequence)),Array.from({length:12},(_,i)=>i+1));
      const events=await pool.query("SELECT sequence FROM outbox WHERE session_id=$1 AND event_type='session.changed' ORDER BY sequence",[sa.id]);
      assert.deepEqual(events.rows.map(x=>Number(x.sequence)),Array.from({length:13},(_,i)=>i));
    });
    await t.test('end competes with slide command; exact historical retry works, new commands after end fail',async()=>{
      const race=input('next',12),endCommand={commandId:randomUUID(),expectedSequence:12};
      const endUrl='/v1/sessions/'+sa.id+'/end';
      const [m,e]=await Promise.all([command(race),request('POST',endUrl,host.token,endCommand)]);
      let endedSequence=13;
      if(m.statusCode===200){
        assert.equal(e.statusCode,409,e.body);assert.equal(e.json().code,'STALE_SEQUENCE');
        const stop=await request('POST',endUrl,host.token,{commandId:randomUUID(),expectedSequence:13});
        assert.equal(stop.statusCode,200,stop.body);endedSequence=14;
      }else{
        assert.equal(m.statusCode,409,m.body);assert.equal(m.json().code,'SESSION_ENDED');
        assert.equal(e.statusCode,200,e.body);
        const collision=await command({...input('next',endedSequence),commandId:endCommand.commandId});
        assert.equal(collision.statusCode,409);assert.equal(collision.json().code,'COMMAND_CONFLICT');
      }
      const retry=await command(jump);
      assert.equal(retry.statusCode,200,retry.body);assert.deepEqual(retry.json(),jumpReceipt);
      const opposite=await request('POST',endUrl,host.token,{commandId:jump.commandId,expectedSequence:2});
      assert.equal(opposite.statusCode,409);assert.equal(opposite.json().code,'COMMAND_CONFLICT');
      const denied=await command(input('next',endedSequence));assert.equal(denied.statusCode,409);assert.equal(denied.json().code,'SESSION_ENDED');
      for(const token of [host.token,learner.token,second.token,projector])assert.deepEqual(await snapshot(token),{sessionId:sa.id,state:'ended',sequence:endedSequence});
      assert.equal((await command(jump,learner.token)).statusCode,403);
      const stillLive=await snapshot(other.token,sb.id);assert.equal(stillLive.state,'live');assert.equal(stillLive.sequence,0);
      assert.equal((await request('GET','/v1/sessions/'+sb.id+'/slides/'+b.slide(7),foreignLearner.token)).statusCode,404);
    });
    // All approved fixture content is immutable; retain only in disposable test DB.
  }finally{if(app)await app.close();await pool.end();}
});
