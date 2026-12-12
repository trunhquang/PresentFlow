// F002-04: typed private authoring client, no browser persistence or authority.
import {api,ApiError,response} from '../api';
export const templates=['title','content','quiz'] as const;
export type Template=typeof templates[number];
export type SlideInput={slideId:string|null;title:string;body:string;speakerNotes:string;template:Template};
export type Slide=Omit<SlideInput,'slideId'>&{slideId:string;ordinal:number};
export type Draft={revisionId:string;deckId:string;roomId:string;revision:number;draftVersion:number;title:string;sourceRevisionId:string|null;approvedAt:string|null;slides:Slide[]};
export type Summary=Omit<Draft,'slides'>&{slideCount:number};
export type Page={revisions:Summary[];nextCursor:string|null};
export type LocalSlide=SlideInput&{key:string};
export type Model={base:Draft;title:string;slides:LocalSlide[];epoch:number;savedEpoch:number};
export const limits={title:200,body:8000,notes:8000,slides:60,paste:40000} as const;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const scalarLength=(s:string)=>Array.from(s).length;
export const normalize=(s:string)=>s.replace(/\r\n?/g,'\n');
const titleValid=(s:string)=>!!s.trim()&&scalarLength(s)<=limits.title&&!/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(s);
const bodyValid=(s:string)=>scalarLength(s)<=limits.body&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(s);
export const validTitle=titleValid;
export function valid(title:string,slides:SlideInput[]){
  return titleValid(title)&&slides.length>=1&&slides.length<=limits.slides&&slides.every(s=>titleValid(s.title)&&bodyValid(s.body)&&bodyValid(s.speakerNotes)&&templates.includes(s.template));
}
const bad=()=>new ApiError(503,'INVALID_RESPONSE');
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw bad();return v as Record<string,unknown>;}
function str(v:unknown):string{if(typeof v!=='string')throw bad();return v;}
function id(v:unknown):string{const s=str(v);if(!uuid.test(s))throw bad();return s;}
function num(v:unknown):number{if(typeof v!=='number'||!Number.isInteger(v)||v<1||v>2147483647)throw bad();return v;}
function metadata(v:Record<string,unknown>,room:string){
  const roomId=id(v.roomId);if(roomId!==room)throw bad();
  const approvedAt=v.approvedAt===null?null:str(v.approvedAt);
  if(approvedAt!==null&&!Number.isFinite(Date.parse(approvedAt)))throw bad();
  return {revisionId:id(v.revisionId),deckId:id(v.deckId),roomId,revision:num(v.revision),draftVersion:num(v.draftVersion),title:str(v.title),sourceRevisionId:v.sourceRevisionId===null?null:id(v.sourceRevisionId),approvedAt};
}
export function readDraft(value:unknown,room:string,expectedId?:string):Draft{
  const v=record(value),meta=metadata(v,room);
  if(expectedId&&meta.revisionId!==expectedId)throw bad();
  if(!Array.isArray(v.slides)||v.slides.length>limits.slides)throw bad();
  const ids=new Set<string>();
  const slides=v.slides.map((raw,i):Slide=>{
    const s=record(raw),slideId=id(s.slideId),template=str(s.template) as Template;
    if(ids.has(slideId)||s.ordinal!==i+1||!templates.includes(template))throw bad();ids.add(slideId);
    return {slideId,ordinal:i+1,title:str(s.title),body:str(s.body),speakerNotes:str(s.speakerNotes),template};
  });
  if(!titleValid(meta.title)||(slides.length&&!valid(meta.title,slides))||(meta.approvedAt&&!slides.length))throw bad();
  return {...meta,slides};
}
export function readPage(value:unknown,room:string):Page{
  const v=record(value);if(!Array.isArray(v.revisions)||v.revisions.length>50)throw bad();
  const ids=new Set<string>();
  const revisions=v.revisions.map(raw=>{
    const r=record(raw),meta=metadata(r,room),count=r.slideCount;
    if(!titleValid(meta.title)||ids.has(meta.revisionId)||typeof count!=='number'||!Number.isInteger(count)||count<0||count>60)throw bad();ids.add(meta.revisionId);
    return {...meta,slideCount:count};
  });
  const nextCursor=v.nextCursor===null?null:id(v.nextCursor);
  if(nextCursor!==null&&(revisions.length!==50||nextCursor!==revisions[revisions.length-1]?.revisionId))throw bad();
  return {revisions,nextCursor};
}
const path=(id:string)=>'/drafts/'+id;
const deckPath=(room:string)=>'/rooms/'+room+'/decks';
export const listDrafts=async(token:string,room:string,cursor:string|null=null)=>readPage(await api<unknown>(token,deckPath(room)+(cursor?'?cursor='+encodeURIComponent(cursor):'')),room);
export async function createDraft(token:string,room:string,title:string){
  const d=readDraft(await api<unknown>(token,deckPath(room),{title}),room);
  if(d.draftVersion!==1||d.revision!==1||d.approvedAt||d.sourceRevisionId||d.slides.length||d.title!==title)throw bad();
  return d;
}
export const getDraft=async(token:string,room:string,revisionId:string)=>readDraft(await api<unknown>(token,path(revisionId)),room,revisionId);
export const putDraft=async(token:string,m:Model)=>readDraft(await api<unknown>(token,path(m.base.revisionId),payload(m),undefined,'PUT'),m.base.roomId,m.base.revisionId);
export async function approveDraft(token:string,m:Model){
  const d=readDraft(await api<unknown>(token,path(m.base.revisionId)+'/approve',{expectedDraftVersion:m.base.draftVersion}),m.base.roomId,m.base.revisionId);
  if(!d.approvedAt||d.draftVersion!==m.base.draftVersion||d.deckId!==m.base.deckId||d.title!==m.base.title||JSON.stringify(d.slides)!==JSON.stringify(m.base.slides))throw bad();
  return d;
}
export async function cloneDraft(token:string,m:Model){
  const d=readDraft(await api<unknown>(token,path(m.base.revisionId)+'/clone',{expectedDraftVersion:m.base.draftVersion}),m.base.roomId);
  if(d.revisionId===m.base.revisionId||d.deckId!==m.base.deckId||d.revision<=m.base.revision||d.sourceRevisionId!==m.base.revisionId||d.approvedAt||d.draftVersion!==1)throw bad();
  return d;
}
export async function deleteDraft(token:string,m:Model){await response(token,path(m.base.revisionId),{expectedDraftVersion:m.base.draftVersion},undefined,'DELETE');}
export function fresh(draft:Draft):Model{return {base:draft,title:draft.title,slides:draft.slides.map(s=>({slideId:s.slideId,title:s.title,body:s.body,speakerNotes:s.speakerNotes,template:s.template,key:s.slideId})),epoch:0,savedEpoch:0};}
export const dirty=(m:Model)=>m.epoch!==m.savedEpoch;
export function payload(m:Model){return {expectedDraftVersion:m.base.draftVersion,title:m.title,slides:m.slides.map(({key:_key,...s})=>({...s,body:normalize(s.body),speakerNotes:normalize(s.speakerNotes)}))};}
export function newSlide(title='Slide mới',body='',template:Template='content'):LocalSlide{return {key:crypto.randomUUID(),slideId:null,title,body,speakerNotes:'',template};}
export function pasteSlides(text:string):LocalSlide[]{
  if(scalarLength(text)>limits.paste)throw Error('Nội dung dán vượt 40.000 ký tự Unicode.');
  const groups=normalize(text).split(/\n[ \t]*---[ \t]*\n/).filter(s=>s.trim());
  const result=groups.map((g,i)=>{const lines=g.trim().split('\n');return newSlide(lines.shift()??'',lines.join('\n'),i===0?'title':'content');});
  if(!valid('Paste',result))throw Error('Cần 1–60 slide, tiêu đề 1–200 và nội dung tối đa 8.000 ký tự mỗi slide.');
  return result;
}
export function move(slides:LocalSlide[],index:number,delta:number):LocalSlide[]{const to=index+delta;if(index<0||index>=slides.length||to<0||to>=slides.length)return slides;const next=[...slides];const [s]=next.splice(index,1);next.splice(to,0,s!);return next;}
// Attach returned IDs to the sent client keys, not current UI ordering.
export function acknowledge(sent:Model,current:Model,remote:Draft):Model{
  if(remote.revisionId!==sent.base.revisionId||remote.deckId!==sent.base.deckId||remote.roomId!==sent.base.roomId||remote.revision!==sent.base.revision||remote.approvedAt!==null||remote.draftVersion!==sent.base.draftVersion+1||remote.title!==sent.title||remote.slides.length!==sent.slides.length)throw bad();
  const ids=new Map<string,string>();
  const inputs=payload(sent).slides;
  remote.slides.forEach((r,i)=>{
    const s=inputs[i]!;
    if((s.slideId!==null&&r.slideId!==s.slideId)||r.title!==s.title||r.body!==s.body||r.speakerNotes!==s.speakerNotes||r.template!==s.template)throw bad();
    ids.set(sent.slides[i]!.key,r.slideId);
  });
  return {...current,base:remote,savedEpoch:sent.epoch,slides:current.slides.map(s=>({...s,slideId:ids.get(s.key)??s.slideId}))};
}
export function rebase(local:Model,remote:Draft):Model{
  if(remote.revisionId!==local.base.revisionId||remote.deckId!==local.base.deckId||remote.roomId!==local.base.roomId||remote.draftVersion<local.base.draftVersion||remote.approvedAt)throw bad();
  const ids=new Set(remote.slides.map(s=>s.slideId));
  return {...local,base:remote,epoch:local.epoch+1,slides:local.slides.map(s=>({...s,slideId:s.slideId&&ids.has(s.slideId)?s.slideId:null}))};
}
