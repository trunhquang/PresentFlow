import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,symlink,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {Pool,type PoolClient} from 'pg';
import {generateKeyPair,exportJWK,createLocalJWKSet,SignJWT} from 'jose';
import {migrate} from '../src/db/migrate.js';
import {AuthService} from '../src/auth/service.js';
import {createOidcVerifier} from '../src/auth/oidc.js';
import {tokenDigest} from '../src/auth/credentials.js';
import {buildServer} from '../src/server.js';
import {FileAssetStore,MAX_ASSET_BYTES,contentKey,type PrivateAssetStore} from '../src/resources/store.js';

const url=process.env.TEST_DATABASE_URL;
const oidc={issuer:'https://resources.example.test',audience:'presentflow-api',jwksUrl:'https://resources.example.test/jwks'};
async function tx<T>(pool:Pool,fn:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await pool.connect();
  try{await db.query('BEGIN');const v=await fn(db);await db.query('COMMIT');return v;}
  catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}
}
function png(red:number,green:number,blue:number){
  // Real, valid 1x1 RGB PNG with checksummed chunks.
  const chunk=(type:string,data:Buffer)=>{
    const body=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff;
    for(const byte of body){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const length=Buffer.alloc(4),sum=Buffer.alloc(4);length.writeUInt32BE(data.length);sum.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([length,body,sum]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,red,green,blue]))),chunk('IEND',Buffer.alloc(0))]);
}
async function put(root:string,bytes:Buffer){
  const key=contentKey(bytes);await writeFile(join(root,key.slice(7)),bytes,{mode:0o600});return key;
}

test('private file store rejects unsafe roots, keys, symlinks, missing, changed and oversized objects',async()=>{
  const root=await mkdtemp(join(tmpdir(),'pf-store-'));
  try{
    await chmod(root,0o700);
    const store=await FileAssetStore.open(root);
    const bytes=Buffer.from('known immutable bytes');
    const key=await put(root,bytes);
    assert.deepEqual(await store.readVerified(key),bytes);
    await assert.rejects(FileAssetStore.open('relative'));
    const openDir=join(root,'open');await mkdir(openDir,{mode:0o755});await chmod(openDir,0o755);
    await assert.rejects(FileAssetStore.open(openDir));
    const rootLink=join(root,'root-link');await symlink(openDir,rootLink);await assert.rejects(FileAssetStore.open(rootLink));
    for(const bad of ['../../etc/passwd','sha256:../test','private/foo','sha256:'+'0'.repeat(64)])await assert.rejects(store.readVerified(bad),{message:'ASSET_UNAVAILABLE'});
    const target=Buffer.from('symlink target');const linkKey=contentKey(target);
    await writeFile(join(root,'target'),target,{mode:0o600});await symlink(join(root,'target'),join(root,linkKey.slice(7)));
    await assert.rejects(store.readVerified(linkKey),{message:'ASSET_UNAVAILABLE'});
    await writeFile(join(root,key.slice(7)),Buffer.from('changed'));await assert.rejects(store.readVerified(key),{message:'ASSET_UNAVAILABLE'});
    const tooBig=Buffer.alloc(MAX_ASSET_BYTES+1,1);const bigKey=await put(root,tooBig);
    await assert.rejects(store.readVerified(bigKey),{message:'ASSET_UNAVAILABLE'});
  }finally{await rm(root,{recursive:true,force:true});}
});

