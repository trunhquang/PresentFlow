// CI-only fixture service, never imported by production entrypoint.
// Real signed access tokens and real PostgreSQL; no demo auth bypass.
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,writeFile,chmod,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {deflateSync} from 'node:zlib';
import {join} from 'node:path';
import {Pool} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../dist/src/db/migrate.js';
import {AuthService} from '../dist/src/auth/service.js';
import {createOidcVerifier} from '../dist/src/auth/oidc.js';
import {FileAssetStore,contentKey} from '../dist/src/resources/store.js';
import {buildServer} from '../dist/src/server.js';
import {configuredPptxParser} from '../dist/src/pptx/adapter.js';

const url=process.env.TEST_DATABASE_URL,fixture=process.env.PF_E2E_FIXTURE;
if(process.env.CI!=='true'||!url||!fixture||new URL(url).pathname!=='/presentflow_test'||new URL(url).hostname!=='127.0.0.1')throw Error('CI disposable DB required');
const pool=new Pool({connectionString:url});
const root=await mkdtemp(join(tmpdir(),'pf-presenter-assets-'));await chmod(root,0o700);
const issuer='https://presenter-ci.example.test',audience='presentflow-api';
const pair=await generateKeyPair('RS256');
const auth=new AuthService(pool,createOidcVerifier({issuer,audience,jwksUrl:issuer+'/jwks'},createLocalJWKSet({keys:[{...await exportJWK(pair.publicKey),kid:'presenter-ci',alg:'RS256',use:'sig'}]})));
await migrate(pool);
async function user(entitled=true){
  const id=randomUUID();await pool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,$4)',[id,issuer,id,entitled]);
  const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID()}).setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'presenter-ci'}).setIssuer(issuer).setAudience(audience).setSubject(id).setIssuedAt().setExpirationTime('20m').sign(pair.privateKey);
  return {id,token};
}
const host=await user(),foreign=await user(),unentitled=await user(false);
let color=0;
function png(){
  const chunk=(type,data)=>{
    const raw=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff;
    for(const b of raw){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const length=Buffer.alloc(4),sum=Buffer.alloc(4);length.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([length,raw,sum]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,++color,20,40]))),chunk('IEND',Buffer.alloc(0))]);
}
async function seed(owner,name,title,approved=true,existingRoom,notesFixture=false){
  const room=existingRoom??randomUUID(),deck=randomUUID(),revision=randomUUID(),slides=[],assets=[],attachments=[];
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    if(!existingRoom)await db.query('INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,$3)',[room,owner,name]);
    await db.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deck,room,title]);
    await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[revision,deck,room]);
    for(const n of [1,2,3,7]){
      const id=randomUUID();slides.push(id);
      await db.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',[id,revision,n,'Slide '+n+' — '+(notesFixture&&process.env.PF_MOBILE_WORKSHOP==='true'?'Product Roadmap':'Kiến trúc phần mềm'),'Nội dung kiểm thử '+n,'PRIVATE_NOTES_'+n]);
    }
    if(approved){
      for(const [index,slide] of slides.entries()){
        if(notesFixture&&index===1){assets.push(null);continue;}
        const bytes=png(),key=contentKey(bytes),asset=randomUUID();assets.push(asset);
        await writeFile(join(root,key.slice(7)),bytes,{mode:0o600});
        await db.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image')",[asset,slide,key]);
      }
      if(notesFixture){
        for(const index of [0,2]){
          const bytes=Buffer.from(index===0?'Tài liệu được công bố — <script>không thực thi</script>':'LOCKED_MATERIAL_SECRET','utf8');
          const key=contentKey(bytes),asset=randomUUID();attachments.push(asset);
          await writeFile(join(root,key.slice(7)),bytes,{mode:0o600});
          await db.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'text/plain','attachment')",[asset,slides[index],key]);
        }
      }
    }
    if(approved)await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[revision]);
    await db.query('COMMIT');return {room,revision,slides,assets,attachments};
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
const deck=await seed(host.id,'Lớp SE01','TicketBox — Giữ ghế');
await seed(host.id,'','DRAFT_NOT_VISIBLE',false,deck.room);
const other=await seed(foreign.id,'FOREIGN_ROOM','FOREIGN_DECK');
const mobileWorkshop=process.env.PF_MOBILE_WORKSHOP==='true';
const notesDeck=await seed(host.id,mobileWorkshop?'Workshop sản phẩm':'Notes Lab',mobileWorkshop?'Product Roadmap Workshop':'Ghi chú & tài liệu',true,undefined,true);
const {app}=buildServer({pool,auth,joinKey:randomBytes(32),enableRoomSessions:true,enableSlideAssets:true,assetStore:await FileAssetStore.open(root),enableRealtime:true,enablePrivateNotes:true,enableAuthoring:process.env.PF_AUTHORING_CI==='true',pptxParser:process.env.PF_AUTHORING_CI==='true'?configuredPptxParser(process.env):undefined});
// CI-only response tracing: route labels, status and entitlement boolean.
// Never log token, user ID, response body, notes, join code or headers.
if(mobileWorkshop)app.addHook('onSend',async(request,reply,payload)=>{
  const route=request.routeOptions.url;
  if(request.method==='GET'&&route==='/v1/auth/me'){
    let entitlement='unknown';
    try{
      const identity=JSON.parse(typeof payload==='string'?payload:Buffer.isBuffer(payload)?payload.toString('utf8'):'null');
      if(identity?.kind==='user'&&typeof identity.teacherEntitled==='boolean')entitlement=identity.teacherEntitled?'yes':'no';
    }catch{}
    console.log('PF_DEVICE_HTTP auth.me status='+reply.statusCode+' presenterEntitled='+entitlement);
  }else if(request.method==='GET'&&route==='/v1/teacher/workspace'){
    console.log('PF_DEVICE_HTTP presenter.workspace status='+reply.statusCode);
  }
  return payload;
});
const origin=await app.listen({host:'127.0.0.1',port:3101});
const pptx=mobileWorkshop&&process.env.PF_PPTX_CI_FIXTURE?{
  pptxEducation:(await readFile(process.env.PF_PPTX_CI_FIXTURE)).toString('base64'),
  pptxWorkshop:(await readFile(process.env.PF_PPTX_CI_WORKSHOP)).toString('base64')
}:{};
await writeFile(fixture,JSON.stringify({host:host.token,foreign:foreign.token,unentitled:unentitled.token,deck,other,notesDeck,origin,...pptx}),{mode:0o600});
console.log('Presenter CI fixture ready');
async function close(){await app.close();await pool.end();await rm(root,{recursive:true,force:true});}
process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
