import {randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
import {AuthService,type Principal} from '../auth/service.js';
import {AuthError,notFound,unauthorized} from '../auth/errors.js';
import {uuidPattern} from '../auth/credentials.js';
import {parseExtracted,type Candidate,type Extracted} from '../pptx/contract.js';
import {DRAFT_LIMITS,parseCreateDeck,parseDraftSave,parseExpectedVersion,type DraftView,type DraftSlide,type EditableSlide} from './contract.js';

type RevisionRow={id:string;deck_id:string;room_id:string;revision:number;draft_version:number;revision_title:string;source_revision_id:string|null;approved_at:Date|null};
type SlideRow={id:string;ordinal:number;title:string;body:string;speaker_notes:string;template:DraftSlide['template']};
type Summary=Omit<DraftView,'slides'>&{slideCount:number};
export type DraftPage={revisions:Summary[];nextCursor:string|null};
const columns='id,deck_id,room_id,revision,draft_version,revision_title,source_revision_id,approved_at';
const invalid=()=>new AuthError(422,'INVALID_INPUT');
const conflict=(code:string)=>new AuthError(409,code);
const PAGE_SIZE=50;
function id(value:unknown):string {
  if(typeof value!=='string'||!uuidPattern.test(value))throw invalid();
  return value.toLowerCase();
}
function revisionDto(row:RevisionRow):Omit<DraftView,'slides'> {
  return {revisionId:row.id,deckId:row.deck_id,roomId:row.room_id,revision:row.revision,
    draftVersion:row.draft_version,title:row.revision_title,sourceRevisionId:row.source_revision_id,
    approvedAt:row.approved_at?.toISOString()??null};
}
function expected(row:RevisionRow,version:number){
  if(row.draft_version!==version)throw conflict('STALE_DRAFT');
}
function mutable(row:RevisionRow,version:number){
  if(row.approved_at)throw conflict('REVISION_APPROVED');
  expected(row,version);
}
function mapSlide(row:SlideRow):DraftSlide {
  return {slideId:row.id,ordinal:row.ordinal,title:row.title,body:row.body,speakerNotes:row.speaker_notes,template:row.template};
}

export class AuthoringService {
  constructor(private readonly pool:Pool,private readonly auth:AuthService){}
  private async transaction<T>(principal:Principal,fn:(db:PoolClient,owner:string)=>Promise<T>):Promise<T>{
    const db=await this.pool.connect();
    try{
      await db.query('BEGIN');
      const owner=await this.auth.requireTeacher(principal,db,true);
      const result=await fn(db,owner);
      // An expired credential cannot commit a mutation after a lock wait.
      if(principal.expiresAt<=Date.now())throw unauthorized();
      await db.query('COMMIT');
      return result;
    }catch(error){await db.query('ROLLBACK');throw error;}
    finally{db.release();}
  }
  private async room(db:PoolClient,owner:string,roomId:string){
    const result=await db.query('SELECT id FROM rooms WHERE id=$1 AND owner_user_id=$2 FOR SHARE',[roomId,owner]);
    if(!result.rows[0])throw notFound();
  }
  private async revision(db:PoolClient,owner:string,revisionId:string,mode:'read'|'write'|'clone'):Promise<RevisionRow>{
    // Discover only owner-scoped managed revisions. Recheck scope under locks.
    // Lock order: entitled user -> room -> deck (allocation) -> revision.
    const located=await db.query<{room_id:string;deck_id:string}>(
      'SELECT v.room_id,v.deck_id FROM deck_revisions v JOIN rooms r ON r.id=v.room_id WHERE v.id=$1 AND r.owner_user_id=$2 AND v.draft_version IS NOT NULL',
      [revisionId,owner]);
    const location=located.rows[0];
    if(!location)throw notFound();
    await this.room(db,owner,location.room_id);
    if(mode==='clone'){
      const deck=await db.query('SELECT id FROM decks WHERE id=$1 AND room_id=$2 FOR UPDATE',[location.deck_id,location.room_id]);
      if(!deck.rows[0])throw notFound();
    }
    const row=await db.query<RevisionRow>(
      'SELECT '+columns+' FROM deck_revisions WHERE id=$1 AND room_id=$2 AND deck_id=$3 AND draft_version IS NOT NULL '+(mode==='read'?'FOR SHARE':'FOR UPDATE'),
      [revisionId,location.room_id,location.deck_id]);
    if(!row.rows[0])throw notFound();
    return row.rows[0];
  }
  private async slides(db:PoolClient,revisionId:string):Promise<DraftSlide[]>{
    const rows=await db.query<SlideRow>('SELECT id,ordinal,title,body,speaker_notes,template FROM slides WHERE revision_id=$1 ORDER BY ordinal',[revisionId]);
    return rows.rows.map(mapSlide);
  }
  private async view(db:PoolClient,row:RevisionRow):Promise<DraftView>{
    return {...revisionDto(row),slides:await this.slides(db,row.id)};
  }
  private async textOnly(db:PoolClient,row:RevisionRow,code='DRAFT_UNSUPPORTED_ASSETS'){
    // The parent revision lock serializes with the existing slide/asset guards.
    // Do not silently drop, copy, rename or expose a content-addressed asset.
    const found=await db.query('SELECT 1 FROM assets a JOIN slides s ON s.id=a.slide_id WHERE s.revision_id=$1 LIMIT 1',[row.id]);
    if(found.rows.length)throw conflict(code);
  }
  private async insertSlides(db:PoolClient,revisionId:string,slides:EditableSlide[]){
    const rows=slides.map((s,i)=>({id:s.slideId??randomUUID(),ordinal:i+1,title:s.title,body:s.body,speaker_notes:s.speakerNotes,template:s.template}));
    await db.query(
      'INSERT INTO slides(id,revision_id,ordinal,title,body,speaker_notes,template) SELECT x.id,$1,x.ordinal,x.title,x.body,x.speaker_notes,x.template FROM jsonb_to_recordset($2::jsonb) AS x(id uuid,ordinal integer,title text,body text,speaker_notes text,template text)',
      [revisionId,JSON.stringify(rows)]);
  }
  private validatedStored(row:RevisionRow,slides:DraftSlide[]):EditableSlide[]{
    if(slides.some((s,i)=>s.ordinal!==i+1))throw conflict('INVALID_TRANSITION');
    try{
      return parseDraftSave({title:row.revision_title,expectedDraftVersion:row.draft_version,
        slides:slides.map(({ordinal:_ordinal,...s})=>s)}).slides;
    }catch{throw conflict('INVALID_TRANSITION');}
  }
  async create(principal:Principal,roomValue:unknown,body:unknown):Promise<DraftView>{
    const roomId=id(roomValue),input=parseCreateDeck(body);
    return this.transaction(principal,async(db,owner)=>{
      await this.room(db,owner,roomId);
      const deckId=randomUUID(),revisionId=randomUUID();
      await db.query('INSERT INTO decks(id,room_id,title) VALUES($1,$2,$3)',[deckId,roomId,input.title]);
      const r=await db.query<RevisionRow>('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title) VALUES($1,$2,$3,1,1,$4) RETURNING '+columns,[revisionId,deckId,roomId,input.title]);
      return {...revisionDto(r.rows[0]!),slides:[]};
    });
  }
  async list(principal:Principal,roomValue:unknown,cursor:unknown=null):Promise<DraftPage>{
    const roomId=id(roomValue),after=cursor===null?null:id(cursor);
    return this.transaction(principal,async(db,owner)=>{
      await this.room(db,owner,roomId);
      // One bounded metadata page. Full private content is fetched explicitly.
      const r=await db.query<RevisionRow&{slide_count:number}>(
        'SELECT v.id,v.deck_id,v.room_id,v.revision,v.draft_version,v.revision_title,v.source_revision_id,v.approved_at,(SELECT count(*)::int FROM slides s WHERE s.revision_id=v.id) slide_count FROM deck_revisions v WHERE v.room_id=$1 AND v.draft_version IS NOT NULL AND ($2::uuid IS NULL OR v.id>$2::uuid) ORDER BY v.id LIMIT $3',
        [roomId,after,PAGE_SIZE+1]);
      const page=r.rows.slice(0,PAGE_SIZE);
      return {revisions:page.map(x=>({...revisionDto(x),slideCount:x.slide_count})),nextCursor:r.rows.length>PAGE_SIZE?page[page.length-1]!.id:null};
    });
  }
  async get(principal:Principal,value:unknown):Promise<DraftView>{
    const revisionId=id(value);
    return this.transaction(principal,async(db,owner)=>this.view(db,await this.revision(db,owner,revisionId,'read')));
  }
  async save(principal:Principal,value:unknown,body:unknown):Promise<DraftView>{
    const revisionId=id(value),input=parseDraftSave(body);
    return this.transaction(principal,async(db,owner)=>{
      const row=await this.revision(db,owner,revisionId,'write');
      mutable(row,input.expectedDraftVersion);
      if(row.draft_version===DRAFT_LIMITS.version)throw conflict('VERSION_EXHAUSTED');
      await this.textOnly(db,row);
      return this.saveLocked(db,row,input);
    });
  }
  private async saveLocked(db:PoolClient,row:RevisionRow,input:ReturnType<typeof parseDraftSave>):Promise<DraftView>{
      const before=await this.slides(db,row.id),known=new Set(before.map(s=>s.slideId));
      if(input.slides.some(s=>s.slideId!==null&&!known.has(s.slideId)))throw notFound();
      // Non-deferrable ordinal uniqueness: replace only the locked, text-only
      // unapproved revision in one transaction, preserving retained slide IDs.
      await db.query('DELETE FROM slides WHERE revision_id=$1',[row.id]);
      await this.insertSlides(db,row.id,input.slides);
      const changed=await db.query<RevisionRow>('UPDATE deck_revisions SET draft_version=draft_version+1,revision_title=$3 WHERE id=$1 AND draft_version=$2 AND approved_at IS NULL RETURNING '+columns,[row.id,input.expectedDraftVersion,input.title]);
      if(!changed.rows[0])throw conflict('STALE_DRAFT');
      return this.view(db,changed.rows[0]);
  }
  // All import operations use the same entitlement -> room -> revision lock
  // order as normal authoring. No transaction spans worker execution.
  private async importable(db:PoolClient,owner:string,revisionId:string,version:number){
    const row=await this.revision(db,owner,revisionId,'write');
    mutable(row,version);
    if(row.draft_version===DRAFT_LIMITS.version)throw conflict('VERSION_EXHAUSTED');
    await this.textOnly(db,row);
    return row;
  }
  private async hasImport(db:PoolClient,owner:string,revisionId:string){
    return (await db.query('SELECT 1 FROM private_pptx_imports WHERE revision_id=$1 AND owner_user_id=$2 AND expires_at>clock_timestamp()',[revisionId,owner])).rowCount===1;
  }
  private async candidate(db:PoolClient,owner:string,revisionId:string):Promise<Candidate|null>{
    const r=await db.query<{id:string;source_version:number;expires_at:Date;payload:unknown}>(
      'SELECT id,source_version,expires_at,payload FROM private_pptx_imports WHERE revision_id=$1 AND owner_user_id=$2 AND expires_at>clock_timestamp()',[revisionId,owner]);
    const item=r.rows[0];if(!item)return null;
    return {importId:item.id,revisionId,sourceDraftVersion:item.source_version,expiresAt:item.expires_at.toISOString(),...parseExtracted(item.payload)};
  }
  async prepareImport(principal:Principal,value:unknown,version:number){
    const revisionId=id(value);return this.transaction(principal,async(db,owner)=>{
      await this.importable(db,owner,revisionId,version);
      if(await this.hasImport(db,owner,revisionId))throw conflict('IMPORT_PENDING');
      const count=await db.query<{n:number}>('SELECT count(*)::int n FROM private_pptx_imports WHERE owner_user_id=$1 AND expires_at>clock_timestamp()',[owner]);
      if(count.rows[0]!.n>=3)throw new AuthError(429,'IMPORT_QUOTA');
    });
  }
  async stageImport(principal:Principal,value:unknown,version:number,extracted:Extracted):Promise<Candidate>{
    const revisionId=id(value),payload=parseExtracted(extracted);
    return this.transaction(principal,async(db,owner)=>{
      await this.importable(db,owner,revisionId,version);
      // Serialize owner quota without locking the identity row exclusively.
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 72007))",['pptx:'+owner]);
      await db.query('DELETE FROM private_pptx_imports WHERE owner_user_id=$1 AND expires_at<=clock_timestamp()',[owner]);
      if(await this.hasImport(db,owner,revisionId))throw conflict('IMPORT_PENDING');
      const count=await db.query<{n:number}>('SELECT count(*)::int n FROM private_pptx_imports WHERE owner_user_id=$1',[owner]);
      if(count.rows[0]!.n>=3)throw new AuthError(429,'IMPORT_QUOTA');
      const result=await db.query<{expires_at:Date}>(
        "INSERT INTO private_pptx_imports(id,revision_id,owner_user_id,source_version,payload,created_at,expires_at) SELECT $1,$2,$3,$4,$5::jsonb,t,t+interval '24 hours' FROM (SELECT clock_timestamp() t) clock RETURNING expires_at",
        [randomUUID(),revisionId,owner,version,JSON.stringify(payload)]);
      if(result.rowCount!==1)throw new AuthError(503,'SERVICE_UNAVAILABLE');
      return (await this.candidate(db,owner,revisionId))!;
    });
  }
  async getImport(principal:Principal,value:unknown):Promise<Candidate|null>{
    const revisionId=id(value);
    return this.transaction(principal,async(db,owner)=>{
      await this.revision(db,owner,revisionId,'read');
      return this.candidate(db,owner,revisionId);
    });
  }
  async cancelImport(principal:Principal,value:unknown,importValue:unknown){
    const revisionId=id(value),importId=id(importValue);
    return this.transaction(principal,async(db,owner)=>{
      await this.revision(db,owner,revisionId,'write');
      const deleted=await db.query('DELETE FROM private_pptx_imports WHERE id=$1 AND revision_id=$2 AND owner_user_id=$3',[importId,revisionId,owner]);
      if(deleted.rowCount!==1)throw notFound();
    });
  }
  async applyImport(principal:Principal,value:unknown,importValue:unknown,version:number,mode:'append'|'replace'):Promise<DraftView>{
    const revisionId=id(value),importId=id(importValue);
    return this.transaction(principal,async(db,owner)=>{
      const row=await this.importable(db,owner,revisionId,version);
      const c=await this.candidate(db,owner,revisionId);
      if(!c||c.importId!==importId)throw notFound();
      if(c.sourceDraftVersion!==version)throw conflict('STALE_DRAFT');
      const existing=mode==='append'?(await this.slides(db,row.id)).map(({ordinal:_ordinal,...s})=>s):[];
      const imported=c.slides.map(({ordinal:_ordinal,warnings:_warnings,...s})=>s);
      const input=parseDraftSave({title:row.revision_title,expectedDraftVersion:version,slides:[...existing,...imported]});
      const d=await this.saveLocked(db,row,input);
      const removed=await db.query('DELETE FROM private_pptx_imports WHERE id=$1 AND revision_id=$2 AND owner_user_id=$3 AND expires_at>clock_timestamp()',[importId,revisionId,owner]);
      if(removed.rowCount!==1)throw notFound(); // rollback entire save on expiry/race
      return d;
    });
  }
  async pruneImports(){
    const r=await this.pool.query('DELETE FROM private_pptx_imports WHERE expires_at<=clock_timestamp()');
    return r.rowCount??0;
  }
  async approve(principal:Principal,value:unknown,body:unknown):Promise<DraftView>{
    const revisionId=id(value),input=parseExpectedVersion(body);
    return this.transaction(principal,async(db,owner)=>{
      const row=await this.revision(db,owner,revisionId,'write');
      mutable(row,input.expectedDraftVersion);
      await this.textOnly(db,row);
      if(await this.hasImport(db,owner,row.id))throw conflict('IMPORT_PENDING');
      this.validatedStored(row,await this.slides(db,row.id));
      const result=await db.query<RevisionRow>('UPDATE deck_revisions SET approved_at=clock_timestamp() WHERE id=$1 AND draft_version=$2 AND approved_at IS NULL RETURNING '+columns,[row.id,input.expectedDraftVersion]);
      if(!result.rows[0])throw conflict('STALE_DRAFT');
      // No session creation, event, release, note or command side effect.
      return this.view(db,result.rows[0]);
    });
  }
  async clone(principal:Principal,value:unknown,body:unknown):Promise<DraftView>{
    const revisionId=id(value),input=parseExpectedVersion(body);
    return this.transaction(principal,async(db,owner)=>{
      const row=await this.revision(db,owner,revisionId,'clone');
      expected(row,input.expectedDraftVersion);
      if(!row.approved_at)throw conflict('INVALID_TRANSITION');
      await this.textOnly(db,row,'CLONE_UNSUPPORTED_ASSETS');
      const slides=this.validatedStored(row,await this.slides(db,row.id));
      const latest=await db.query<{latest:number}>('SELECT max(revision)::int latest FROM deck_revisions WHERE deck_id=$1',[row.deck_id]);
      const next=latest.rows[0]!.latest+1;
      if(next>DRAFT_LIMITS.version)throw conflict('VERSION_EXHAUSTED');
      const result=await db.query<RevisionRow>('INSERT INTO deck_revisions(id,deck_id,room_id,revision,draft_version,revision_title,source_revision_id) VALUES($1,$2,$3,$4,1,$5,$6) RETURNING '+columns,[randomUUID(),row.deck_id,row.room_id,next,row.revision_title,row.id]);
      const created=result.rows[0]!;
      await this.insertSlides(db,created.id,slides.map(s=>({...s,slideId:null})));
      return this.view(db,created);
    });
  }
  async deleteDraft(principal:Principal,value:unknown,body:unknown):Promise<void>{
    const revisionId=id(value),input=parseExpectedVersion(body);
    return this.transaction(principal,async(db,owner)=>{
      const row=await this.revision(db,owner,revisionId,'write');
      mutable(row,input.expectedDraftVersion);
      await this.textOnly(db,row);
      await db.query('DELETE FROM slides WHERE revision_id=$1',[row.id]);
      const deleted=await db.query('DELETE FROM deck_revisions WHERE id=$1 AND draft_version=$2 AND approved_at IS NULL',[row.id,input.expectedDraftVersion]);
      if(deleted.rowCount!==1)throw conflict('STALE_DRAFT');
      // Keep catalog row and all approved history. Never delete rooms/decks.
    });
  }
}