test('F001-07 real PostgreSQL, signed identity and private bytes are scoped to released slides',{skip:!url,timeout:90000},async t=>{
  const root=await mkdtemp(join(tmpdir(),'pf-resources-'));
  await chmod(root,0o700);
  const pool=new Pool({connectionString:url});
  let app:ReturnType<typeof buildServer>['app']|undefined;
  try{
    await migrate(pool);
    const disk=await FileAssetStore.open(root);
    let reads=0;
    let pauseRead:undefined|{key:string;entered:()=>void;proceed:Promise<void>};
    const store:PrivateAssetStore={readVerified:async key=>{
      reads++;
      const pause=pauseRead;
      if(pause&&pause.key===key){pause.entered();await pause.proceed;}
      return disk.readVerified(key);
    }};
    const keys=await generateKeyPair('RS256');
    const auth=new AuthService(pool,createOidcVerifier(oidc,createLocalJWKSet({keys:[{...await exportJWK(keys.publicKey),kid:'resource-ci',alg:'RS256',use:'sig'}]})));
    const joinKey=randomBytes(32);
    async function teacher(){
      const id=randomUUID();
      await pool.query('INSERT INTO users(id,oidc_issuer,oidc_subject,teacher_entitled) VALUES($1,$2,$3,true)',[id,oidc.issuer,id]);
      const token=await new SignJWT({client_id:'presentflow-web',jti:randomUUID()})
        .setProtectedHeader({alg:'RS256',typ:'at+jwt',kid:'resource-ci'}).setIssuer(oidc.issuer).setAudience(oidc.audience).setSubject(id).setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
      return {id,token};
    }
    const host=await teacher(),foreign=await teacher();
    assert.throws(()=>buildServer({pool,auth,joinKey,enableSlideAssets:true,assetStore:store}),/requires room\/session API/);
    assert.throws(()=>buildServer({pool,auth,joinKey,enableRoomSessions:true,enableSlideAssets:true}),/private asset storage/);
    const off=buildServer({pool,auth,joinKey,enableRoomSessions:true});
    try{assert.equal((await off.app.inject('/v1/sessions/'+randomUUID()+'/presenter')).statusCode,404);}
    finally{await off.app.close();}
    app=buildServer({pool,auth,joinKey,enableRoomSessions:true,enableSlideAssets:true,assetStore:store}).app;
    const api=app;
    function req(method:'GET'|'POST'|'HEAD',path:string,token?:string,body?:Record<string,unknown>,extra:Record<string,string>={}){
      return api.inject({method,url:path,headers:{...extra,...(token?{authorization:'Bearer '+token}:{})},payload:body,remoteAddress:'192.0.2.47'});
    }
    async function room(token:string){
      const r=await req('POST','/v1/rooms',token,{name:'Resource test'});
      assert.equal(r.statusCode,201,r.body);return r.json().roomId as string;
    }
    const roomA=await room(host.token),roomB=await room(foreign.token);
    let color=0;
    async function deck(roomId:string,full=false){
      const rev=randomUUID(),deckId=randomUUID(),first=randomUUID(),second=randomUUID(),future=randomUUID();
      const assets:Record<string,{id:string;key:string;bytes:Buffer}>={};
      await tx(pool,async db=>{
        await db.query("INSERT INTO decks(id,room_id,title) VALUES($1,$2,'Private deck')",[deckId,roomId]);
        await db.query('INSERT INTO deck_revisions(id,deck_id,room_id,revision) VALUES($1,$2,$3,1)',[rev,deckId,roomId]);
        await db.query("INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes) VALUES($1,$4,1,'Released slide','VISIBLE_BODY','TEACHER_ONLY_1'),($2,$4,3,'Skipped slide','SKIPPED_SECRET','TEACHER_ONLY_2'),($3,$4,7,'Future slide','FUTURE_SECRET','TEACHER_ONLY_3')",[first,second,future,rev]);
        async function asset(name:string,slide:string,kind:string,mime:string,bytes:Buffer,mode:'normal'|'missing'|'legacy'|'symlink'='normal'){
          const aid=randomUUID(),key=mode==='legacy'?'../private/'+aid:contentKey(bytes);
          if(mode==='normal')await put(root,bytes);
          if(mode==='symlink'){await writeFile(join(root,'target-'+aid),bytes,{mode:0o600});await symlink(join(root,'target-'+aid),join(root,key.slice(7)));}
          await db.query('INSERT INTO assets(id,slide_id,object_key,media_type,kind) VALUES($1,$2,$3,$4,$5)',[aid,slide,key,mime,kind]);
          assets[name]={id:aid,key,bytes};
        }
        await asset('image',first,'image','image/png',png(++color,20,40));
        await asset('skipped',second,'thumbnail','image/png',png(++color,20,40));
        await asset('future',future,'pdf_page','image/png',png(++color,20,40));
        if(full){
          await asset('text',first,'attachment','text/plain',Buffer.from('Tài liệu đã mở'));
          await asset('page',first,'pdf_page','image/png',png(++color,20,40));
          await asset('thumb',first,'thumbnail','image/png',png(++color,20,40));
          await asset('badMime',first,'attachment','text/html',Buffer.from('<script>unsafe</script>'));
          await asset('rawPdf',first,'pdf_page','application/pdf',Buffer.from('%PDF-1.7\nNOT_A_PUBLIC_DECK'));
          await asset('badImage',first,'image','image/png',Buffer.from('not a png'));
          await asset('missing',first,'image','image/png',png(++color,20,40),'missing');
          await asset('legacy',first,'image','image/png',png(++color,20,40),'legacy');
          await asset('symlink',first,'image','image/png',png(++color,20,40),'symlink');
          await asset('changed',first,'image','image/png',png(++color,20,40));
        }
        await db.query('UPDATE deck_revisions SET approved_at=now() WHERE id=$1',[rev]);
      });
      const item=(name:string)=>{const result=assets[name];if(!result)throw Error('missing fixture '+name);return result;};
      return {rev,first,second,future,item};
    }
    const a=await deck(roomA,true),differentRevision=await deck(roomA),b=await deck(roomB);
    async function start(roomId:string,rev:string,token:string){
      const r=await req('POST','/v1/rooms/'+roomId+'/sessions',token,{deckRevisionId:rev});
      assert.equal(r.statusCode,201,r.body);return {id:r.json().sessionId as string,code:r.json().joinCode as string};
    }
    const sa=await start(roomA,a.rev,host.token),same=await start(roomA,a.rev,host.token),sb=await start(roomB,b.rev,foreign.token);
    async function learner(code:string){
      const r=await req('POST','/v1/join',undefined,{code,displayName:'Learner'});
      assert.equal(r.statusCode,201,r.body);return {token:r.json().token as string,member:r.json().membershipId as string};
    }
    const student=await learner(sa.code),otherStudent=await learner(same.code),outside=await learner(sb.code);
    const pm=randomUUID(),projector='pfg1_'+randomBytes(32).toString('base64url');
    await tx(pool,async db=>{
      await db.query("INSERT INTO memberships(id,session_id,room_id,role,display_name) VALUES($1,$2,$3,'projector','Projector')",[pm,sa.id,roomA]);
      await db.query("INSERT INTO guest_credentials(id,membership_id,session_id,member_role,token_hash,expires_at) VALUES($1,$2,$3,'projector',$4,now()+interval '1 hour')",[randomUUID(),pm,sa.id,tokenDigest(projector)]);
    });
    const path=(type:string,id?:string,session=sa.id)=>'/v1/sessions/'+session+'/'+type+(id?'/'+id:'');
    const slide=(id:string,token:string,session=sa.id)=>req('GET',path('slides',id,session),token);
    const asset=(name:string,token:string,session=sa.id)=>req('GET',path('assets',a.item(name).id,session),token);
    const snapshot=async(token:string)=>{const r=await req('GET',path('snapshot'),token);assert.equal(r.statusCode,200,r.body);return r.json();};
    const move=async(target:string,seq:number)=>{const r=await req('POST',path('commands'),host.token,{commandId:randomUUID(),expectedSequence:seq,action:'jump',slideId:target});assert.equal(r.statusCode,200,r.body);};
    await t.test('authorized slide DTO has no speaker notes or unreleased metadata; uppercase IDs normalize',async()=>{
      for(const token of [host.token,student.token,projector]){
        const r=await slide(a.first,token);assert.equal(r.statusCode,200,r.body);
        assert.deepEqual(Object.keys(r.json()).sort(),['authorizedAssetIds','body','slideId','title']);
        assert.equal(r.json().body,'VISIBLE_BODY');assert.ok(r.json().authorizedAssetIds.includes(a.item('image').id));
        for(const value of ['TEACHER_ONLY','FUTURE_SECRET','SKIPPED_SECRET','sha256:',a.future])assert.ok(!r.body.includes(value));
        assert.equal(r.headers['cache-control'],'no-store');
      }
      assert.equal((await slide(a.first.toUpperCase(),student.token,sa.id.toUpperCase())).statusCode,200);
      assert.equal((await req('GET',path('slides',a.first))).statusCode,401);
      assert.equal((await slide(a.future,host.token)).json().body,'FUTURE_SECRET');
    });
    await t.test('private presenter: host-only current notes, next and outline; preview does not release',async()=>{
      const r=await req('GET',path('presenter'),host.token);assert.equal(r.statusCode,200,r.body);
      const p=r.json();assert.equal(p.speakerNotes,'TEACHER_ONLY_1');
      assert.equal(p.nextSlide.slideId,a.second);assert.equal(p.nextSlide.body,'SKIPPED_SECRET');
      assert.deepEqual(p.outline.map((x:{ordinal:number})=>x.ordinal),[1,3,7]);assert.equal(p.sequence,0);
      assert.ok(!r.body.includes('TEACHER_ONLY_2'));assert.ok(!r.body.includes('FUTURE_SECRET'));assert.ok(!r.body.includes('sha256:'));
      for(const token of [student.token,projector])assert.equal((await req('GET',path('presenter'),token)).statusCode,403);
      assert.equal((await req('GET',path('presenter'),foreign.token)).statusCode,404);
      assert.equal((await slide(a.second,student.token)).statusCode,404);
      assert.deepEqual((await snapshot(student.token)).releasedSlides,[{slideId:a.first,ordinal:1}]);
    });
    await t.test('direct ID guessing, cross-session/revision/room and locked asset denial before storage lookup',async()=>{
      const before=reads;
      for(const token of [student.token,projector]){
        assert.equal((await slide(a.future,token)).statusCode,404);
        assert.equal((await asset('future',token)).statusCode,404);
        assert.equal((await asset('skipped',token)).statusCode,404);
      }
      for(const token of [foreign.token,otherStudent.token,outside.token]){
        assert.equal((await slide(a.first,token)).statusCode,404);
        assert.equal((await asset('image',token)).statusCode,404);
      }
      for(const d of [b,differentRevision]){
        assert.equal((await slide(d.first,host.token)).statusCode,404);
        assert.equal((await req('GET',path('assets',d.item('image').id),host.token)).statusCode,404);
      }
      assert.equal((await req('GET',path('assets',randomUUID()),student.token)).statusCode,404);
      assert.equal((await req('GET',path('assets',a.item('image').id))).statusCode,401);
      assert.equal((await req('HEAD',path('assets',a.item('future').id),student.token)).statusCode,404);
      assert.equal((await req('GET',path('assets','not-a-uuid'),student.token)).statusCode,422);
      assert.equal(reads,before);
    });
    await t.test('private raster, page, thumbnail and attachment bytes have integrity and security headers',async()=>{
      for(const name of ['image','thumb','page','text']){
        const r=await asset(name,student.token);assert.equal(r.statusCode,200,r.body);
        assert.deepEqual(r.rawPayload,a.item(name).bytes);
        assert.equal(createHash('sha256').update(r.rawPayload).digest('hex'),a.item(name).key.slice(7));
        assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['x-content-type-options'],'nosniff');
        assert.equal(r.headers['cross-origin-resource-policy'],'same-origin');assert.equal(r.headers['accept-ranges'],'none');
        assert.ok(String(r.headers['content-security-policy']).includes("default-src 'none'"));
        assert.ok(String(r.headers['content-disposition']).startsWith(name==='text'?'attachment':'inline'));
        assert.equal(r.headers.location,undefined);
      }
      const r=await req('GET',path('assets',a.item('image').id),student.token,undefined,{range:'bytes=0-2'});
      assert.equal(r.statusCode,200);assert.deepEqual(r.rawPayload,a.item('image').bytes);
      assert.equal((await asset('future',host.token)).statusCode,200);
      assert.equal((await asset('future',student.token)).statusCode,404);
    });
    await t.test('corrupt, absent, unsafe MIME, raw PDF, symlink and legacy objects fail closed',async()=>{
      await writeFile(join(root,a.item('changed').key.slice(7)),Buffer.from('tampered bytes'));
      for(const name of ['badMime','rawPdf','badImage','missing','legacy','symlink','changed']){
        const r=await asset(name,student.token);
        assert.equal(r.statusCode,503,name+': '+r.body);
        assert.deepEqual(r.json(),{code:'ASSET_UNAVAILABLE',message:'ASSET_UNAVAILABLE'});
        assert.ok(!r.body.includes(root));assert.ok(!r.body.includes(a.item(name).key));
      }
    });
    await t.test('jump then back: participant retains released bytes; projector only current; skipped stays locked',async()=>{
      await move(a.future,0);
      const now=await snapshot(student.token);assert.deepEqual(now.releasedSlides,[{slideId:a.first,ordinal:1},{slideId:a.future,ordinal:7}]);
      assert.equal((await slide(a.future,student.token)).statusCode,200);
      assert.equal((await asset('future',student.token)).statusCode,200);
      assert.equal((await asset('image',projector)).statusCode,404);
      assert.equal((await slide(a.first,projector)).statusCode,404);
      assert.equal((await asset('future',projector)).statusCode,200);
      assert.equal((await req('GET',path('presenter'),host.token)).json().nextSlide,null);
      await move(a.first,1);
      assert.equal((await asset('future',student.token)).statusCode,200);
      assert.equal((await asset('future',projector)).statusCode,404);
      assert.equal((await asset('skipped',student.token)).statusCode,404);
      assert.equal((await slide(a.second,student.token)).statusCode,404);
      const independent=await req('GET',path('snapshot',undefined,same.id),otherStudent.token);
      assert.equal(independent.statusCode,200,independent.body);assert.equal(independent.json().sequence,0);
      assert.equal((await asset('future',otherStudent.token,same.id)).statusCode,404);
    });
    await t.test('revoked credential and ended session cannot acquire any resource or private preview',async()=>{
      await pool.query('UPDATE guest_credentials SET revoked_at=now() WHERE membership_id=$1',[student.member]);
      const before=reads;
      assert.equal((await asset('image',student.token)).statusCode,401);
      assert.equal((await slide(a.first,student.token)).statusCode,401);
      const r=await req('POST',path('end'),host.token,{commandId:randomUUID(),expectedSequence:2});assert.equal(r.statusCode,200,r.body);
      for(const token of [host.token,projector]){
        assert.equal((await slide(a.first,token)).statusCode,409);
        assert.equal((await asset('image',token)).statusCode,409);
      }
      assert.equal((await req('GET',path('presenter'),host.token)).statusCode,409);
      assert.equal(reads,before);
      assert.deepEqual(await snapshot(host.token),{sessionId:sa.id,state:'ended',sequence:3});
      assert.equal((await req('GET',path('assets',a.item('image').id,same.id),otherStudent.token)).statusCode,200);
    });
    await t.test('a resource read and concurrent end serialize on the session lock',async()=>{
      // Pause a real disk acquisition after authorization while holding the read
      // transaction. A separate end operation must wait for its session row lock.
      let entered!:()=>void,proceed!:()=>void;
      const reading=new Promise<void>(resolve=>{entered=resolve;});
      const gate=new Promise<void>(resolve=>{proceed=resolve;});
      pauseRead={key:a.item('image').key,entered,proceed:gate};
      const download=Promise.resolve(req('GET',path('assets',a.item('image').id,same.id),otherStudent.token));
      let stop:Promise<Awaited<ReturnType<typeof req>>>|undefined;
      try{
        await Promise.race([reading,new Promise<never>((_resolve,reject)=>{
          const timer=setTimeout(()=>reject(new Error('asset read did not enter')),5000);timer.unref();
        })]);
        stop=Promise.resolve(req('POST',path('end',undefined,same.id),host.token,{commandId:randomUUID(),expectedSequence:0}));
        // Observe PostgreSQL itself, not an arbitrary fixed sleep: the end
        // transaction must be waiting on the row lock held by the read.
        const until=Date.now()+5000;
        let waiting=false;
        while(Date.now()<until){
          const result=await pool.query(`
            SELECT EXISTS(
              SELECT 1 FROM pg_stat_activity
              WHERE datname=current_database() AND wait_event_type='Lock'
                AND query LIKE '%FOR UPDATE OF s FOR SHARE OF m,u,r%'
                AND pid<>pg_backend_pid()
            ) AS waiting
          `);
          if(result.rows[0]?.waiting){waiting=true;break;}
          await new Promise(resolve=>setTimeout(resolve,20));
        }
        assert.equal(waiting,true,'end must wait for authorized byte acquisition');
      }finally{pauseRead=undefined;proceed();}
      const first=await download;
      assert.equal(first.statusCode,200,first.body);
      assert.deepEqual(first.rawPayload,a.item('image').bytes);
      assert.ok(stop);
      const end=await stop;assert.equal(end.statusCode,200,end.body);
      assert.equal((await req('GET',path('assets',a.item('image').id,same.id),otherStudent.token)).statusCode,409);
      assert.equal((await req('GET',path('slides',a.first,same.id),otherStudent.token)).statusCode,409);
    });
    // Immutable approved fixture rows remain in disposable TEST_DATABASE_URL.
  }finally{if(app)await app.close();await pool.end();await rm(root,{recursive:true,force:true});}
});
