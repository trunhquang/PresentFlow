import {AuthError} from '../auth/errors.js';
import {parseDraftSave,type EditableSlide} from '../authoring/contract.js';
export const PPTX_MIME='application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const PPTX_BYTES=20*1024*1024;
export const PPTX_OUTPUT=12*1024*1024;
export const PPTX_TTL_SECONDS=24*60*60;
export const warnings=["ALTERNATE_CONTENT_NOT_IMPORTED","ANIMATION_TRANSITION_NOT_IMPORTED","CHARTS_NOT_RENDERED","COMMENTS_NOT_IMPORTED","EMBEDDED_FONTS_NOT_IMPORTED","FONTS_NOT_PRESERVED","HIDDEN_SLIDE_REVIEW","LAYOUT_NOT_PRESERVED","MEDIA_NOT_IMPORTED","NON_BODY_NOTES_NOT_IMPORTED","NO_EDITABLE_TEXT","SMARTART_NOT_RENDERED","TABLE_CHART_LAYOUT_NOT_PRESERVED","TEXT_ONLY","TITLE_GENERATED","TITLE_INFERRED"] as const;
export type ImportSlide=EditableSlide&{ordinal:number;warnings:string[]};
export type Extracted={warnings:string[];slides:ImportSlide[]};
export type Candidate=Extracted&{importId:string;revisionId:string;sourceDraftVersion:number;expiresAt:string};
const rejectionCodes=new Set<string>(["ACTIVE_CONTENT","ACTUAL_SIZE_LIMIT","ACTUAL_SIZE_MISMATCH","COMPRESSED_LIMIT","CRC_MISMATCH","DEFLATE_TRAILING_DATA","DUPLICATE_PART","ENCRYPTED_ZIP","ENTRY_COUNT_MISMATCH","ENTRY_LIMIT","ENTRY_SIZE_LIMIT","EXPANDED_LIMIT","EXTERNAL_RELATIONSHIP","HEADER_MISMATCH","INVALID_CONTENT_TYPES","INVALID_DEFLATE","INVALID_NOTES","INVALID_NOTES_RELATIONSHIP","INVALID_PACKAGE","INVALID_PRESENTATION","INVALID_RELATIONSHIP","INVALID_SLIDE","INVALID_SLIDE_RELATIONSHIP","INVALID_TEXT","INVALID_XML","INVALID_ZIP","MEMORY_LIMIT","MISSING_CONTENT_TYPE","MISSING_PART","MISSING_RELATIONSHIP_TARGET","OUTPUT_LIMIT","OVERLAPPING_OR_HIDDEN_ENTRY","PARSER_FAILURE","RATIO_LIMIT","RELATIONSHIP_LIMIT","SLIDE_LIMIT","TEXT_LIMIT","TIME_LIMIT","UNSAFE_ENTRY_TYPE","UNSAFE_PATH","UNSAFE_RELATIONSHIP","UNSAFE_XML","UNSUPPORTED_CONTENT_TYPE","UNSUPPORTED_PACKAGE","UNSUPPORTED_PART_NAME","UNSUPPORTED_ZIP","XML_DEPTH_LIMIT","XML_NODE_LIMIT","XML_TOKEN_LIMIT"]);
const bad=()=>new AuthError(503,'INVALID_PARSER_RESPONSE');
function exact(value:unknown,keys:string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw bad();
  const r=value as Record<string,unknown>;
  if(Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k)))throw bad();
  return r;
}
function bounded(v:unknown,min:number,max:number):number{
  if(typeof v!=='number'||!Number.isInteger(v)||v<min||v>max)throw bad();return v;
}
function warningList(v:unknown):string[]{
  if(!Array.isArray(v)||v.length>warnings.length||v.some(x=>typeof x!=='string'||!(warnings as readonly string[]).includes(x))||new Set(v).size!==v.length)throw bad();
  return v as string[];
}
export function parseExtracted(value:unknown):Extracted{
  const r=exact(value,['warnings','slides']);
  const global=warningList(r.warnings);
  if(!['TEXT_ONLY','LAYOUT_NOT_PRESERVED','FONTS_NOT_PRESERVED'].every(w=>global.includes(w)))throw bad();
  if(!Array.isArray(r.slides)||r.slides.length<1||r.slides.length>60)throw bad();
  const slides=r.slides.map((v,i)=>{
    const s=exact(v,['ordinal','slideId','title','body','speakerNotes','template','warnings']);
    if(s.ordinal!==i+1||s.slideId!==null||s.template!==(i===0?'title':'content'))throw bad();
    const {warnings:_w,ordinal:_o,...slide}=s;
    return {slide,warnings:warningList(s.warnings)};
  });
  let validated:EditableSlide[];
  try{validated=parseDraftSave({title:'Import',expectedDraftVersion:1,slides:slides.map(s=>s.slide)}).slides;}catch{throw bad();}
  return {warnings:global,slides:validated.map((s,i)=>({...s,ordinal:i+1,warnings:slides[i]!.warnings}))};
}
export function parseWorker(value:unknown,inputBytes:number):Extracted{
  if(value&&typeof value==='object'&&'status' in value&&value.status==='REJECTED'){
    const r=exact(value,['status','code']);
    if(typeof r.code!=='string'||!rejectionCodes.has(r.code))throw bad();
    if(['PARSER_FAILURE','MEMORY_LIMIT','TIME_LIMIT','OUTPUT_LIMIT'].includes(r.code))throw new AuthError(503,'PPTX_RESOURCE_LIMIT');
    throw new AuthError(422,'PPTX_'+r.code);
  }
  const r=exact(value,['status','format','requiresReview','warnings','slides','stats']);
  if(r.status!=='OK'||r.format!=='pptx-text-v1'||r.requiresReview!==true)throw bad();
  const parsed=parseExtracted({warnings:r.warnings,slides:r.slides});
  const stats=exact(r.stats,['compressedBytes','expandedBytes','entries','xmlNodes','maxXmlDepth','relationships','slideCount']);
  if(stats.compressedBytes!==inputBytes||stats.slideCount!==parsed.slides.length)throw bad();
  bounded(stats.expandedBytes,0,100*1024*1024);bounded(stats.entries,1,1500);
  bounded(stats.xmlNodes,1,500000);bounded(stats.maxXmlDepth,1,64);bounded(stats.relationships,1,6000);
  return parsed;
}
