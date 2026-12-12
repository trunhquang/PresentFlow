// F002-03 HTTP acceptance: real Fastify handlers, signed identities,
// disposable PostgreSQL. SQL only for adversarial fixtures and lock observation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {tokenDigest} from '../src/auth/credentials.js';
import {DRAFT_LIMITS,type DraftView,type DraftSlide} from '../src/authoring/contract.js';
import {buildServer} from '../src/server.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://draft-api.example.test',audience:'presentflow-api',jwksUrl:'https://draft-api.example.test/jwks'};
type Method='GET'|'POST'|'PUT'|'DELETE';
type Result=Awaited<ReturnType<ReturnType<typeof buildServer>['app']['inject']>>;
const item=(title='Slide',slideId:string|null=null,body='Nội dung',speakerNotes='PRIVATE_DRAFT',template='content')=>({slideId,title,body,speakerNotes,template});
const save=(version:number,slides:ReturnType<typeof item>[],title='Workshop')=>({expectedDraftVersion:version,title,slides});
const editable=(s:DraftSlide)=>item(s.title,s.slideId,s.body,s.speakerNotes,s.template);
const draftPath=(r:DraftView)=>'/v1/drafts/'+r.revisionId;
const deckPath=(room:string)=>'/v1/rooms/'+room+'/decks';
type Proof={caseId:string;observedWaiters:number;statuses:number[]};

