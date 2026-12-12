import {api,ApiError,response} from '../api';
import {readDraft,valid,type Draft,type SlideInput} from './model';
export const pptxEnabled=process.env.NEXT_PUBLIC_PF_PPTX_IMPORT_ENABLED==='true';
export const pptxMime='application/vnd.openxmlformats-officedocument.presentationml.presentation';
const max=20*1024*1024;
export const warningLabels:Record<string,string>={
  TEXT_ONLY:'Chỉ trích xuất văn bản.',LAYOUT_NOT_PRESERVED:'Không giữ nguyên bố cục.',
  FONTS_NOT_PRESERVED:'Không giữ nguyên font và theme.',MEDIA_NOT_IMPORTED:'Không nhập hình ảnh hoặc video.',
  CHARTS_NOT_RENDERED:'Không tái tạo biểu đồ.',SMARTART_NOT_RENDERED:'Không tái tạo SmartArt.',
  ANIMATION_TRANSITION_NOT_IMPORTED:'Không giữ animation/transition.',
  TITLE_INFERRED:'Tiêu đề được suy luận.',TITLE_GENERATED:'Đã tạo tiêu đề dự phòng.',
  NO_EDITABLE_TEXT:'Không có văn bản chỉnh sửa được.',HIDDEN_SLIDE_REVIEW:'Slide ẩn cần kiểm tra.',
  ALTERNATE_CONTENT_NOT_IMPORTED:'Không nhập nội dung thay thế.',COMMENTS_NOT_IMPORTED:'Không nhập bình luận.',
  EMBEDDED_FONTS_NOT_IMPORTED:'Không nhập font nhúng.',NON_BODY_NOTES_NOT_IMPORTED:'Không nhập ghi chú ngoài phần body.',
  TABLE_CHART_LAYOUT_NOT_PRESERVED:'Không giữ định dạng bảng/biểu đồ.'
};
export type ImportSlide=SlideInput&{ordinal:number;warnings:string[]};
export type Candidate={importId:string;revisionId:string;sourceDraftVersion:number;expiresAt:string;warnings:string[];slides:ImportSlide[]};
const bad=()=>new ApiError(503,'INVALID_RESPONSE');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function exact(value:unknown,keys:string[]){
  if(!value||typeof value!=='object'||Array.isArray(value))throw bad();
  const r=value as Record<string,unknown>;
  if(Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k)))throw bad();
  return r;
}
function warnings(v:unknown):string[]{
  if(!Array.isArray(v)||v.length>Object.keys(warningLabels).length||v.some(x=>typeof x!=='string'||!Object.hasOwn(warningLabels,x))||new Set(v).size!==v.length)throw bad();
  return v as string[];
}
export function readCandidate(raw:unknown,revisionId:string):Candidate|null{
  const r=exact(raw,['candidate']);
  if(r.candidate===null)return null;
  const c=exact(r.candidate,['importId','revisionId','sourceDraftVersion','expiresAt','warnings','slides']);
  if(typeof c.importId!=='string'||!uuid.test(c.importId)||c.revisionId!==revisionId||typeof c.sourceDraftVersion!=='number'||!Number.isInteger(c.sourceDraftVersion)||c.sourceDraftVersion<1||c.sourceDraftVersion>2147483647||
    typeof c.expiresAt!=='string'||!Number.isFinite(Date.parse(c.expiresAt))||!Array.isArray(c.slides)||c.slides.length<1||c.slides.length>60)throw bad();
  const slides=c.slides.map((value,i)=>{
    const s=exact(value,['slideId','ordinal','title','body','speakerNotes','template','warnings']);
    if(s.slideId!==null||s.ordinal!==i+1||typeof s.title!=='string'||typeof s.body!=='string'||typeof s.speakerNotes!=='string'||!['title','content'].includes(String(s.template)))throw bad();
    return {slideId:null,ordinal:i+1,title:s.title,body:s.body,speakerNotes:s.speakerNotes,template:s.template as 'title'|'content',warnings:warnings(s.warnings)};
  });
  if(!valid('Import',slides))throw bad();
  const global=warnings(c.warnings);if(!['TEXT_ONLY','LAYOUT_NOT_PRESERVED','FONTS_NOT_PRESERVED'].every(x=>global.includes(x)))throw bad();
  return {importId:c.importId,revisionId,sourceDraftVersion:c.sourceDraftVersion,expiresAt:c.expiresAt,warnings:global,slides};
}
const path=(d:Draft)=>'/drafts/'+d.revisionId+'/import-jobs';
export async function getImport(token:string,d:Draft){return readCandidate(await api<unknown>(token,path(d)),d.revisionId);}
export async function uploadImport(token:string,d:Draft,file:File){
  if(!/\.pptx$/i.test(file.name)||file.size<1)throw new ApiError(422,'INVALID_INPUT');
  if(file.size>max)throw new ApiError(413,'PAYLOAD_TOO_LARGE');
  let result:Response;
  try{result=await fetch('/api/pf/v1'+path(d),{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':pptxMime,'X-PF-Draft-Version':String(d.draftVersion)},
    body:file,cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(65000)});}
  catch{throw new ApiError(503,'CONNECTION_LOST');}
  const value=await result.json().catch(()=>null);
  if(result.status!==201)throw new ApiError(result.status,typeof value?.code==='string'?value.code:'SERVICE_UNAVAILABLE');
  const c=readCandidate(value,d.revisionId);
  if(!c||c.sourceDraftVersion!==d.draftVersion)throw bad();
  return c;
}
export async function cancelImport(token:string,d:Draft,c:Candidate){
  const r=await response(token,path(d),{importId:c.importId},undefined,'DELETE');
  if(r.status!==204)throw bad();
}
export async function applyImport(token:string,d:Draft,c:Candidate,mode:'append'|'replace'){
  const r=readDraft(await api<unknown>(token,path(d)+'/apply',{importId:c.importId,expectedDraftVersion:d.draftVersion,mode}),d.roomId,d.revisionId);
  const expected=[...(mode==='append'?d.slides:[]),...c.slides];
  if(r.deckId!==d.deckId||r.revision!==d.revision||r.sourceRevisionId!==d.sourceRevisionId||r.title!==d.title||r.approvedAt||r.draftVersion!==d.draftVersion+1||r.slides.length!==expected.length)throw bad();
  const old=new Set(d.slides.map(s=>s.slideId));
  for(let i=0;i<expected.length;i++){
    const a=r.slides[i]!,s=expected[i]!;
    if(a.title!==s.title||a.body!==s.body||a.speakerNotes!==s.speakerNotes||a.template!==s.template||(s.slideId!==null?a.slideId!==s.slideId:old.has(a.slideId)))throw bad();
  }
  return r;
}
export function importMessage(e:unknown){
  const code=e instanceof ApiError?e.code:'SERVICE_UNAVAILABLE';
  const labels:Record<string,string>={STALE_DRAFT:'Bản nháp đã thay đổi. Hủy candidate cũ và nhập lại trên phiên bản mới.',
    IMPORT_PENDING:'Đã có bản import đang chờ review. Kiểm tra máy chủ.',IMPORT_QUOTA:'Đã có 3 bản import chờ review.',
    IMPORT_BUSY:'Worker đang xử lý. Kiểm tra lại trước khi tải lên.',PAYLOAD_TOO_LARGE:'Tệp vượt giới hạn 20 MiB.',
    PPTX_RESOURCE_LIMIT:'Worker vượt giới hạn tài nguyên.',PPTX_WORKER_UNAVAILABLE:'Worker chưa khả dụng.',
    INVALID_INPUT:'Chọn tệp .pptx hợp lệ và kiểm tra giới hạn 60 slide.',REVISION_APPROVED:'Revision đã được duyệt.',
    FORBIDDEN:'Không có quyền import.',UNAUTHORIZED:'Phiên xác thực hết hạn.',NOT_FOUND:'Không tìm thấy candidate hoặc quyền truy cập.'};
  return labels[code]??(code.startsWith('PPTX_')?'Tệp bị từ chối theo chính sách PPTX: '+code:'Không xác định được kết quả. Kiểm tra máy chủ trước khi thử lại.');
}
