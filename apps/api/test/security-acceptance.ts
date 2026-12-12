// F001-17: cross-surface security acceptance on a disposable schema and
// actual localhost HTTP/WebSocket server. All content/identities are synthetic.
// Run after other test files: the real dispatcher owns a DB-wide advisory lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,chmod,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join as pathJoin} from 'node:path';
import {deflateSync} from 'node:zlib';
import {setTimeout as delay} from 'node:timers/promises';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {io as connect,type Socket} from 'socket.io-client';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {tokenDigest} from '../src/auth/credentials.js';
import {FileAssetStore,contentKey,type PrivateAssetStore} from '../src/resources/store.js';
import {buildServer} from '../src/server.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://security.example.test',audience:'presentflow-api',jwksUrl:'https://security.example.test/jwks'};
type Json=Record<string,unknown>;
type Method='GET'|'HEAD'|'POST'|'PUT';
type Response={status:number;headers:Headers;bytes:Buffer;json:()=>Json};
type Actor={id:string;token:string};
type Guest={member:string;token:string};
type Asset={id:string;key:string;bytes:Buffer;mime:string;kind:string;valid:boolean};
type Slide={id:string;ordinal:number;title:string;body:string;notes:string;assets:Asset[]};
type Deck={room:string;revision:string;deckId:string;owner:Actor;slides:Map<number,Slide>};
type Session={id:string;code:string;deck:Deck};
type Frame={name:string;data:unknown};
type Client={socket:Socket;frames:Frame[]};
type Counts={httpAllowed:number;httpDenied:number;assetDenialsBeforeRead:number;socketAllowed:number;socketDenied:number;socketFramesVerified:number;forgedEventsRejected:number};

async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
  catch(e){await db.query('ROLLBACK');throw e;}
  finally{db.release();}
}
async function until(predicate:()=>boolean,label:string){
  const deadline=Date.now()+6000;
  while(Date.now()<deadline){if(predicate())return;await delay(20);}
  assert.fail('timed out: '+label);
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
function png(red:number){
  const chunk=(kind:string,data:Buffer)=>{
    const body=Buffer.concat([Buffer.from(kind),data]);let crc=0xffffffff;
    for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const size=Buffer.alloc(4),sum=Buffer.alloc(4);size.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([size,body,sum]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,red,30,60]))),chunk('IEND',Buffer.alloc(0))]);
}
function slide(d:Deck,n:number):Slide{const s=d.slides.get(n);assert.ok(s);return s;}
function asset(s:Slide,kind:string):Asset{const a=s.assets.find(x=>x.kind===kind&&x.valid);assert.ok(a);return a;}
function dto(s:Slide){return {slideId:s.id,title:s.title,body:s.body,authorizedAssetIds:s.assets.map(a=>a.id).sort()};}
function released(d:Deck,ordinals:number[]){return ordinals.map(ordinal=>({slideId:slide(d,ordinal).id,ordinal}));}
function route(s:Session,tail:string){return '/v1/sessions/'+s.id+'/'+tail;}
function slidePath(s:Session,id:string){return route(s,'slides/'+id);}
function assetPath(s:Session,id:string){return route(s,'assets/'+id);}
function notePath(s:Session,id:string){return slidePath(s,id)+'/note';}
function jump(d:Deck,n:number,sequence:number){return {commandId:randomUUID(),expectedSequence:sequence,action:'jump',slideId:slide(d,n).id};}
function end(sequence:number){return {commandId:randomUUID(),expectedSequence:sequence};}
function events(c:Client){return c.frames.filter(f=>f.name.startsWith('session.')&&f.name!=='session.ready');}