test('F002-03 owner authoring HTTP, atomicity, concurrency and immutable live session',{skip:!url&&process.env.CI!=='true',timeout:180000},async t=>{
  assert.ok(url,'TEST_DATABASE_URL required in CI');
  const root=new Pool({connectionString:url,connectionTimeoutMillis:5000});
  const schema='pf_f002_crud_'+randomUUID().replaceAll('-','');
  let pool:Pool|undefined,app:ReturnType<typeof buildServer>['app']|undefined,disabled:ReturnType<typeof buildServer>['app']|undefined,created=false;
  const cases:{id:string;status:'PASS'}[]=[],proofs:Proof[]=[];
  let allowed=0,denied=0;
  try{
    await root.query('CREATE SCHEMA '+schema);created=true;
    const p=pool=new Pool({connectionString:url,options:'-c search_path='+schema+' -c lock_timeout=15000 -c statement_timeout=25000',max:12,connectionTimeoutMillis:5000});
    await migrate(p);
    const owner=randomUUID(),other=randomUUID(),viewer=randomUUID();
    for(const [id,entitled] of [[owner,true],[other,true],[viewer,false]] as const)
      await p.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1::uuid,$2,$1::uuid::text,$3)',[id,oidc.issuer,entitled]);
    const key=await generateKeyPair('RS256');
    const auth=new AuthService(p,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(key.publicKey),kid:'draft-ci',alg:'RS256',use:'sig'}]})));
    const signed=async(subject:string)=>new SignJWT({client_id:'presentflow-web',jti:randomUUID()})
      .setProtectedHeader({alg:'RS256',kid:'draft-ci',typ:'at+jwt'}).setIssuer(oidc.issuer).setAudience(oidc.audience)
      .setSubject(subject).setIssuedAt().setExpirationTime('10m').sign(key.privateKey);
    const token=await signed(owner),foreign=await signed(other),unentitled=await signed(viewer);
    const options={pool:p,auth,joinKey:randomBytes(32),enableRoomSessions:true};
    app=buildServer({...options,enableAuthoring:true}).app;const api=app;
    disabled=buildServer(options).app;
    function req(method:Method,path:string,payload?:unknown,bearerToken:string|null=token,contentType='application/json'){
      const headers:Record<string,string>={};
      if(bearerToken!==null)headers.authorization='Bearer '+bearerToken;
      if(payload!==undefined)headers['content-type']=contentType;
      return api.inject({method,url:path,headers,payload:payload===undefined?undefined:typeof payload==='string'?payload:JSON.stringify(payload),remoteAddress:'192.0.2.55'});
    }
    function check(r:Result,status:number,code?:string){
      assert.equal(r.statusCode,status,'unexpected HTTP status '+r.statusCode);
      assert.equal(r.headers['cache-control'],'no-store');
      if(status>=400){denied++;assert.deepEqual(r.json(),{code,message:code});if(status===401)assert.equal(r.headers['www-authenticate'],'Bearer');}
      else allowed++;
      if(status===204)assert.equal(r.body,'');
      return r;
    }
    const room=async(name:string,bearerToken=token)=>check(await req('POST','/v1/rooms',{name},bearerToken),201).json().roomId as string;
    const create=async(r:string,title='Workshop',bearerToken=token):Promise<DraftView>=>check(await req('POST',deckPath(r),{title},bearerToken),201).json();
    const get=async(d:DraftView,bearerToken=token):Promise<DraftView>=>check(await req('GET',draftPath(d),undefined,bearerToken),200).json();
    const put=async(d:DraftView,slides:ReturnType<typeof item>[],title=d.title,bearerToken=token):Promise<DraftView>=>check(await req('PUT',draftPath(d),save(d.draftVersion,slides,title),bearerToken),200).json();
    const approve=async(d:DraftView):Promise<DraftView>=>check(await req('POST',draftPath(d)+'/approve',{expectedDraftVersion:d.draftVersion}),200).json();
    const clone=async(d:DraftView):Promise<DraftView>=>check(await req('POST',draftPath(d)+'/clone',{expectedDraftVersion:d.draftVersion}),201).json();
    const runCase=async(id:string,label:string,fn:()=>Promise<void>)=>{await t.test(id+' '+label,async()=>{await fn();cases.push({id,status:'PASS'});console.log('PF_DRAFT_API_CASE_PASS '+id);});};
    async function ledger(sessionId:string){
      const r=await p.query("SELECT jsonb_build_object('session',to_jsonb(s),'releases',(SELECT jsonb_agg(to_jsonb(r) ORDER BY slide_id) FROM releases r WHERE r.session_id=s.id),'receipts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY command_id) FROM command_receipts c WHERE c.session_id=s.id),'outbox',(SELECT jsonb_agg(to_jsonb(o) ORDER BY sequence,event_type) FROM outbox o WHERE o.session_id=s.id),'notes',(SELECT jsonb_agg(to_jsonb(n) ORDER BY membership_id,slide_id) FROM notes n WHERE n.session_id=s.id)) value FROM sessions s WHERE s.id=$1",[sessionId]);
      assert.equal(r.rowCount,1);return r.rows[0]!.value;
    }
    async function locked<T>(caseId:string,sql:string,args:unknown[],actions:(()=>Promise<Result>)[],beforeRelease?:(gate:PoolClient)=>Promise<void>):Promise<Result[]>{
      const gate=await p.connect();const pending:Promise<Result>[]=[];let open=false;
      try{
        await gate.query('BEGIN');open=true;
        const gatePid=(await gate.query<{pid:number}>('SELECT pg_backend_pid() pid')).rows[0]!.pid;
        await gate.query(sql,args);
        async function waitFor(n:number){
          const until=Date.now()+6000;
          while(Date.now()<until){
            const q=await p.query<{pid:number;blockers:number[]}>('SELECT pid,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()');
            const chain=new Set([gatePid]);let changed=true;
            while(changed){changed=false;for(const a of q.rows)if(!chain.has(a.pid)&&a.blockers.some(b=>chain.has(b))){chain.add(a.pid);changed=true;}}
            if(chain.size-1>=n)return;
            await delay(30);
          }
          throw new Error('HTTP transaction did not enter actual PostgreSQL lock queue: '+caseId);
        }
        for(const action of actions){
          const pendingRequest=action();void pendingRequest.catch(()=>{});pending.push(pendingRequest);
          await waitFor(pending.length);
        }
        if(beforeRelease)await beforeRelease(gate);
        await gate.query('COMMIT');open=false;
        const results=await Promise.all(pending);
        proofs.push({caseId,observedWaiters:actions.length,statuses:results.map(r=>r.statusCode).sort((a,b)=>a-b)});
        return results;
      }finally{if(open)await gate.query('ROLLBACK');await Promise.allSettled(pending);gate.release();}
    }
    let aRoom='',bRoom='',draft!:DraftView,otherDraft!:DraftView,approved!:DraftView,liveId='',participant='',projector='',baseLedger:unknown;
    await runCase('AC-01','opt-in, private create/list/read, empty approval and start denied',async()=>{
      assert.throws(()=>buildServer({enableAuthoring:true}),/Authoring requires/);
      aRoom=await room('Product workshop');bRoom=await room('Other room',foreign);
      const off=await disabled!.inject({method:'POST',url:deckPath(aRoom),headers:{authorization:'Bearer '+token},payload:{title:'Disabled'}});
      assert.equal(off.statusCode,404);
      draft=await create(aRoom,'Workshop');
      assert.equal(draft.draftVersion,1);assert.equal(draft.revision,1);assert.equal(draft.approvedAt,null);assert.deepEqual(draft.slides,[]);
      assert.deepEqual(await get(draft),draft);
      const list=check(await req('GET',deckPath(aRoom)),200).json();
      assert.equal(list.revisions.length,1);assert.equal(list.revisions[0].revisionId,draft.revisionId);assert.equal(list.revisions[0].slideCount,0);assert.ok(!('slides' in list.revisions[0]));assert.equal(list.nextCursor,null);
      check(await req('POST',draftPath(draft)+'/approve',{expectedDraftVersion:1}),409,'INVALID_TRANSITION');
      check(await req('POST','/v1/rooms/'+aRoom+'/sessions',{deckRevisionId:draft.revisionId}),404,'NOT_FOUND');
      check(await req('POST',draftPath(draft)+'/clone',{expectedDraftVersion:1}),409,'INVALID_TRANSITION');
    });
    await runCase('AC-02','owner/entitlement/guest/projector/foreign IDs denied on all seven routes',async()=>{
      otherDraft=await create(bRoom,'Other',foreign);otherDraft=await put(otherDraft,[item('Other')],otherDraft.title,foreign);
      approved=await approve(await put(await create(aRoom,'Live base'),[item('Live slide',null,'PINNED_CONTENT','PRIVATE_SPEAKER_NOTE')],'Live base'));
      const started=check(await req('POST','/v1/rooms/'+aRoom+'/sessions',{deckRevisionId:approved.revisionId}),201).json();
      liveId=started.sessionId;const joined=check(await req('POST','/v1/join',{code:started.joinCode,displayName:'Participant'},null),201).json();
      participant=joined.token;
      const member=randomUUID();projector='pfg1_'+randomBytes(32).toString('base64url');
      await p.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Fixture projector')",[member,liveId,aRoom]);
      await p.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),member,liveId,tokenDigest(projector)]);
      baseLedger=await ledger(liveId);
      const operations:[Method,string,unknown?][]=[['GET',deckPath(aRoom)],['POST',deckPath(aRoom),{title:'Denied'}],['GET',draftPath(draft)],['PUT',draftPath(draft),save(1,[item()])],['POST',draftPath(draft)+'/approve',{expectedDraftVersion:1}],['POST',draftPath(draft)+'/clone',{expectedDraftVersion:1}],['DELETE',draftPath(draft),{expectedDraftVersion:1}]];
      for(const [method,path,body] of operations){
        for(const bearerToken of [null,'invalid'])check(await req(method,path,body,bearerToken),401,'UNAUTHORIZED');
        for(const bearerToken of [unentitled,participant,projector])check(await req(method,path,body,bearerToken),403,'FORBIDDEN');
        check(await req(method,path,body,foreign),404,'NOT_FOUND');
      }
      assert.deepEqual(await get(draft),draft);assert.deepEqual(await ledger(liveId),baseLedger);
      // A previously valid token must not keep privilege after entitlement removal.
      await p.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[other]);
      check(await req('GET',draftPath(otherDraft),undefined,foreign),403,'FORBIDDEN');
      await p.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[other]);
    });
    await runCase('AC-03','atomic ordered save, stable retained IDs, canonical IDs and no cross-draft slide references',async()=>{
      draft=await put(draft,[item('First'),item('Second'),item('Third')],'Original');
      const [one,two,three]=draft.slides;assert.ok(one&&two&&three);
      draft=await put(draft,[editable(three),{...editable(one),slideId:one.slideId.toUpperCase(),body:'Line 1\r\nLine 2'},item('New')],'Reordered');
      assert.equal(draft.draftVersion,3);assert.deepEqual(draft.slides.map(s=>s.ordinal),[1,2,3]);assert.deepEqual(draft.slides.slice(0,2).map(s=>s.slideId),[three.slideId,one.slideId]);
      assert.equal(draft.slides[1]!.body,'Line 1\nLine 2');assert.ok(!draft.slides.some(s=>s.slideId===two.slideId));assert.notEqual(draft.slides[2]!.slideId,two.slideId);
      for(const badId of [otherDraft.slides[0]!.slideId,approved.slides[0]!.slideId,randomUUID()])check(await req('PUT',draftPath(draft),save(3,[item('Foreign',badId)])),404,'NOT_FOUND');
      check(await req('PUT',draftPath(draft),save(3,[editable(draft.slides[0]!),{...editable(draft.slides[0]!),slideId:draft.slides[0]!.slideId.toUpperCase()}])),422,'INVALID_INPUT');
      assert.deepEqual(await get(draft),draft);
      assert.deepEqual(Object.keys(draft).sort(),['approvedAt','deckId','draftVersion','revision','revisionId','roomId','slides','sourceRevisionId','title']);
      assert.deepEqual(Object.keys(draft.slides[0]!).sort(),['body','ordinal','slideId','speakerNotes','template','title']);
    });
    await runCase('AC-04','strict HTTP validation, actual full escaped Unicode boundary and route-only 12 MiB limit',async()=>{
      for(const bad of [{...save(3,[item()]),ownerUserId:owner},{...save(3,[item()]),approvedAt:null},save(3,[]),save(3,[{...item(),template:'invalid'}]),save(3,[item('x'.repeat(201))])])
        check(await req('PUT',draftPath(draft),bad),422,'INVALID_INPUT');
      check(await req('PUT',draftPath(draft),'{bad json'),422,'INVALID_INPUT');
      check(await req('PUT',draftPath(draft),'x',token,'text/plain'),415,'UNSUPPORTED_MEDIA_TYPE');
      check(await req('GET',draftPath(draft)+'?owner=true'),422,'INVALID_INPUT');
      const cap=await create(aRoom,'Capacity');
      const full=save(1,Array.from({length:60},()=>item('😀'.repeat(200),null,'😀'.repeat(8000),'😀'.repeat(8000),'quiz')));
      const escaped=JSON.stringify(full).replace(/😀/gu,'\\ud83d\\ude00');
      assert.ok(Buffer.byteLength(escaped)>8*1024*1024&&Buffer.byteLength(escaped)<DRAFT_LIMITS.requestBytes);
      const max=check(await req('PUT',draftPath(cap),escaped),200).json() as DraftView;
      assert.equal(max.slides.length,60);assert.equal(max.slides[59]!.body,'😀'.repeat(8000));assert.equal(max.slides[59]!.speakerNotes,'😀'.repeat(8000));
      check(await req('PUT',draftPath(cap),JSON.stringify({title:'x'.repeat(DRAFT_LIMITS.requestBytes)})),413,'PAYLOAD_TOO_LARGE');
      check(await req('POST',deckPath(aRoom),{title:'x'.repeat(65*1024)}),413,'PAYLOAD_TOO_LARGE');
      const unchanged=await get(max);assert.equal(unchanged.draftVersion,2);assert.deepEqual(unchanged.slides,max.slides);
      assert.deepEqual(await get(draft),draft);
    });
    await runCase('AC-05','stale save and forced database failure after delete roll back all content and version',async()=>{
      check(await req('PUT',draftPath(draft),save(2,[item('Stale')])),409,'STALE_DRAFT');
      // Failure injection is isolated to this disposable schema.
      await p.query("CREATE FUNCTION pf_test_reject_insert() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.title='ROLLBACK_SENTINEL' THEN RAISE EXCEPTION 'private internal sentinel'; END IF; RETURN NEW; END $$");
      await p.query('CREATE TRIGGER pf_test_reject_insert BEFORE INSERT ON slides FOR EACH ROW EXECUTE FUNCTION pf_test_reject_insert()');
      try{
        check(await req('PUT',draftPath(draft),save(3,[editable(draft.slides[0]!),item('ROLLBACK_SENTINEL')],'Must roll back')),503,'SERVICE_UNAVAILABLE');
        assert.deepEqual(await get(draft),draft);
      }finally{await p.query('DROP TRIGGER pf_test_reject_insert ON slides');await p.query('DROP FUNCTION pf_test_reject_insert()');}
    });
    await runCase('AC-06','two real HTTP saves blocked on same revision, exactly one succeeds',async()=>{
      const r=await locked('AC-06','SELECT id FROM deck_revisions WHERE id=$1 FOR UPDATE',[draft.revisionId],[
        ()=>req('PUT',draftPath(draft),save(3,[item('Web winner')])),()=>req('PUT',draftPath(draft),save(3,[item('Flutter winner')]))]);
      assert.deepEqual(r.map(x=>x.statusCode).sort(),[200,409]);
      const win=check(r.find(x=>x.statusCode===200)!,200).json() as DraftView;
      check(r.find(x=>x.statusCode===409)!,409,'STALE_DRAFT');assert.equal(win.draftVersion,4);assert.deepEqual(await get(draft),win);draft=win;
    });
    await runCase('AC-07','real competing save versus approve, no stale approval or approved edit',async()=>{
      const d=await put(await create(aRoom,'Race'),[item('Initial')]);
      const r=await locked('AC-07','SELECT id FROM deck_revisions WHERE id=$1 FOR UPDATE',[d.revisionId],[
        ()=>req('PUT',draftPath(d),save(d.draftVersion,[item('Changed')])),()=>req('POST',draftPath(d)+'/approve',{expectedDraftVersion:d.draftVersion})]);
      assert.deepEqual(r.map(x=>x.statusCode).sort(),[200,409]);
      const win=check(r.find(x=>x.statusCode===200)!,200).json() as DraftView;
      check(r.find(x=>x.statusCode===409)!,409,win.approvedAt?'REVISION_APPROVED':'STALE_DRAFT');
      assert.deepEqual(await get(d),win);
      if(win.approvedAt){assert.equal(win.draftVersion,d.draftVersion);assert.deepEqual(win.slides,d.slides);}
      else {assert.equal(win.draftVersion,d.draftVersion+1);assert.equal(win.slides[0]!.title,'Changed');}
    });
    await runCase('AC-08','approved revision immutable, clone independent, old live ledger and role DTO pinned',async()=>{
      const base=await get(approved);assert.deepEqual(base,approved);
      for(const method of ['PUT','DELETE'] as const)check(await req(method,draftPath(approved),method==='PUT'?save(approved.draftVersion,[item('Mutate')]):{expectedDraftVersion:approved.draftVersion}),409,'REVISION_APPROVED');
      check(await req('POST',draftPath(approved)+'/approve',{expectedDraftVersion:approved.draftVersion}),409,'REVISION_APPROVED');
      check(await req('POST',draftPath(approved)+'/clone',{expectedDraftVersion:1}),409,'STALE_DRAFT');
      let copy=await clone(approved);assert.equal(copy.deckId,approved.deckId);assert.equal(copy.sourceRevisionId,approved.revisionId);assert.equal(copy.draftVersion,1);assert.equal(copy.approvedAt,null);assert.notEqual(copy.slides[0]!.slideId,approved.slides[0]!.slideId);assert.equal(copy.slides[0]!.speakerNotes,approved.slides[0]!.speakerNotes);
      copy=await put(copy,[item('New presentation',copy.slides[0]!.slideId,'NEW_CONTENT','NEW_PRIVATE')],'New title');copy=await approve(copy);
      assert.equal(copy.draftVersion,2);assert.ok(copy.approvedAt);
      assert.deepEqual(await ledger(liveId),baseLedger);
      const old=check(await req('GET','/v1/sessions/'+liveId+'/snapshot',undefined,participant),200).json();
      assert.equal(old.currentSlide.body,'PINNED_CONTENT');assert.equal(old.currentSlideId,approved.slides[0]!.slideId);
      assert.deepEqual(Object.keys(old.currentSlide).sort(),['authorizedAssetIds','body','slideId','title']);
      const next=check(await req('POST','/v1/rooms/'+aRoom+'/sessions',{deckRevisionId:copy.revisionId}),201).json();
      assert.equal(next.snapshot.currentSlideId,copy.slides[0]!.slideId);assert.notEqual(next.sessionId,liveId);
      check(await req('GET','/v1/sessions/'+next.sessionId+'/snapshot',undefined,participant),404,'NOT_FOUND');
      assert.deepEqual(await get(approved),base);assert.deepEqual(await ledger(liveId),baseLedger);
    });
    await runCase('AC-09','concurrent clone allocation serializes at deck, independent revisions and slide IDs',async()=>{
      const path=draftPath(approved)+'/clone',body={expectedDraftVersion:approved.draftVersion};
      const results=await locked('AC-09','SELECT id FROM decks WHERE id=$1 FOR UPDATE',[approved.deckId],[()=>req('POST',path,body),()=>req('POST',path,body)]);
      const [x,y]=results.map(r=>check(r,201).json() as DraftView);
      assert.ok(x&&y);assert.notEqual(x.revision,y.revision);assert.notEqual(x.revisionId,y.revisionId);assert.notEqual(x.slides[0]!.slideId,y.slides[0]!.slideId);
      assert.equal(x.sourceRevisionId,approved.revisionId);assert.equal(y.sourceRevisionId,approved.revisionId);assert.deepEqual(await get(approved),approved);
    });
    await runCase('AC-10','asset-bearing and legacy operations fail closed without losing asset metadata',async()=>{
      const d=await put(await create(aRoom,'With asset'),[item('Image')]);
      const assetId=randomUUID();
      await p.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image')",[assetId,d.slides[0]!.slideId,'fixture/'+assetId]);
      const assets=(await p.query('SELECT * FROM assets WHERE id=$1',[assetId])).rows;
      check(await req('PUT',draftPath(d),save(d.draftVersion,[item('Discard asset')])),409,'DRAFT_UNSUPPORTED_ASSETS');
      check(await req('DELETE',draftPath(d),{expectedDraftVersion:d.draftVersion}),409,'DRAFT_UNSUPPORTED_ASSETS');
      check(await req('POST',draftPath(d)+'/approve',{expectedDraftVersion:d.draftVersion}),409,'DRAFT_UNSUPPORTED_ASSETS');
      await p.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[d.revisionId]);
      check(await req('POST',draftPath(d)+'/clone',{expectedDraftVersion:d.draftVersion}),409,'CLONE_UNSUPPORTED_ASSETS');
      assert.deepEqual((await p.query('SELECT * FROM assets WHERE id=$1',[assetId])).rows,assets);
      const deck=randomUUID(),legacy=randomUUID();
      await p.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Legacy')",[deck,aRoom]);
      await p.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[legacy,deck,aRoom]);
      await p.query("INSERT INTO slides(id,revision_id,ordinal,title,body) VALUES($1,$2,7,'Legacy','Old data')",[randomUUID(),legacy]);
      await p.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[legacy]);
      check(await req('GET','/v1/drafts/'+legacy),404,'NOT_FOUND');
      check(await req('POST','/v1/drafts/'+legacy+'/clone',{expectedDraftVersion:1}),404,'NOT_FOUND');
      check(await req('POST','/v1/rooms/'+aRoom+'/sessions',{deckRevisionId:legacy}),201);
    });
    await runCase('AC-11','versioned delete and bounded keyset list, no private slide content in list',async()=>{
      const r=await room('Pagination');const d=await put(await create(r,'Remove me'),[item('Delete')]);
      check(await req('DELETE',draftPath(d),{expectedDraftVersion:1}),409,'STALE_DRAFT');
      check(await req('DELETE',draftPath(d),{expectedDraftVersion:d.draftVersion}),204);
      check(await req('GET',draftPath(d)),404,'NOT_FOUND');
      assert.equal((await p.query('SELECT count(*)::int n FROM slides WHERE revision_id=$1',[d.revisionId])).rows[0]!.n,0);
      const ids:string[]=[];
      for(let i=0;i<53;i++){
        const deck=randomUUID(),rev=randomUUID();ids.push(rev);
        await p.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deck,r,'List '+i]);
        await p.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title) VALUES($1,$2,$3,1,1,$4)',[rev,deck,r,'List '+i]);
      }
      const first=check(await req('GET',deckPath(r)),200).json();
      assert.equal(first.revisions.length,50);assert.ok(first.nextCursor);
      const second=check(await req('GET',deckPath(r)+'?cursor='+first.nextCursor),200).json();
      assert.equal(second.revisions.length,3);assert.equal(second.nextCursor,null);
      const all=[...first.revisions,...second.revisions];
      assert.deepEqual(all.map(x=>x.revisionId),ids.sort());
      assert.ok(all.every(x=>!('slides' in x)&&!('speakerNotes' in x)));
      check(await req('GET',deckPath(r)+'?cursor=invalid'),422,'INVALID_INPUT');
      check(await req('GET',deckPath(r)+'?cursor='+ids[0]+'&cursor='+ids[1]),422,'INVALID_INPUT');
    });
    await runCase('AC-12','owner change while request waits for room lock prevents mutation',async()=>{
      const r=await room('Transfer race'),d=await put(await create(r,'Before'),[item('Before')]);
      const results=await locked('AC-12','SELECT id FROM rooms WHERE id=$1 FOR UPDATE',[r],[
        ()=>req('PUT',draftPath(d),save(d.draftVersion,[item('Must not write')]))],async gate=>{
        await gate.query('UPDATE rooms SET owner_user_id=$2 WHERE id=$1',[r,other]);
      });
      check(results[0]!,404,'NOT_FOUND');
      assert.deepEqual(await get(d,foreign),d);check(await req('GET',draftPath(d)),404,'NOT_FOUND');
    });
    assert.deepEqual(cases.map(c=>c.id),Array.from({length:12},(_,i)=>'AC-'+String(i+1).padStart(2,'0')));
    assert.equal(proofs.length,4);
    const evidence=process.env.PF_DRAFT_API_EVIDENCE_DIR,checkout=process.env.PF_DRAFT_API_CHECKOUT;
    if(process.env.CI==='true'){assert.ok(evidence);assert.match(checkout??'',/^[0-9a-f]{40}$/);}
    if(evidence){
      await mkdir(evidence,{recursive:true});
      const postgres=(await p.query<{server_version:string}>('SHOW server_version')).rows[0]!.server_version;
      await writeFile(join(evidence,'draft-api-acceptance.json'),JSON.stringify({status:'PASS',feature:'F002-03',checkout,postgres,caseCount:cases.length,cases,lockProofs:proofs,httpAllowed:allowed,httpDenied:denied,atomicRollbackVerified:true,liveRevisionPinned:true,assetSafetyVerified:true,routeOnlyLimitBytes:DRAFT_LIMITS.requestBytes,scope:'Fastify signed-auth HTTP and disposable PostgreSQL; no UI/AI/import'},null,2)+'\n');
    }
    console.log('PF_DRAFT_API_PASS cases=12 observed_lock_queues=4 httpAllowed='+allowed+' httpDenied='+denied);
  }finally{
    try{if(disabled)await disabled.close();if(app)await app.close();}finally{
      try{if(pool)await pool.end();}finally{try{if(created)await root.query('DROP SCHEMA '+schema+' CASCADE');}finally{await root.end();}}
    }
  }
});
