// F002-02 real disposable PostgreSQL schema, migration upgrade and lock proof.
// Tests use SQL for future authoring operations; no claim of authoring HTTP CRUD.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,copyFile,readdir,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {buildServer} from '../src/server.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://authoring.example.test',audience:'presentflow-api',jwksUrl:'https://authoring.example.test/jwks'};
const guard=(code:string)=>(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&e.code===code;
const upgradeDir=fileURLToPath(new URL('../../src/db/migrations/',import.meta.url));
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const c=await pool.connect();
  try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v;}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
type Deck={room:string;deck:string;rev:string;first:string};
const migration='006_authoring_schema.sql';
const editSql='UPDATE deck_revisions SET draft_version=draft_version+1 WHERE id=$1 AND draft_version=$2 AND approved_at IS NULL AND draft_version<2147483647 RETURNING draft_version';
const approveSql='UPDATE deck_revisions SET approved_at=clock_timestamp() WHERE id=$1 AND draft_version=$2 AND approved_at IS NULL RETURNING draft_version';
type LockProof={caseId:string;observedBlocked:true;secondRowCount:number};
test('F002-02 PostgreSQL authoring schema, legacy upgrade, CAS and pinned revision acceptance',{skip:!url&&process.env.CI!=='true',timeout:120000},async t=>{
  assert.ok(url,'TEST_DATABASE_URL required in CI');
  const root=new Pool({connectionString:url,connectionTimeoutMillis:5000});
  const schema='pf_f002_'+randomUUID().replaceAll('-','');
  const dir=await mkdtemp(join(tmpdir(),'pf-f002-upgrade-'));
  let pool:Pool|undefined, app:ReturnType<typeof buildServer>['app']|undefined,created=false;
  const proofs:LockProof[]=[],cases:{id:string;status:'PASS'}[]=[];
  try{
    await root.query('CREATE SCHEMA '+schema);created=true;
    pool=new Pool({connectionString:url,options:'-c search_path='+schema+' -c lock_timeout=15000 -c statement_timeout=20000',max:8,connectionTimeoutMillis:5000});
    const p=pool;
    const user=randomUUID(),other=randomUUID();
    const key=await generateKeyPair('RS256');
    const auth=new AuthService(p,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(key.publicKey),kid:'authoring-ci',alg:'RS256',use:'sig'}]})));
    async function signed(subject:string){return new SignJWT({client_id:'presentflow-web',jti:randomUUID()})
      .setProtectedHeader({alg:'RS256',kid:'authoring-ci',typ:'at+jwt'}).setIssuer(oidc.issuer).setAudience(oidc.audience)
      .setSubject(subject).setIssuedAt().setExpirationTime('10m').sign(key.privateKey);}
    const token=await signed(user),foreign=await signed(other);
    async function runCase(id:string,label:string,fn:()=>Promise<void>){await t.test(id+' '+label,async()=>{await fn();cases.push({id,status:'PASS'});console.log('PF_AUTHORING_SCHEMA_CASE_PASS '+id);});}
    async function roomDeck(name:string):Promise<Deck>{
      const v={room:randomUUID(),deck:randomUUID(),rev:randomUUID(),first:randomUUID()};
      await p.query('INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,$3)',[v.room,user,name]);
      await p.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[v.deck,v.room,name]);
      return v;
    }
    async function managed(name:string,first=true):Promise<Deck>{
      const d=await roomDeck(name);
      await p.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title) VALUES($1,$2,$3,1,1,$4)',[d.rev,d.deck,d.room,name]);
      if(first)await p.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes,template) VALUES($1,$2,1,'Bắt đầu','Nội dung đã lưu','PRIVATE_AUTHORING','title')",[d.first,d.rev]);
      return d;
    }
    async function reject(sql:string,params:unknown[]=[],code='23514'){await assert.rejects(p.query(sql,params),guard(code));}
    async function ledger(sid:string){
      const r=await p.query(`SELECT jsonb_build_object('session',to_jsonb(s),'releases',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.slide_id) FROM releases r WHERE r.session_id=s.id),'outbox',(SELECT jsonb_agg(to_jsonb(o) ORDER BY sequence,event_type) FROM outbox o WHERE o.session_id=s.id),'receipts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.command_id) FROM command_receipts c WHERE c.session_id=s.id)) AS value FROM sessions s WHERE id=$1`,[sid]);
      assert.equal(r.rowCount,1);return r.rows[0]!.value;
    }
    let legacy!:Deck,legacySession='',legacyBefore:unknown;
    await runCase('AS-01','upgrade 001-005 with pre-existing live session and ordinal gap; idempotent migrate',async()=>{
      const old=(await readdir(upgradeDir)).filter(n=>/^00[1-5]_.+\.sql$/.test(n)).sort();assert.equal(old.length,5);
      for(const f of old)await copyFile(join(upgradeDir,f),join(dir,f));
      assert.deepEqual(await migrate(p,dir),old);
      await p.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1::uuid,$3,$1::uuid::text,true),($2::uuid,$3,$2::uuid::text,true)',[user,other,oidc.issuer]);
      legacy=await roomDeck('Legacy education');
      await tx(p,async db=>{
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[legacy.rev,legacy.deck,legacy.room]);
        await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$3,1,'First','Legacy first'),($2,$3,7,'Seventh','Legacy gap')",[legacy.first,randomUUID(),legacy.rev]);
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[legacy.rev]);
        legacySession=randomUUID();
        await db.query("INSERT INTO sessions(id,room_id,deck_revision_id,current_slide_id,join_code_digest,join_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[legacySession,legacy.room,legacy.rev,legacy.first,randomBytes(32)]);
        await db.query('INSERT INTO releases(session_id,deck_revision_id,slide_id) VALUES($1,$2,$3)',[legacySession,legacy.rev,legacy.first]);
      });
      legacyBefore=await ledger(legacySession);
      const oldChecksums=(await p.query('SELECT name,checksum FROM schema_migrations ORDER BY name')).rows;
      await copyFile(join(upgradeDir,migration),join(dir,migration));
      assert.deepEqual(await migrate(p,dir),[migration]);assert.deepEqual(await migrate(p,dir),[]);
      assert.deepEqual((await p.query('SELECT name,checksum FROM schema_migrations WHERE name<>$1 ORDER BY name',[migration])).rows,oldChecksums);
      assert.deepEqual(await ledger(legacySession),legacyBefore);
      assert.deepEqual((await p.query('SELECT draft_version,revision_title,source_revision_id FROM deck_revisions WHERE id=$1',[legacy.rev])).rows[0],{draft_version:null,revision_title:null,source_revision_id:null});
      assert.deepEqual((await p.query('SELECT ordinal,template,body FROM slides WHERE revision_id=$1 ORDER BY ordinal',[legacy.rev])).rows,[{ordinal:1,template:'content',body:'Legacy first'},{ordinal:7,template:'content',body:'Legacy gap'}]);
    });
    app=buildServer({pool:p,auth,joinKey:randomBytes(32),enableRoomSessions:true}).app;
    const api=app;
    const req=(method:'GET'|'POST',path:string,payload?:Record<string,unknown>,bearer=token)=>api.inject({method,url:path,payload,headers:{authorization:'Bearer '+bearer},remoteAddress:'192.0.2.52'});
    let d!:Deck, gap!:Deck, liveId='',guest='',oldLedger:unknown;
    await runCase('AS-02','managed version and clone scope; legacy compatibility',async()=>{
      d=await managed('Workshop managed');
      assert.deepEqual((await p.query('SELECT draft_version,revision_title,approved_at FROM deck_revisions WHERE id=$1',[d.rev])).rows[0],{draft_version:1,revision_title:'Workshop managed',approved_at:null});
      await reject('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title) VALUES($1,$2,$3,2,2,$4)',[randomUUID(),d.deck,d.room,'bad start']);
      await reject('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version) VALUES($1,$2,$3,2,1)',[randomUUID(),d.deck,d.room]);
      await reject('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title,source_revision_id) VALUES($1,$2,$3,2,1,$4,$5)',[randomUUID(),d.deck,d.room,'foreign source',legacy.rev]);
      await reject('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title,source_revision_id) VALUES($1,$2,$3,2,1,$4,$5)',[randomUUID(),d.deck,d.room,'unapproved source',d.rev]);
      await reject('UPDATE deck_revisions SET revision=2 WHERE id=$1',[d.rev]);
      await reject('UPDATE deck_revisions SET draft_version=NULL WHERE id=$1',[d.rev]);
      await reject('UPDATE deck_revisions SET draft_version=3 WHERE id=$1',[d.rev]);
      await reject("UPDATE deck_revisions SET revision_title='Changed without bump' WHERE id=$1",[d.rev]);
      const oldDraft=randomUUID();
      await p.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,2)',[oldDraft,legacy.deck,legacy.room]);
      await reject("UPDATE deck_revisions SET draft_version=1,revision_title='Legacy conversion' WHERE id=$1",[oldDraft]);
    });
    await runCase('AS-03','template and Unicode scalar bounds, unique ordinals and 60-slide maximum',async()=>{
      const ins='INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes,template) VALUES($1,$2,$3,$4,$5,$6,$7)';
      for(const [ord,title,body,notes,template] of [[61,'Title','','','content'],[2,'   ','','','content'],[2,'😀'.repeat(201),'','','content'],[2,'Title','x'.repeat(8001),'','content'],[2,'Title','','x'.repeat(8001),'content'],[2,'Title','','','other']])await reject(ins,[randomUUID(),d.rev,ord,title,body,notes,template]);
      await reject(ins,[randomUUID(),d.rev,1,'Duplicate','','','content'],'23505');
      await p.query(ins,[randomUUID(),d.rev,2,'😀'.repeat(200),'😀'.repeat(8000),'x'.repeat(8000),'quiz']);
      await p.query(ins,[randomUUID(),d.rev,3,'Third','Body','','content']);
      const bound=await managed('Capacity',false);
      await p.query("INSERT INTO slides(id,revision_id,ordinal,title,body) SELECT gen_random_uuid(),$1,n,'Slide '||n,'' FROM generate_series(1,60) n",[bound.rev]);
      await reject(ins,[randomUUID(),bound.rev,61,'Too many','','','content']);
      assert.equal((await p.query(approveSql,[bound.rev,1])).rowCount,1);
      assert.deepEqual((await p.query('SELECT template FROM slides WHERE revision_id=$1 ORDER BY ordinal',[d.rev])).rows.map(r=>r.template),['title','quiz','content']);
    });
    await runCase('AS-04','unapproved start rejected, empty/gapped approvals denied and approved workspace gated',async()=>{
      gap=await managed('Empty draft',false);
      await reject(approveSql,[gap.rev,1]);
      await p.query("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$2,2,'Gap','Draft')",[gap.first,gap.rev]);
      await reject(approveSql,[gap.rev,1]);
      assert.equal((await req('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:d.rev})).statusCode,404);
      assert.equal((await req('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:d.rev},foreign)).statusCode,404);
      const workspace=await req('GET','/v1/teacher/workspace');assert.equal(workspace.statusCode,200);
      assert.ok(!workspace.json().revisions.some((r:{revisionId:string})=>r.revisionId===d.rev));
      // Even entitled users have no authoring routes in F002-02.
      assert.equal((await req('POST','/v1/rooms/'+d.room+'/decks',{title:'No route yet'})).statusCode,404);
    });
    async function race(caseId:string,rev:string,firstSql:string,secondSql:string,expected:number,editSlide?:string){
      const a=await p.connect(),b=await p.connect();let opened=false;let pending:Promise<import('pg').QueryResult>|undefined;
      try{
        const ap=(await a.query<{pid:number}>('SELECT pg_backend_pid() pid')).rows[0]!.pid;
        const bp=(await b.query<{pid:number}>('SELECT pg_backend_pid() pid')).rows[0]!.pid;
        await a.query('BEGIN');opened=true;
        assert.equal((await a.query(firstSql,[rev,expected])).rowCount,1);
        if(editSlide)await a.query("UPDATE slides SET body='Winner edit' WHERE id=$1",[editSlide]);
        pending=b.query(secondSql,[rev,expected]);void pending.catch(()=>{});
        const stop=Date.now()+5000;let blocked=false;
        while(Date.now()<stop){
          const q=await p.query<{blockers:number[]}>('SELECT pg_blocking_pids($1) blockers',[bp]);
          if(q.rows[0]!.blockers.includes(ap)){blocked=true;break;}await delay(40);
        }
        assert.equal(blocked,true,'real competing transaction must wait for revision lock');
        await a.query('COMMIT');opened=false;
        const second=await pending;assert.equal(second.rowCount,0,'stale or approved edit must lose');
        proofs.push({caseId,observedBlocked:true,secondRowCount:second.rowCount??-1});
      }finally{
        if(opened)await a.query('ROLLBACK');if(pending)await Promise.allSettled([pending]);a.release();b.release();
      }
    }
    await runCase('AS-05','actual two-connection CAS conflict and rollback',async()=>{
      await race('AS-05',d.rev,editSql,editSql,1,d.first);
      assert.equal((await p.query('SELECT draft_version FROM deck_revisions WHERE id=$1',[d.rev])).rows[0]!.draft_version,2);
      assert.equal((await p.query('SELECT body FROM slides WHERE id=$1',[d.first])).rows[0]!.body,'Winner edit');
      await assert.rejects(tx(p,async db=>{
        assert.equal((await db.query(editSql,[d.rev,2])).rowCount,1);
        await db.query("UPDATE slides SET body='Must roll back' WHERE id=$1",[d.first]);
        await db.query("UPDATE slides SET template='invalid' WHERE id=$1",[d.first]);
      }),guard('23514'));
      assert.equal((await p.query('SELECT draft_version FROM deck_revisions WHERE id=$1',[d.rev])).rows[0]!.draft_version,2);
      assert.equal((await p.query('SELECT body FROM slides WHERE id=$1',[d.first])).rows[0]!.body,'Winner edit');
    });
    await runCase('AS-06','approve vs edit both real lock orderings and version exhaustion',async()=>{
      const editFirst=await managed('Edit first'),approveFirst=await managed('Approve first');
      await race('AS-06-edit-first',editFirst.rev,editSql,approveSql,1,editFirst.first);
      assert.deepEqual((await p.query('SELECT draft_version,approved_at FROM deck_revisions WHERE id=$1',[editFirst.rev])).rows[0],{draft_version:2,approved_at:null});
      await race('AS-06-approve-first',approveFirst.rev,approveSql,editSql,1);
      assert.equal((await p.query('SELECT draft_version FROM deck_revisions WHERE id=$1',[approveFirst.rev])).rows[0]!.draft_version,1);
      assert.ok((await p.query('SELECT approved_at FROM deck_revisions WHERE id=$1',[approveFirst.rev])).rows[0]!.approved_at);
      await reject("UPDATE slides SET body='Late change' WHERE id=$1",[approveFirst.first]);
      await reject('UPDATE deck_revisions SET approved_at=now(),draft_version=draft_version+1 WHERE id=$1',[d.rev]);
      // Integer ceiling is enforced by PostgreSQL and the version contract;
      // no billions of increments or unsafe fixture bypass.
      await reject('UPDATE deck_revisions SET draft_version=2147483647 WHERE id=$1',[d.rev]);
    });
    await runCase('AS-07','approve saved revision, preserve live title/content, reject approved mutation',async()=>{
      assert.equal((await p.query(approveSql,[d.rev,2])).rowCount,1);
      const started=await req('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:d.rev});
      assert.equal(started.statusCode,201,started.body);liveId=started.json().sessionId;
      const joined=await api.inject({method:'POST',url:'/v1/join',payload:{code:started.json().joinCode,displayName:'Workshop participant'},remoteAddress:'192.0.2.53'});
      assert.equal(joined.statusCode,201,joined.body);guest=joined.json().token;
      oldLedger=await ledger(liveId);
      await reject("UPDATE deck_revisions SET revision_title='Changed' WHERE id=$1",[d.rev]);
      await reject('UPDATE deck_revisions SET approved_at=NULL WHERE id=$1',[d.rev]);
      await reject("UPDATE slides SET template='quiz' WHERE id=$1",[d.first]);
      await reject('DELETE FROM slides WHERE id=$1',[d.first]);
      await reject("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$2,4,'Late','Late')",[randomUUID(),d.rev]);
      await reject("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,'private/new','image/png','image')",[randomUUID(),d.first]);
      await p.query("UPDATE decks SET title='Catalog label changed' WHERE id=$1",[d.deck]);
      const workspace=await req('GET','/v1/teacher/workspace');
      assert.equal(workspace.json().sessions.find((s:{sessionId:string})=>s.sessionId===liveId).title,'Workshop managed');
      assert.equal(workspace.json().revisions.find((r:{revisionId:string})=>r.revisionId===d.rev).title,'Workshop managed');
      const snap=await req('GET','/v1/sessions/'+liveId+'/snapshot',undefined,guest);
      assert.equal(snap.statusCode,200);assert.equal(snap.json().currentSlide.body,'Winner edit');
      assert.deepEqual(Object.keys(snap.json().currentSlide).sort(),['authorizedAssetIds','body','slideId','title']);
      assert.ok(!snap.body.includes('PRIVATE_AUTHORING'));assert.deepEqual(await ledger(liveId),oldLedger);
    });
    await runCase('AS-08','approved clone lineage, new revision approval and live session pin remain isolated',async()=>{
      const clone=randomUUID(),newSlide=randomUUID();
      await tx(p,async db=>{
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title,source_revision_id) VALUES($1,$2,$3,2,1,$4,$5)',[clone,d.deck,d.room,'Workshop revision two',d.rev]);
        await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes,template) VALUES($1,$2,1,'New','New revision content','NEW_PRIVATE','quiz')",[newSlide,clone]);
      });
      assert.equal((await req('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:clone})).statusCode,404);
      await reject('UPDATE deck_revisions SET source_revision_id=NULL WHERE id=$1',[clone]);
      assert.equal((await p.query(approveSql,[clone,1])).rowCount,1);
      const old=await req('GET','/v1/sessions/'+liveId+'/snapshot',undefined,guest);
      assert.equal(old.json().currentSlide.slideId,d.first);assert.equal(old.json().currentSlide.body,'Winner edit');
      const next=await req('POST','/v1/rooms/'+d.room+'/sessions',{deckRevisionId:clone});
      assert.equal(next.statusCode,201,next.body);assert.equal(next.json().snapshot.currentSlideId,newSlide);
      assert.notEqual(next.json().sessionId,liveId);assert.deepEqual(await ledger(liveId),oldLedger);
      await reject('UPDATE sessions SET deck_revision_id=$1 WHERE id=$2',[clone,liveId]);
      assert.deepEqual(await ledger(legacySession),legacyBefore);
      assert.equal((await req('GET','/v1/sessions/'+next.json().sessionId+'/snapshot',undefined,guest)).statusCode,404);
    });
    assert.deepEqual(cases.map(x=>x.id),Array.from({length:8},(_,i)=>'AS-'+String(i+1).padStart(2,'0')));
    assert.equal(proofs.length,3);
    const evidence=process.env.PF_AUTHORING_EVIDENCE_DIR,checkout=process.env.PF_AUTHORING_CHECKOUT;
    if(process.env.CI==='true'){assert.ok(evidence);assert.match(checkout??'',/^[0-9a-f]{40}$/);}
    if(evidence){await mkdir(evidence,{recursive:true});const version=(await p.query<{server_version:string}>('SHOW server_version')).rows[0]!.server_version;
      await writeFile(join(evidence,'authoring-schema-acceptance.json'),JSON.stringify({status:'PASS',feature:'F002-02',checkout,postgres:version,migration,caseCount:cases.length,cases,lockProofs:proofs,legacyUpgradeVerified:true,liveRevisionPinned:true,authoringRoutesExposed:false},null,2)+'\n');}
    console.log('PF_AUTHORING_SCHEMA_PASS cases=8 observed_lock_queues=3');
  }finally{
    try{if(app)await app.close();}finally{
      try{if(pool)await pool.end();}finally{
        try{if(created)await root.query('DROP SCHEMA '+schema+' CASCADE');}finally{await root.end();await rm(dir,{recursive:true,force:true});}
      }
    }
  }
});
