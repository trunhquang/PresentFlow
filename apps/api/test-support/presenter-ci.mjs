// CI-only fixture service, never imported by production entrypoint.
// Real signed access tokens and real PostgreSQL; no demo auth bypass.
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,writeFile,chmod,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Pool} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../dist/src/db/migrate.js';
import {AuthService} from '../dist/src/auth/service.js';
import {createOidcVerifier} from '../dist/src/auth/oidc.js';
import {FileAssetStore,contentKey} from '../dist/src/resources/store.js';
import {buildServer} from '../dist/src/server.js';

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
async function seed(owner,name,title,approved=true,existingRoom){
  const room=existingRoom??randomUUID(),deck=randomUUID(),revision=randomUUID(),slides=[];
  const db=await pool.connect();
  try{
    await db.query('BEGIN');
    if(!existingRoom)await db.query('INSERT INTO rooms(id,owner_user_id,name) VALUES($1,$2,$3)',[room,owner,name]);
    await db.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deck,room,title]);
    await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[revision,deck,room]);
    for(const n of [1,2,3,7]){
      const id=randomUUID();slides.push(id);
      await db.query('INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$2,$3,$4,$5,$6)',[id,revision,n,'Slide '+n+' — Kiến trúc phần mềm','Nội dung kiểm thử '+n,'PRIVATE_NOTES_'+n]);
    }
    if(approved&&owner===host.id){
      const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X1ioAAAAASUVORK5CYII=','base64');
      const key=contentKey(bytes);await writeFile(join(root,key.slice(7)),bytes,{mode:0o600});
      await db.query("INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,'image/png','image')",[randomUUID(),slides[0],key]);
    }
    if(approved)await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[revision]);
    await db.query('COMMIT');return {room,revision,slides};
  }catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
const deck=await seed(host.id,'Lớp SE01','TicketBox — Giữ ghế');
await seed(host.id,'','DRAFT_NOT_VISIBLE',false,deck.room);
const other=await seed(foreign.id,'FOREIGN_ROOM','FOREIGN_DECK');
const {app}=buildServer({pool,auth,joinKey:randomBytes(32),enableRoomSessions:true,enableSlideAssets:true,assetStore:await FileAssetStore.open(root),enableRealtime:true});
const origin=await app.listen({host:'127.0.0.1',port:3101});
await writeFile(fixture,JSON.stringify({host:host.token,foreign:foreign.token,unentitled:unentitled.token,deck,other,origin}),{mode:0o600});
console.log('Presenter CI fixture ready');
async function close(){await app.close();await pool.end();await rm(root,{recursive:true,force:true});}
process.once('SIGTERM',()=>void close());process.once('SIGINT',()=>void close());
