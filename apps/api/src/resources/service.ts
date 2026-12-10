import type { Pool,PoolClient } from 'pg';
import { AuthService,type Principal } from '../auth/service.js';
import { AuthError,forbidden,notFound,unauthorized } from '../auth/errors.js';
import { uuidPattern } from '../auth/credentials.js';
import { assetUnavailable,contentKey,isContentKey,MAX_ASSET_BYTES,type PrivateAssetStore } from './store.js';

type SlideRow={id:string;title:string;body:string;ordinal:number;speaker_notes?:string};
type AssetRow={id:string;slide_id:string;object_key:string;media_type:string;kind:string};
type SlideDto={slideId:string;title:string;body:string;authorizedAssetIds:string[]};
export type AssetPayload={assetId:string;bytes:Buffer;mediaType:string;extension:string;attachment:boolean};
function id(value:string){
  if(typeof value!=='string'||!uuidPattern.test(value))throw new AuthError(422,'INVALID_INPUT');
  return value.toLowerCase();
}
function validMedia(bytes:Buffer,kind:string,mime:string):{extension:string;attachment:boolean}{
  const raster=kind==='image'||kind==='thumbnail'||kind==='pdf_page'||kind==='attachment';
  let extension:string|undefined;
  if(raster){
    if(mime==='image/png'&&bytes.length>=24&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.subarray(12,16).toString()==='IHDR')extension='png';
    if(mime==='image/jpeg'&&bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217)extension='jpg';
    if(mime==='image/webp'&&bytes.length>=16&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP'&&bytes.readUInt32LE(4)===bytes.length-8)extension='webp';
  }
  if(kind==='attachment'&&mime==='text/plain'){
    try{
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      if(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(text))extension='txt';
    }catch{throw assetUnavailable();}
  }
  // A PDF page is an individually rasterized page, never original PDF/PPTX.
  // Reject raw PDF, HTML, SVG, archives, arbitrary MIME and active content.
  // These basic signatures are a guard, not full image decoding/sanitization.
  if(!extension)throw assetUnavailable();
  return {extension,attachment:kind==='attachment'};
}

export class SlideAssetService{
  constructor(private readonly pool:Pool,private readonly auth:AuthService,private readonly store:PrivateAssetStore){}
  private async transaction<T>(fn:(db:PoolClient)=>Promise<T>):Promise<T>{
    const db=await this.pool.connect();
    try{await db.query('BEGIN');const result=await fn(db);await db.query('COMMIT');return result;}
    catch(e){await db.query('ROLLBACK');throw e;}
    finally{db.release();}
  }
  private async dto(db:PoolClient,row:SlideRow):Promise<SlideDto>{
    const a=await db.query<{id:string}>('SELECT id FROM assets WHERE slide_id=$1 ORDER BY id',[row.id]);
    return {slideId:row.id,title:row.title,body:row.body,authorizedAssetIds:a.rows.map(x=>x.id)};
  }
  async slide(principal:Principal,sessionId:string,slideId:string){
    const sid=id(sessionId),slide=id(slideId);
    return this.transaction(async db=>{
      await this.auth.requireSlide(principal,sid,slide,'slide',db,'read');
      const {rows}=await db.query<SlideRow>(`
        SELECT sl.id,sl.title,sl.body,sl.ordinal FROM slides sl
        JOIN sessions s ON s.deck_revision_id=sl.revision_id
        WHERE s.id=$1 AND sl.id=$2
      `,[sid,slide]);
      if(!rows[0])throw notFound();
      return this.dto(db,rows[0]);
    });
  }
  async presenter(principal:Principal,sessionId:string){
    const sid=id(sessionId);
    return this.transaction(async db=>{
      const access=await this.auth.requireSession(principal,sid,'host_command',db,'read');
      if(access.role!=='host')throw forbidden();
      const {rows}=await db.query<{sequence:string;deck_revision_id:string}>('SELECT sequence,deck_revision_id FROM sessions WHERE id=$1',[sid]);
      const state=rows[0];if(!state)throw notFound();
      const sequence=Number(state.sequence);
      if(!Number.isSafeInteger(sequence)||sequence<0)throw new Error('invalid sequence');
      const current=(await db.query<SlideRow>('SELECT id,title,body,ordinal,speaker_notes FROM slides WHERE id=$1 AND revision_id=$2',[access.currentSlideId,state.deck_revision_id])).rows[0];
      if(!current)throw notFound();
      const next=(await db.query<SlideRow>('SELECT id,title,body,ordinal FROM slides WHERE revision_id=$1 AND ordinal>$2 ORDER BY ordinal LIMIT 1',[state.deck_revision_id,current.ordinal])).rows[0];
      const outline=await db.query<{id:string;ordinal:number;title:string}>('SELECT id,ordinal,title FROM slides WHERE revision_id=$1 ORDER BY ordinal',[state.deck_revision_id]);
      return {sessionId:sid,sequence,currentSlide:await this.dto(db,current),
        speakerNotes:current.speaker_notes??'',nextSlide:next?await this.dto(db,next):null,
        outline:outline.rows.map(x=>({slideId:x.id,ordinal:x.ordinal,title:x.title}))};
    });
  }
  async asset(principal:Principal,sessionId:string,assetId:string):Promise<AssetPayload>{
    const sid=id(sessionId),aid=id(assetId);
    return this.transaction(async db=>{
      // Hold permission and session read locks through bounded byte acquisition.
      // Authorize membership before metadata lookup, then apply the exact slide
      // policy. No storage access until both checks succeed.
      await this.auth.requireSession(principal,sid,'asset',db,'read');
      const {rows}=await db.query<AssetRow>(`
        SELECT a.id,a.slide_id,a.object_key,a.media_type,a.kind FROM assets a
        JOIN slides sl ON sl.id=a.slide_id JOIN sessions s ON s.deck_revision_id=sl.revision_id
        WHERE s.id=$1 AND a.id=$2
      `,[sid,aid]);
      const row=rows[0];if(!row)throw notFound();
      await this.auth.requireSlide(principal,sid,row.slide_id,'asset',db,'read');
      // The adapter is swappable, but this service independently validates
      // byte length and digest even if a different storage adapter is provided.
      if(!isContentKey(row.object_key))throw assetUnavailable();
      const bytes=await this.store.readVerified(row.object_key);
      if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>MAX_ASSET_BYTES||contentKey(bytes)!==row.object_key)throw assetUnavailable();
      const media=validMedia(bytes,row.kind,row.media_type);
      if(principal.expiresAt<=Date.now())throw unauthorized();
      return {assetId:aid,bytes,mediaType:row.media_type,...media};
    });
  }
}
