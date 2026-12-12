// F002-07: actual Fastify/PostgreSQL and real isolated worker via host broker.
// All input decks are synthetic. No production service or storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {Pool} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {buildServer} from '../src/server.js';
import {AuthoringService} from '../src/authoring/service.js';
import {type DraftView} from '../src/authoring/contract.js';
import {PPTX_MIME,PPTX_BYTES,type Candidate} from '../src/pptx/contract.js';
import {configuredPptxParser} from '../src/pptx/adapter.js';

const url=process.env.TEST_DATABASE_URL;
const fixture=process.env.PF_PPTX_CI_FIXTURE;
const oidc={issuer:'https://pptx-import.example.test',audience:'presentflow-api',jwksUrl:'https://pptx-import.example.test/jwks'};
type Method='GET'|'POST'|'PUT'|'DELETE';
const pth=(d:DraftView)=>'/v1/drafts/'+d.revisionId;
const imports=(d:DraftView)=>pth(d)+'/import-jobs';
const item=(title='Existing',body='Pinned body')=>({slideId:null,title,body,speakerNotes:'EXISTING_PRIVATE',template:'content'});
test('F002-07 private import real backend and worker',{skip:(!url||!fixture)&&process.env.CI!=='true',timeout:180000},async t=>{
  assert.ok(url&&fixture);
  const broker=configuredPptxParser(process.env);assert.ok(broker,'Real parser broker required');
  const bytes=await readFile(fixture),workshop=await readFile(process.env.PF_PPTX_CI_WORKSHOP!);
  const root=new Pool({connectionString:url,connectionTimeoutMillis:5000});
  const schema='pf_import_'+randomUUID().replaceAll('-','');
  let pool:Pool|undefined,app:ReturnType<typeof buildServer>['app']|undefined,disabled:ReturnType<typeof buildServer>['app']|undefined,created=false;
  let parseCalls=0,afterParse:(()=>Promise<void>)|undefined;
  const cases:{id:string;status:string}[]=[];
  try{
    await root.query('CREATE SCHEMA '+schema);created=true;
    const p=pool=new Pool({connectionString:url,options:'-c search_path='+schema+' -c lock_timeout=15000 -c statement_timeout=25000',max:8});
    await migrate(p);
    assert.deepEqual(await migrate(p),[]);
    const owner=randomUUID(),other=randomUUID(),viewer=randomUUID();
    for(const [id,teacher] of [[owner,true],[other,true],[viewer,false]] as const)
      await p.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1::uuid,$2,$1::uuid::text,$3)',[id,oidc.issuer,teacher]);
    const pair=await generateKeyPair('RS256');
    const auth=new AuthService(p,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(pair.publicKey),kid:'import-ci',alg:'RS256',use:'sig'}]})));
    const sign=(id:string)=>new SignJWT({client_id:'presentflow-web',jti:randomUUID()}).setProtectedHeader({alg:'RS256',kid:'import-ci',typ:'at+jwt'}).setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(id).setIssuedAt().setExpirationTime('10m').sign(pair.privateKey);
    const token=await sign(owner),foreign=await sign(other),unentitled=await sign(viewer);
    const options={pool:p,auth,joinKey:randomBytes(32),enableRoomSessions:true,enableAuthoring:true};
    app=buildServer({...options,pptxParser:{parse:async data=>{parseCalls++;const result=await broker.parse(data);const hook=afterParse;afterParse=undefined;if(hook)await hook();return result;}}}).app;
    const api=app;disabled=buildServer(options).app;
    const req=(method:Method,path:string,body?:unknown,who:string|null=token)=>api.inject({method,url:path,
      headers:{...(who?{authorization:'Bearer '+who}:{}),...(body===undefined?{}:{'content-type':'application/json'})},
      payload:body===undefined?undefined:JSON.stringify(body)});
    const upload=(d:DraftView,data:Buffer|Readable=bytes,who:string|null=token,mime=PPTX_MIME,version=d.draftVersion)=>api.inject({
      method:'POST',url:imports(d),headers:{...(who?{authorization:'Bearer '+who}:{}),'content-type':mime,'x-pf-draft-version':String(version)},payload:data});
    type Response=Awaited<ReturnType<typeof req>>;
    const check=(r:Response,status:number,code?:string)=>{
      assert.equal(r.statusCode,status,'unexpected HTTP '+r.statusCode);
      assert.equal(r.headers['cache-control'],'no-store');
      if(code)assert.deepEqual(r.json(),{code,message:code});
      if(status===204)assert.equal(r.body,'');
      return r;
    };
    const room=check(await req('POST','/v1/rooms',{name:'Import workshop'}),201).json().roomId as string;
    const create=async(title='Import review'):Promise<DraftView>=>check(await req('POST','/v1/rooms/'+room+'/decks',{title}),201).json();
    const get=async(d:DraftView):Promise<DraftView>=>check(await req('GET',pth(d)),200).json();
    const candidate=async(d:DraftView):Promise<Candidate|null>=>check(await req('GET',imports(d)),200).json().candidate;
    const stage=async(d:DraftView,data:Buffer=bytes):Promise<Candidate>=>check(await upload(d,data),201).json().candidate;
    const cancel=async(d:DraftView,c:Candidate)=>check(await req('DELETE',imports(d),{importId:c.importId}),204);
    const apply=(d:DraftView,c:Candidate,mode='append',who:string|null=token)=>req('POST',imports(d)+'/apply',{importId:c.importId,expectedDraftVersion:d.draftVersion,mode},who);
    const save=(d:DraftView,title='Manual')=>req('PUT',pth(d),{title:d.title,expectedDraftVersion:d.draftVersion,slides:[item(title)]});
    const count=async()=>Number((await p.query('SELECT count(*)::int n FROM private_pptx_imports')).rows[0]!.n);
    const run=async(id:string,label:string,fn:()=>Promise<void>)=>{await t.test(id+' '+label,async()=>{await fn();cases.push({id,status:'PASS'});console.log('PF_PPTX_IMPORT_CASE_PASS '+id);});};
    let d=await create(),c!:Candidate;
    await run('PI-01','opt-in and authorization before worker',async()=>{
      assert.equal((await disabled!.inject({method:'GET',url:imports(d),headers:{authorization:'Bearer '+token}})).statusCode,404);
      check(await upload(d,bytes,null),401,'UNAUTHORIZED');
      check(await upload(d,bytes,foreign),404,'NOT_FOUND');
      check(await upload(d,bytes,unentitled),403,'FORBIDDEN');
      check(await req('GET',imports(d),undefined,foreign),404,'NOT_FOUND');
      check(await upload(d,bytes,token,'application/octet-stream'),415,'UNSUPPORTED_MEDIA_TYPE');
      check(await upload(d,bytes,token,PPTX_MIME,2),409,'STALE_DRAFT');
      assert.equal(parseCalls,0);assert.equal(await count(),0);
    });
    await run('PI-02','actual parser rejection and scoped upload ceiling',async()=>{
      check(await upload(d,Buffer.from('not a PPTX')),422,'PPTX_INVALID_ZIP');
      const calls=parseCalls;
      check(await upload(d,Buffer.alloc(PPTX_BYTES+1)),413,'PAYLOAD_TOO_LARGE');
      assert.equal(parseCalls,calls);assert.equal(await candidate(d),null);assert.deepEqual(await get(d),d);
    });
    await run('PI-03','private real review, unchanged draft, precise TTL',async()=>{
      c=await stage(d);
      assert.equal(c.sourceDraftVersion,1);assert.equal(c.revisionId,d.revisionId);
      assert.deepEqual(c.slides.map(s=>s.title),['TicketBox — Giữ ghế','Xác nhận đặt chỗ']);
      assert.equal(c.slides[0]!.speakerNotes,'SYNTHETIC_PRIVATE_NOTE');
      assert.ok(c.warnings.includes('TEXT_ONLY'));assert.ok(c.slides.every(s=>s.slideId===null));
      const row=(await p.query('SELECT created_at,expires_at,payload FROM private_pptx_imports WHERE id=$1',[c.importId])).rows[0]!;
      assert.equal(row.expires_at.getTime()-row.created_at.getTime(),24*60*60*1000);
      assert.deepEqual(Object.keys(row.payload).sort(),['slides','warnings']);
      assert.deepEqual(await candidate(d),c);assert.deepEqual(await get(d),d);
      const calls=parseCalls;check(await upload(d),409,'IMPORT_PENDING');assert.equal(parseCalls,calls);
    });
    await run('PI-04','foreign reads, cancel and apply denied; no source leakage',async()=>{
      check(await req('GET',imports(d),undefined,foreign),404,'NOT_FOUND');
      check(await req('DELETE',imports(d),{importId:c.importId},foreign),404,'NOT_FOUND');
      check(await apply(d,c,'append',foreign),404,'NOT_FOUND');
      check(await req('POST',pth(d)+'/approve',{expectedDraftVersion:1}),409,'IMPORT_PENDING');
      assert.deepEqual(await candidate(d),c);
    });
    await run('PI-05','cancel leaves draft untouched and deletes row',async()=>{
      await cancel(d,c);assert.equal(await candidate(d),null);assert.equal(await count(),0);assert.deepEqual(await get(d),d);
      check(await req('DELETE',imports(d),{importId:c.importId}),404,'NOT_FOUND');
    });
    await run('PI-06','append uses server candidate, CAS and new IDs; replay fails',async()=>{
      d=check(await save(d),200).json();
      const before=d;c=await stage(d,workshop);
      check(await req('POST',imports(d)+'/apply',{importId:c.importId,expectedDraftVersion:d.draftVersion,mode:'append',slides:[]}),422,'INVALID_INPUT');
      d=check(await apply(d,c),200).json();
      assert.equal(d.draftVersion,before.draftVersion+1);
      assert.equal(d.approvedAt,null);assert.equal(d.slides[0]!.slideId,before.slides[0]!.slideId);
      assert.deepEqual(d.slides.slice(1).map(s=>s.title),['Product Workshop','Thảo luận giải pháp']);
      assert.equal(new Set(d.slides.map(s=>s.slideId)).size,3);
      assert.equal(await candidate(d),null);assert.equal(await count(),0);
      check(await apply(d,c),404,'NOT_FOUND');
      check(await apply(before,c),409,'STALE_DRAFT');
    });
    await run('PI-07','stale candidate cannot overwrite, replace needs fresh review',async()=>{
      c=await stage(d);const changed=check(await save(d,'Competing edit'),200).json() as DraftView;
      check(await apply(d,c,'replace'),409,'STALE_DRAFT');
      check(await apply(changed,c,'replace'),409,'STALE_DRAFT');
      assert.deepEqual(await get(changed),changed);
      await cancel(changed,c);c=await stage(changed);
      d=check(await apply(changed,c,'replace'),200).json();
      assert.equal(d.slides.length,2);assert.equal(d.draftVersion,changed.draftVersion+1);
      assert.ok(d.slides.every(s=>s.slideId!==changed.slides[0]!.slideId));
    });
    await run('PI-08','actual expiry denial and cleanup of abandoned review',async()=>{
      c=await stage(d);
      await p.query("UPDATE private_pptx_imports SET created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '1 hour 1 second' WHERE id=$1",[c.importId]);
      assert.equal(await candidate(d),null);check(await apply(d,c),404,'NOT_FOUND');
      assert.equal(await new AuthoringService(p,auth).pruneImports(),1);
      assert.equal(await count(),0);assert.deepEqual(await get(d),d);
    });
    await run('PI-09','revalidate entitlement and version during upload and after real worker',async()=>{
      // The second request proves the first passed admission and owns the slot.
      // Commit the change between chunks, before Fastify receives the final byte.
      const streaming=(change:()=>Promise<void>)=>Readable.from((async function*(){
        yield bytes.subarray(0,1);
        check(await upload(d),429,'IMPORT_BUSY');
        await change();
        yield bytes.subarray(1);
      })());
      const calls=parseCalls;
      try{
        check(await upload(d,streaming(async()=>{await p.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[owner]);})),403,'FORBIDDEN');
      }finally{await p.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[owner]);}
      const uploading=d;
      check(await upload(uploading,streaming(async()=>{d=check(await save(uploading,'Edit during upload'),200).json();})),409,'STALE_DRAFT');
      assert.equal(d.draftVersion,uploading.draftVersion+1);
      assert.equal(parseCalls,calls);assert.equal(await count(),0);
      afterParse=async()=>{await p.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[owner]);};
      check(await upload(d),403,'FORBIDDEN');
      await p.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[owner]);assert.equal(await count(),0);
      const before=d;
      afterParse=async()=>{d=check(await save(before,'Edit while parsing'),200).json();};
      check(await upload(before),409,'STALE_DRAFT');assert.equal(await count(),0);assert.equal((await get(d)).draftVersion,before.draftVersion+1);
    });
    await run('PI-10','concurrent apply and save serialize; no double write',async()=>{
      const before=d;c=await stage(d);
      const results=await Promise.all([apply(before,c,'replace'),save(before,'Concurrent manual')]);
      assert.deepEqual(results.map(x=>x.statusCode).sort(),[200,409]);
      d=await get(d);assert.equal(d.draftVersion,before.draftVersion+1);
      const pending=await candidate(d);
      if(results[0]!.statusCode===200){assert.equal(pending,null);assert.equal(d.slides[0]!.title,'TicketBox — Giữ ghế');}
      else{assert.ok(pending);assert.equal(d.slides[0]!.title,'Concurrent manual');await cancel(d,pending);}
    });
    await run('PI-11','atomic rollback when candidate consumption fails',async()=>{
      c=await stage(d);
      await p.query("CREATE FUNCTION pf_import_test_abort() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test rollback'; END $$");
      await p.query('CREATE TRIGGER pf_import_test_abort BEFORE DELETE ON private_pptx_imports FOR EACH ROW EXECUTE FUNCTION pf_import_test_abort()');
      try{check(await apply(d,c,'replace'),503,'SERVICE_UNAVAILABLE');assert.deepEqual(await get(d),d);assert.deepEqual(await candidate(d),c);}
      finally{await p.query('DROP TRIGGER pf_import_test_abort ON private_pptx_imports');await p.query('DROP FUNCTION pf_import_test_abort()');}
      await cancel(d,c);
    });
    await run('PI-12','approved/asset guard and guest privacy, live revision pinned',async()=>{
      const approved=check(await req('POST',pth(d)+'/approve',{expectedDraftVersion:d.draftVersion}),200).json() as DraftView;
      const calls=parseCalls;check(await upload(approved),409,'REVISION_APPROVED');assert.equal(parseCalls,calls);
      const live=check(await req('POST','/v1/rooms/'+room+'/sessions',{deckRevisionId:approved.revisionId}),201).json();
      const guest=check(await req('POST','/v1/join',{code:live.joinCode,displayName:'Import attendee'},null),201).json().token as string;
      const snapshotPath='/v1/sessions/'+live.sessionId+'/snapshot';
      const snapshot=check(await req('GET',snapshotPath,undefined,guest),200).json();
      const copy=check(await req('POST',pth(approved)+'/clone',{expectedDraftVersion:approved.draftVersion}),201).json() as DraftView;
      check(await upload(copy,bytes,guest),403,'FORBIDDEN');
      c=await stage(copy);check(await req('GET',imports(copy),undefined,guest),403,'FORBIDDEN');
      check(await apply(copy,c,'replace',guest),403,'FORBIDDEN');
      const revised=check(await apply(copy,c,'replace'),200).json() as DraftView;
      assert.equal(revised.approvedAt,null);assert.deepEqual(await get(approved),approved);
      assert.deepEqual(check(await req('GET',snapshotPath,undefined,guest),200).json(),snapshot);
      assert.equal(JSON.stringify(snapshot).includes('SYNTHETIC_PRIVATE_NOTE'),false);
      const asset=check(await save(await create('Asset guard')),200).json() as DraftView;
      await p.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image')",[randomUUID(),asset.slides[0]!.slideId,'fixture/'+randomUUID()]);
      check(await upload(asset),409,'DRAFT_UNSUPPORTED_ASSETS');
    });
    await run('PI-13','per-owner quota, deletion cascade, no retained candidate',async()=>{
      const rows:DraftView[]=[];
      for(let i=0;i<3;i++){const draft=await create('Quota '+i);rows.push(draft);await stage(draft);}
      const extra=await create('Quota overflow');const calls=parseCalls;
      check(await upload(extra),429,'IMPORT_QUOTA');assert.equal(parseCalls,calls);
      for(const draft of rows)check(await req('DELETE',pth(draft),{expectedDraftVersion:draft.draftVersion}),204);
      assert.equal(await count(),0);
    });
    assert.deepEqual(cases.map(c=>c.id),Array.from({length:13},(_,i)=>'PI-'+String(i+1).padStart(2,'0')));
    const dir=process.env.PF_PPTX_IMPORT_EVIDENCE,checkout=process.env.PF_PPTX_IMPORT_CHECKOUT;
    if(dir){assert.match(checkout??'',/^[a-f0-9]{40}$/);await mkdir(dir,{recursive:true});
      await writeFile(join(dir,'pptx-import-api-acceptance.json'),JSON.stringify({status:'PASS',feature:'F002-07',checkout,caseCount:13,cases,realWorker:true,parseCalls,
        originalZipStored:false,expiredCandidatePruned:true,atomicRollback:true,liveRevisionPinned:true,remainingCandidates:await count()},null,2)+'\n');}
  }finally{
    afterParse=undefined;
    if(app)await app.close();if(disabled)await disabled.close();if(pool)await pool.end();
    if(created)await root.query('DROP SCHEMA '+schema+' CASCADE');await root.end();
  }
});