test('F001-17 real HTTP, private file store and WebSocket security acceptance',
  {skip:!url&&process.env.CI!=='true',timeout:180000},async t=>{
  assert.ok(url,'TEST_DATABASE_URL required in CI');
  const admin=new Pool({connectionString:url});
  const schema='sec_'+randomBytes(8).toString('hex');
  let pool:Pool|undefined,server:ReturnType<typeof buildServer>|undefined,root:string|undefined;
  const clients:Client[]=[];
  const counts:Counts={httpAllowed:0,httpDenied:0,assetDenialsBeforeRead:0,socketAllowed:0,socketDenied:0,socketFramesVerified:0,forgedEventsRejected:0};
  const cases:{id:string;status:'PASS';checks:Counts}[]=[];
  try{
    await admin.query('CREATE SCHEMA '+schema);
    const db=new Pool({connectionString:url,options:'-c search_path='+schema+' -c statement_timeout=10000',max:16,connectionTimeoutMillis:5000});
    pool=db;await migrate(db);
    const postgres=(await db.query<{server_version:string}>('SHOW server_version')).rows[0]!.server_version;
    root=await mkdtemp(pathJoin(tmpdir(),'pf-security-'));await chmod(root,0o700);
    const disk=await FileAssetStore.open(root),privateRoot=root;
    let reads=0;
    const store:PrivateAssetStore={readVerified:async key=>{reads++;return disk.readVerified(key);}};
    const keys=await generateKeyPair('RS256');
    const auth=new AuthService(db,createOidcVerifier(oidc,createLocalJWKSet({keys:[
      {...await exportJWK(keys.publicKey),kid:'security-ci',alg:'RS256',use:'sig'}]})));
    async function sign(id:string,audience=oidc.audience,typ='at+jwt'){
      return new SignJWT({client_id:'presentflow-web',jti:randomUUID(),role:'host',teacherEntitled:true})
        .setProtectedHeader({alg:'RS256',typ,kid:'security-ci'}).setIssuer(oidc.issuer).setAudience(audience)
        .setSubject(id).setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
    }
    async function presenter(entitled=true):Promise<Actor>{
      const id=randomUUID();
      await db.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,$4)',[id,oidc.issuer,id,entitled]);
      return {id,token:await sign(id)};
    }
    const host=await presenter(),outsideHost=await presenter(),unentitled=await presenter(false);
    const joinKey=randomBytes(32);
    server=buildServer({pool:db,auth,joinKey,enableRoomSessions:true,enableSlideAssets:true,assetStore:store,
      enablePrivateNotes:true,enableRealtime:true,realtimePollMs:0,socketRecheckMs:60000});
    const running=server,dispatcher=running.realtime!;
    const origin=await running.app.listen({host:'127.0.0.1',port:0});
    assert.ok(dispatcher.accepting);
    async function http(method:Method,path:string,token?:string,body?:Json,headers:Record<string,string>={}):Promise<Response>{
      const response=await fetch(origin+path,{method,redirect:'manual',signal:AbortSignal.timeout(8000),
        headers:{...headers,...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},
        body:body?JSON.stringify(body):undefined});
      const bytes=Buffer.from(await response.arrayBuffer());
      return {status:response.status,headers:response.headers,bytes,json:()=>JSON.parse(bytes.toString('utf8')) as Json};
    }
    function allowed(r:Response,status=200){
      assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');counts.httpAllowed++;
      return r.json();
    }
    function deny(r:Response,code:string,status:number,head=false){
      assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');
      assert.equal(r.headers.get('content-disposition'),null);
      if(head)assert.equal(r.bytes.length,0);else assert.deepEqual(r.json(),{code,message:code});
      if(status===401)assert.equal(r.headers.get('www-authenticate'),'Bearer');
      counts.httpDenied++;
    }
    async function blocked(method:Method,path:string,token:string|undefined,code:string,status:number,body?:Json,headers?:Record<string,string>){
      const before=reads;
      const r=await http(method,path,token,body,headers);deny(r,code,status,method==='HEAD');
      assert.equal(reads,before,'unauthorized request must not access private store');
      if(path.includes('/assets/'))counts.assetDenialsBeforeRead++;
      return r;
    }
    async function drain(){
      for(let i=0;i<20;i++)if(await dispatcher.runOnce()===0)return;
      assert.fail('outbox did not drain');
    }
    let color=0;
    async function makeDeck(owner:Actor,label:string,room?:string,approved=true):Promise<Deck>{
      const roomId=room??String(allowed(await http('POST','/v1/rooms',owner.token,{name:label}),201).roomId);
      const revision=randomUUID(),deckId=randomUUID(),slides=new Map<number,Slide>();
      await tx(db,async c=>{
        await c.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deckId,roomId,label]);
        await c.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[revision,deckId,roomId]);
        for(const n of [1,3,7]){
          const marker=label.replaceAll(' ','_')+'_'+n+'_'+randomUUID();
          const s:Slide={id:randomUUID(),ordinal:n,title:'TITLE_'+marker,body:'BODY_'+marker,notes:'PRIVATE_'+marker,assets:[]};
          slides.set(n,s);
          await c.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',
            [s.id,revision,n,s.title,s.body,s.notes]);
          async function put(kind:string,mime:string,bytes:Buffer,valid=true){
            const a={id:randomUUID(),key:contentKey(bytes),kind,mime,bytes,valid};
            await writeFile(pathJoin(privateRoot,a.key.slice(7)),bytes,{mode:0o600});
            await c.query('INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,$4,$5)',[a.id,s.id,a.key,mime,kind]);
            s.assets.push(a);
          }
          await put('image','image/png',png(++color));
          await put('thumbnail','image/png',png(++color));
          await put('pdf_page','image/png',png(++color));
          await put('attachment','text/plain',Buffer.from('ATTACHMENT_'+marker));
          if(n===1||n===3)await put('attachment','text/html',Buffer.from('UNSUPPORTED_HTML_'+marker),false);
          if(n===1)await put('pdf_page','application/pdf',Buffer.from('%PDF-1.7\nWHOLE_DECK_'+marker),false);
        }
        if(approved)await c.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[revision]);
      });
      return {room:roomId,revision,deckId,owner,slides};
    }
    const education=await makeDeck(host,'Education');
    const workshop=await makeDeck(outsideHost,'Product Workshop');
    const alternate=await makeDeck(host,'Alternate revision',education.room);
    const draft=await makeDeck(host,'Unapproved revision',education.room,false);
    async function start(d=education):Promise<Session>{
      const data=allowed(await http('POST','/v1/rooms/'+d.room+'/sessions',d.owner.token,{deckRevisionId:d.revision}),201);
      return {id:String(data.sessionId),code:String(data.joinCode),deck:d};
    }
    async function join(s:Session):Promise<Guest>{
      const data=allowed(await http('POST','/v1/join',undefined,{code:s.code,displayName:'Same display name'}),201);
      assert.equal(data.role,'participant');
      return {member:String(data.membershipId),token:String(data.token)};
    }
    async function projector(s:Session):Promise<Guest>{
      // Trusted fixture issuance only; production pairing remains Feature 004.
      const member=randomUUID(),token='pfg1_'+randomBytes(32).toString('base64url');
      await tx(db,async c=>{
        await c.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Fixture projector')",[member,s.id,s.deck.room]);
        await c.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),member,s.id,tokenDigest(token)]);
      });
      return {member,token};
    }
    async function snapshot(s:Session,token:string){return allowed(await http('GET',route(s,'snapshot'),token));}
    function live(s:Session,n:number,sequence:number,ordinals?:number[]){
      return {sessionId:s.id,state:'live',sequence,currentSlideId:slide(s.deck,n).id,currentSlide:dto(slide(s.deck,n)),
        ...(ordinals?{releasedSlides:released(s.deck,ordinals)}:{})};
    }
    async function move(s:Session,n:number,seq:number){
      const c=jump(s.deck,n,seq);
      assert.deepEqual(allowed(await http('POST',route(s,'commands'),s.deck.owner.token,c)),
        {commandId:c.commandId,sequence:seq+1,currentSlideId:slide(s.deck,n).id});
      return c;
    }
    async function stop(s:Session,seq:number){
      const c=end(seq);
      assert.deepEqual(allowed(await http('POST',route(s,'end'),s.deck.owner.token,c)),{sessionId:s.id,state:'ended',sequence:seq+1});
      return c;
    }
    async function ledger(s:Session){
      const r=await db.query<{value:unknown}>(`
        SELECT jsonb_build_object('state',s.state,'sequence',s.sequence,'current',s.current_slide_id,
          'endedAt',s.ended_at,
          'releases',COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.slide_id) FROM releases r WHERE r.session_id=s.id),'[]'::jsonb),
          'receipts',COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.command_id) FROM command_receipts c WHERE c.session_id=s.id),'[]'::jsonb),
          'events',COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.sequence) FROM outbox o WHERE o.session_id=s.id),'[]'::jsonb),
          'notes',COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.membership_id,n.slide_id) FROM notes n WHERE n.session_id=s.id),'[]'::jsonb)
        ) AS value FROM sessions s WHERE s.id=$1`,[s.id]);
      assert.equal(r.rowCount,1);return r.rows[0]!.value;
    }
    async function bytes(s:Session,a:Asset,token:string,headers:Record<string,string>={}){
      const before=reads,r=await http('GET',assetPath(s,a.id),token,undefined,headers);
      assert.equal(r.status,200);assert.deepEqual(r.bytes,a.bytes);assert.equal(reads,before+1);
      assert.equal(r.headers.get('cache-control'),'no-store');
      assert.equal(r.headers.get('content-type')?.split(';')[0],a.mime);
      assert.equal(r.headers.get('x-content-type-options'),'nosniff');
      assert.equal(r.headers.get('content-security-policy'),"default-src 'none'; sandbox");
      assert.equal(r.headers.get('cross-origin-resource-policy'),'same-origin');
      assert.equal(r.headers.get('referrer-policy'),'no-referrer');
      assert.equal(r.headers.get('accept-ranges'),'none');
      assert.equal(r.headers.get('content-disposition'),(a.kind==='attachment'?'attachment':'inline')+'; filename="'+a.id+(a.mime==='text/plain'?'.txt':'.png')+'"');
      assert.equal(r.headers.get('content-range'),null);
      assert.ok(!JSON.stringify([...r.headers]).includes(a.key));
      counts.httpAllowed++;
    }
    function makeClient(authData:Json):Client{
      const socket=connect(origin,{auth:authData,transports:['websocket'],autoConnect:false,reconnection:false,forceNew:true,timeout:4000});
      const c:Client={socket,frames:[]};
      socket.onAny((name:string,data:unknown)=>c.frames.push({name,data}));
      clients.push(c);return c;
    }
    async function subscribe(s:Session,token:string,role:string,extra:Json={}){
      const c=makeClient({...extra,token,sessionId:s.id.toUpperCase()});
      const ready=once(c.socket,'session.ready');c.socket.connect();
      assert.deepEqual(await ready,{sessionId:s.id});
      assert.equal(c.socket.io.engine.transport.name,'websocket');
      assert.deepEqual(c.frames,[{name:'foundation.connected',data:{version:'v1'}},{name:'session.ready',data:{sessionId:s.id}}]);
      const actual=running.io.sockets.sockets.get(c.socket.id!);
      assert.ok(actual);assert.equal(actual.data.scope.sessionId,s.id);assert.equal(actual.data.scope.role,role);
      assert.ok(actual.rooms.has('pf:session:'+s.id));
      assert.equal([...actual.rooms].filter(x=>x.startsWith('pf:session:')).length,1);
      counts.socketAllowed++;counts.socketFramesVerified+=2;
      return c;
    }
    async function socketDenied(data:Json){
      const c=makeClient(data),wait=once(c.socket,'connect_error');c.socket.connect();
      const error=await wait;assert.ok(error instanceof Error);assert.equal(error.message,'UNAUTHORIZED');
      assert.equal(c.socket.connected,false);assert.deepEqual(c.frames,[]);c.socket.disconnect();counts.socketDenied++;
    }
    async function expectEvents(c:Client,expected:Frame[]){
      await until(()=>events(c).length>=expected.length,'authorized event barrier');
      assert.deepEqual(events(c),expected);
      // No unknown application frames or non-allowlisted metadata.
      assert.equal(c.frames.length,expected.length+2);counts.socketFramesVerified+=expected.length;
    }
    function hint(s:Session,sequence:number,kind='session.changed'):Frame{
      return {name:kind,data:{sessionId:s.id,sequence,kind}};
    }
    async function runCase(id:string,label:string,fn:()=>Promise<void>){
      const before={...counts},firstClient=clients.length;
      await t.test(id+' '+label,async()=>{
        try{await fn();}
        finally{for(const c of clients.slice(firstClient))c.socket.disconnect();}
        const checks=Object.fromEntries(Object.entries(counts).map(([key,value])=>[key,value-before[key as keyof Counts]])) as Counts;
        cases.push({id,status:'PASS',checks});console.log('PF_SECURITY_CASE_PASS '+id+' '+JSON.stringify(checks));
      });
    }

    await runCase('SEC-01','missing, invalid, unknown and unentitled identity fails closed',async()=>{
      const s=await start(),first=slide(s.deck,1),before=await ledger(s);
      const paths:[Method,string,Json?][]=[
        ['GET',route(s,'snapshot')],['GET',slidePath(s,first.id)],['GET',assetPath(s,asset(first,'image').id)],
        ['GET',route(s,'presenter')],['GET',notePath(s,first.id)],
        ['PUT',notePath(s,first.id),{body:'fixture',expectedVersion:0}],
        ['POST',route(s,'commands'),jump(s.deck,7,0)],['POST',route(s,'end'),end(0)]];
      const invalid=[undefined,'bad-token','pfg1_'+randomBytes(32).toString('base64url'),
        await sign(randomUUID()),await sign(host.id,'wrong-audience'),await sign(host.id,oidc.audience,'JWT')];
      for(const token of invalid)for(const [method,path,body] of paths)await blocked(method,path,token,'UNAUTHORIZED',401,body);
      for(const [method,path,body] of paths)await blocked(method,path,unentitled.token,'NOT_FOUND',404,body);
      await blocked('POST','/v1/rooms',unentitled.token,'FORBIDDEN',403,{name:'Not entitled'});
      assert.equal(allowed(await http('GET','/v1/auth/me',unentitled.token)).teacherEntitled,false);
      assert.deepEqual(await ledger(s),before);
    });

    await runCase('SEC-02','known/guessed IDs across rooms and same-room sessions',async()=>{
      const a=await start(),b=await start(workshop),same=await start(),g=await join(a),foreign=await join(b),sameGuest=await join(same);
      const before=await Promise.all([a,b,same].map(ledger));
      for(const [s,token] of [[b,g.token],[same,g.token],[a,foreign.token],[a,sameGuest.token],[a,outsideHost.token],[b,host.token]] as const){
        const first=slide(s.deck,1);
        await blocked('GET',route(s,'snapshot'),token,'NOT_FOUND',404);
        await blocked('GET',route(s,'presenter'),token,'NOT_FOUND',404);
        await blocked('GET',slidePath(s,first.id),token,'NOT_FOUND',404);
        await blocked('GET',assetPath(s,asset(first,'image').id),token,'NOT_FOUND',404);
        await blocked('GET',notePath(s,first.id),token,'NOT_FOUND',404);
        await blocked('PUT',notePath(s,first.id),token,'NOT_FOUND',404,{body:'foreign',expectedVersion:0});
        await blocked('POST',route(s,'commands'),token,'NOT_FOUND',404,jump(s.deck,7,0));
        await blocked('POST',route(s,'end'),token,'NOT_FOUND',404,end(0));
      }
      for(const token of [host.token,g.token]){
        for(const d of [workshop,alternate,draft]){
          await blocked('GET',slidePath(a,slide(d,1).id),token,'NOT_FOUND',404);
          await blocked('GET',assetPath(a,asset(slide(d,1),'thumbnail').id),token,'NOT_FOUND',404);
        }
        await blocked('GET',slidePath(a,randomUUID()),token,'NOT_FOUND',404);
        await blocked('GET',assetPath(a,randomUUID()),token,'NOT_FOUND',404);
      }
      await blocked('POST','/v1/rooms/'+education.room+'/sessions',host.token,'NOT_FOUND',404,{deckRevisionId:draft.revision});
      assert.deepEqual(await snapshot(a,g.token),live(a,1,0,[1]));
      assert.deepEqual(await snapshot(same,host.token),live(same,1,0,[1]));
      assert.deepEqual(await Promise.all([a,b,same].map(ledger)),before);
    });

    await runCase('SEC-03','role-specific DTOs, presenter-only actions and read-only projector',async()=>{
      const s=await start(),g=await join(s),p=await projector(s),first=slide(s.deck,1),locked=slide(s.deck,3),before=await ledger(s);
      assert.deepEqual(await snapshot(s,g.token),live(s,1,0,[1]));
      assert.deepEqual(await snapshot(s,p.token),live(s,1,0));
      const presenter=allowed(await http('GET',route(s,'presenter'),host.token));
      assert.deepEqual(presenter,{sessionId:s.id,sequence:0,currentSlide:dto(first),speakerNotes:first.notes,nextSlide:dto(locked),
        outline:[1,3,7].map(n=>({slideId:slide(s.deck,n).id,ordinal:n,title:slide(s.deck,n).title}))});
      assert.deepEqual(allowed(await http('GET',slidePath(s,locked.id),host.token)),dto(locked));
      await bytes(s,asset(locked,'thumbnail'),host.token);
      for(const token of [g.token,p.token]){
        await blocked('GET',route(s,'presenter'),token,'FORBIDDEN',403);
        await blocked('POST',route(s,'commands'),token,'FORBIDDEN',403,jump(s.deck,7,0),{'x-role':'host'});
        await blocked('POST',route(s,'end'),token,'FORBIDDEN',403,end(0));
        await blocked('POST','/v1/rooms',token,'FORBIDDEN',403,{name:'Guest room'});
        await blocked('GET',slidePath(s,locked.id),token,'NOT_FOUND',404);
        await blocked('GET',assetPath(s,asset(locked,'thumbnail').id),token,'NOT_FOUND',404);
      }
      for(const token of [host.token,p.token]){
        await blocked('GET',notePath(s,first.id),token,'FORBIDDEN',403);
        await blocked('PUT',notePath(s,first.id),token,'FORBIDDEN',403,{body:'not owner',expectedVersion:0});
      }
      assert.deepEqual(await ledger(s),before,'host preview cannot release slides');
    });

    await runCase('SEC-04','jump exposes only explicitly released content, including thumbnails',async()=>{
      for(const d of [education,workshop]){
        const s=await start(d),g=await join(s),p=await projector(s),first=slide(d,1),skipped=slide(d,3),last=slide(d,7);
        await move(s,7,0);const late=await join(s);
        for(const token of [g.token,late.token]){
          assert.deepEqual(await snapshot(s,token),live(s,7,1,[1,7]));
          for(const visible of [first,last]){
            assert.deepEqual(allowed(await http('GET',slidePath(s,visible.id),token)),dto(visible));
            for(const a of visible.assets.filter(x=>x.valid))await bytes(s,a,token);
          }
          const known=await blocked('GET',slidePath(s,skipped.id),token,'NOT_FOUND',404);
          const absent=await blocked('GET',slidePath(s,randomUUID()),token,'NOT_FOUND',404);
          assert.deepEqual(known.bytes,absent.bytes);
          for(const a of skipped.assets)await blocked('GET',assetPath(s,a.id),token,'NOT_FOUND',404);
          await blocked('GET',notePath(s,skipped.id),token,'NOT_FOUND',404);
          await blocked('PUT',notePath(s,skipped.id),token,'NOT_FOUND',404,{body:'locked',expectedVersion:0});
        }
        assert.deepEqual(await snapshot(s,p.token),live(s,7,1));
        await blocked('GET',slidePath(s,first.id),p.token,'NOT_FOUND',404);
        await blocked('GET',assetPath(s,asset(first,'image').id),p.token,'NOT_FOUND',404);
        await bytes(s,asset(last,'thumbnail'),p.token);
        await move(s,1,1);assert.deepEqual(await snapshot(s,g.token),live(s,1,2,[1,7]));
        await bytes(s,asset(last,'image'),g.token);
        await blocked('GET',assetPath(s,asset(last,'image').id),p.token,'NOT_FOUND',404);
      }
    });

    await runCase('SEC-05','private bytes, HEAD/range, raw keys and unsupported whole-file media',async()=>{
      const s=await start(),g=await join(s),first=slide(s.deck,1),locked=slide(s.deck,3),a=asset(first,'image'),hidden=asset(locked,'thumbnail');
      const before=await ledger(s);
      await bytes(s,a,g.token,{range:'bytes=0-7'});
      const head=await http('HEAD',assetPath(s,a.id),g.token);
      assert.equal(head.status,200);assert.equal(head.bytes.length,0);assert.equal(head.headers.get('cache-control'),'no-store');
      counts.httpAllowed++;
      await blocked('HEAD',assetPath(s,hidden.id),g.token,'NOT_FOUND',404);
      await blocked('GET',assetPath(s,hidden.id),g.token,'NOT_FOUND',404,undefined,{range:'bytes=0-7'});
      const known=await blocked('GET',assetPath(s,hidden.id),g.token,'NOT_FOUND',404);
      const absent=await blocked('GET',assetPath(s,randomUUID()),g.token,'NOT_FOUND',404);
      assert.deepEqual(known.bytes,absent.bytes);
      await blocked('GET',assetPath(s,encodeURIComponent(a.key)),g.token,'INVALID_INPUT',422);
      for(const invalid of first.assets.filter(x=>!x.valid)){
        const n=reads;deny(await http('GET',assetPath(s,invalid.id),g.token),'ASSET_UNAVAILABLE',503);
        assert.equal(reads,n+1,'authorized but unsupported media is read then rejected');
      }
      for(const invalid of locked.assets.filter(x=>!x.valid))await blocked('GET',assetPath(s,invalid.id),g.token,'NOT_FOUND',404);
      assert.deepEqual(await ledger(s),before);
    });

    await runCase('SEC-06','private notes are membership-scoped; forged owner parameters rejected',async()=>{
      const s=await start(workshop),a=await join(s),b=await join(s),p=await projector(s),first=slide(s.deck,1),path=notePath(s,first.id);
      const secretA='FIXTURE_NOTE_A_'+randomUUID(),secretB='FIXTURE_NOTE_B_'+randomUUID();
      assert.deepEqual(allowed(await http('GET',path,a.token)),{body:'',version:0});
      assert.deepEqual(allowed(await http('PUT',path,a.token,{body:secretA,expectedVersion:0})),{body:secretA,version:1});
      assert.deepEqual(allowed(await http('GET',path,b.token)),{body:'',version:0});
      const before=await ledger(s);
      await blocked('GET',path+'?membershipId='+a.member,b.token,'INVALID_INPUT',422);
      await blocked('PUT',path,b.token,'INVALID_INPUT',422,{body:'forged',expectedVersion:0,membershipId:a.member});
      await blocked('PUT',path+'?membershipId='+a.member,b.token,'INVALID_INPUT',422,{body:'forged',expectedVersion:0});
      for(const token of [s.deck.owner.token,p.token])await blocked('GET',path,token,'FORBIDDEN',403);
      assert.deepEqual(await ledger(s),before);
      assert.deepEqual(allowed(await http('PUT',path,b.token,{body:secretB,expectedVersion:0})),{body:secretB,version:1});
      assert.deepEqual(allowed(await http('GET',path,a.token)),{body:secretA,version:1});
      const saved=await db.query('SELECT membership_id,body,version FROM notes WHERE session_id=$1 AND slide_id=$2 ORDER BY membership_id',[s.id,first.id]);
      assert.deepEqual(saved.rows,[{membership_id:a.member,body:secretA,version:1},{membership_id:b.member,body:secretB,version:1}].sort((x,y)=>x.membership_id.localeCompare(y.membership_id)));
      for(const token of [a.token,b.token,p.token,s.deck.owner.token]){
        const snap=JSON.stringify(await snapshot(s,token));
        assert.ok(!snap.includes(secretA)&&!snap.includes(secretB));
        assert.deepEqual(allowed(await http('GET',slidePath(s,first.id),token)),dto(first));
      }
      const hostDto=JSON.stringify(allowed(await http('GET',route(s,'presenter'),s.deck.owner.token)));
      assert.ok(!hostDto.includes(secretA)&&!hostDto.includes(secretB));
      const events=await db.query('SELECT sequence FROM outbox WHERE session_id=$1',[s.id]);
      assert.deepEqual(events.rows.map(x=>Number(x.sequence)),[0]);
    });

    await runCase('SEC-07','WebSocket handshake derives role/session; bad identities denied',async()=>{
      const a=await start(),b=await start(workshop),same=await start(),g=await join(a),p=await projector(a);
      await drain();
      for(const data of [{},{token:'bad-token',sessionId:a.id},{token:await sign(randomUUID()),sessionId:a.id},
        {token:unentitled.token,sessionId:a.id},{token:g.token,sessionId:b.id,role:'host'},
        {token:g.token,sessionId:same.id},{token:outsideHost.token,sessionId:a.id},
        {token:p.token,sessionId:b.id},{token:host.token,sessionId:randomUUID()},
        {token:g.token,sessionId:'not-a-uuid'}])await socketDenied(data);
      const c=await subscribe(a,g.token,'participant',{role:'host',roomId:b.deck.room});
      const projection=await subscribe(a,p.token,'projector',{role:'host'});
      const owner=await subscribe(a,host.token,'host',{role:'participant',roomId:b.deck.room});
      for(const x of [c,projection,owner])assert.deepEqual(events(x),[]);
      assert.deepEqual(await snapshot(a,g.token),live(a,1,0,[1]));
    });

    await runCase('SEC-08','metadata-only realtime events, no cross-room/session or note broadcast',async()=>{
      const a=await start(),b=await start(workshop),same=await start(),g=await join(a),reviewer=await join(a),p=await projector(a),bg=await join(b),sg=await join(same);
      await drain();
      const ac=await subscribe(a,g.token,'participant'),rc=await subscribe(a,reviewer.token,'participant'),
        pc=await subscribe(a,p.token,'projector'),hc=await subscribe(a,host.token,'host'),
        bc=await subscribe(b,bg.token,'participant'),sc=await subscribe(same,sg.token,'participant');
      const note='NO_BROADCAST_'+randomUUID();
      assert.deepEqual(allowed(await http('PUT',notePath(a,slide(a.deck,1).id),g.token,{body:note,expectedVersion:0})),{body:note,version:1});
      assert.equal(await dispatcher.runOnce(),0);
      await move(a,7,0);await drain();
      // Independent authorized events provide per-connection ordering barriers,
      // so an earlier leaked A frame cannot hide behind an arbitrary sleep.
      await move(b,7,0);await drain();await move(same,7,0);await drain();
      for(const c of [ac,rc,pc,hc])await expectEvents(c,[hint(a,1)]);
      await expectEvents(bc,[hint(b,1)]);await expectEvents(sc,[hint(same,1)]);
    });

    await runCase('SEC-09','forged client socket events disconnect without DB or room mutation',async()=>{
      const a=await start(),b=await start(workshop),g=await join(a),bg=await join(b);
      await drain();const healthy=await subscribe(b,bg.token,'participant');
      const before=await Promise.all([ledger(a),ledger(b)]);
      for(const name of ['session.join','session.changed','session.command','join','command']){
        const c=await subscribe(a,g.token,'participant',{role:'host'});
        const disconnected=once(c.socket,'disconnect');
        c.socket.emit(name,{sessionId:b.id,role:'host',sequence:999,commandId:randomUUID(),action:'jump',slideId:slide(b.deck,7).id});
        assert.equal(await disconnected,'io server disconnect');
        assert.deepEqual(events(c),[]);counts.forgedEventsRejected++;
      }
      assert.deepEqual(await Promise.all([ledger(a),ledger(b)]),before);
      await move(b,7,0);await drain();await expectEvents(healthy,[hint(b,1)]);
      assert.deepEqual(await snapshot(a,g.token),live(a,1,0,[1]));
    });

    await runCase('SEC-10','revocation, expiry and lost presenter entitlement before socket delivery',async()=>{
      const s=await start(workshop),revoked=await join(s),member=await join(s),expired=await join(s),healthy=await join(s);
      await drain();
      const a=await subscribe(s,revoked.token,'participant'),b=await subscribe(s,member.token,'participant'),
        c=await subscribe(s,expired.token,'participant'),h=await subscribe(s,s.deck.owner.token,'host'),ok=await subscribe(s,healthy.token,'participant');
      await move(s,7,0);
      await db.query('UPDATE guest_credentials SET revoked_at=clock_timestamp() WHERE token_hash=$1',[tokenDigest(revoked.token)]);
      await db.query('UPDATE memberships SET revoked_at=clock_timestamp() WHERE id=$1',[member.member]);
      await db.query("UPDATE guest_credentials SET created_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE token_hash=$1",[tokenDigest(expired.token)]);
      await db.query('UPDATE users SET teacher_entitled=false WHERE id=$1',[s.deck.owner.id]);
      try{
        await drain();await expectEvents(ok,[hint(s,1)]);
        for(const x of [a,b,c,h]){await until(()=>!x.socket.connected,'revoked socket disconnected');assert.deepEqual(events(x),[]);}
        for(const token of [revoked.token,member.token,expired.token]){
          await blocked('GET',route(s,'snapshot'),token,'UNAUTHORIZED',401);
          await blocked('GET',assetPath(s,asset(slide(s.deck,7),'image').id),token,'UNAUTHORIZED',401);
          await blocked('GET',notePath(s,slide(s.deck,7).id),token,'UNAUTHORIZED',401);
          await socketDenied({token,sessionId:s.id});
        }
        await blocked('GET',route(s,'presenter'),s.deck.owner.token,'NOT_FOUND',404);
        await blocked('POST',route(s,'commands'),s.deck.owner.token,'NOT_FOUND',404,jump(s.deck,1,1));
        await socketDenied({token:s.deck.owner.token,sessionId:s.id});
      }finally{await db.query('UPDATE users SET teacher_entitled=true WHERE id=$1',[s.deck.owner.id]);}
      assert.deepEqual(await snapshot(s,healthy.token),live(s,7,1,[1,7]));
    });

    await runCase('SEC-11','ended sessions metadata only, no fresh content/write/reconnect',async()=>{
      const s=await start(),peer=await start(workshop),g=await join(s),p=await projector(s),pg=await join(peer);
      await drain();const a=await subscribe(s,g.token,'participant'),b=await subscribe(s,p.token,'projector'),other=await subscribe(peer,pg.token,'participant');
      const prior=await move(s,7,0);await drain();
      const stopCommand=await stop(s,1);await drain();
      await expectEvents(a,[hint(s,1),hint(s,2,'session.ended')]);
      await expectEvents(b,[hint(s,1),hint(s,2,'session.ended')]);
      for(const c of [a,b])await until(()=>!c.socket.connected,'ended socket disconnected');
      const before=await ledger(s);
      for(const token of [g.token,p.token,host.token]){
        assert.deepEqual(await snapshot(s,token),{sessionId:s.id,state:'ended',sequence:2});
        await blocked('GET',slidePath(s,slide(s.deck,7).id),token,'SESSION_ENDED',409);
        await blocked('GET',assetPath(s,asset(slide(s.deck,7),'thumbnail').id),token,'SESSION_ENDED',409);
        await socketDenied({token,sessionId:s.id});
      }
      await blocked('GET',route(s,'presenter'),host.token,'SESSION_ENDED',409);
      await blocked('GET',notePath(s,slide(s.deck,7).id),g.token,'SESSION_ENDED',409);
      await blocked('PUT',notePath(s,slide(s.deck,7).id),g.token,'SESSION_ENDED',409,{body:'after end',expectedVersion:0});
      await blocked('POST',route(s,'commands'),host.token,'SESSION_ENDED',409,jump(s.deck,1,2));
      await blocked('POST',route(s,'end'),host.token,'SESSION_ENDED',409,end(2));
      await blocked('POST','/v1/join',undefined,'NOT_FOUND',404,{code:s.code,displayName:'Late'});
      assert.deepEqual(allowed(await http('POST',route(s,'commands'),host.token,prior)),{commandId:prior.commandId,sequence:1,currentSlideId:slide(s.deck,7).id});
      assert.deepEqual(allowed(await http('POST',route(s,'end'),host.token,stopCommand)),{sessionId:s.id,state:'ended',sequence:2});
      assert.deepEqual(await ledger(s),before);
      await move(peer,7,0);await drain();await expectEvents(other,[hint(peer,1)]);
      assert.equal(other.socket.connected,true);
    });

    await runCase('SEC-12','default-off resource routes and no raw whole-deck endpoints',async()=>{
      const s=await start(),g=await join(s),first=slide(s.deck,1),before=reads;
      const off=buildServer({pool:db,auth,joinKey,enableRoomSessions:true});
      try{
        for(const path of [slidePath(s,first.id),assetPath(s,asset(first,'image').id),route(s,'presenter'),notePath(s,first.id)]){
          assert.equal((await off.app.inject({url:path,headers:{authorization:'Bearer '+g.token}})).statusCode,404);counts.httpDenied++;
        }
      }finally{await off.app.close();}
      for(const path of [route(s,'deck'),route(s,'slides'),'/v1/decks/'+s.deck.deckId+'/download',
        '/v1/assets/'+asset(first,'image').id,'/v1/sessions/'+s.id+'/download']){
        const r=await http('GET',path,g.token);
        assert.equal(r.status,404);assert.ok(!r.bytes.toString('utf8').includes(first.body));counts.httpDenied++;
      }
      assert.equal(reads,before);
    });

    assert.deepEqual(cases.map(c=>c.id),Array.from({length:12},(_,i)=>'SEC-'+String(i+1).padStart(2,'0')));
    // Every negative asset lookup in blocked() asserted an unchanged real store
    // read counter. Valid but unsupported media is a separate denial category.
    assert.ok(counts.assetDenialsBeforeRead>0&&counts.httpDenied>0&&counts.socketDenied>0);
    const evidence={status:'PASS',feature:'F001-17',checkout:process.env.PF_SECURITY_CHECKOUT??null,
      postgresVersion:postgres,caseCount:cases.length,cases,counts,
      unauthorizedAssetStoreReads:0,transport:'real loopback HTTP and Socket.IO WebSocket',
      assetStore:'real private filesystem with instrumented reads',data:'synthetic disposable schema',
      scope:'Feature 001 API/socket/assets/notes; not an external pentest, production or full MVP acceptance'};
    const dir=process.env.PF_SECURITY_EVIDENCE_DIR;
    if(dir){await mkdir(dir,{recursive:true});await writeFile(pathJoin(dir,'security-acceptance.json'),JSON.stringify(evidence,null,2)+'\n');}
    console.log('PF_SECURITY_ACCEPTANCE_PASS cases='+cases.length+' '+JSON.stringify(counts)+' unauthorizedAssetStoreReads=0');
  }finally{
    for(const c of clients)c.socket.disconnect();
    try{if(server)await server.app.close();}
    finally{
      try{if(pool)await pool.end();}
      finally{
        try{await admin.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');}
        finally{try{await admin.end();}finally{if(root)await rm(root,{recursive:true,force:true});}}
      }
    }
  }
});
