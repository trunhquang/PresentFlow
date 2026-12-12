// R01/R08 shared authoring boundary. No routes or database writes in F002-02.
import {uuidPattern} from '../auth/credentials.js';
import {AuthError} from '../auth/errors.js';

export const DRAFT_LIMITS={slides:60,title:200,body:8000,notes:8000,version:2147483647,requestBytes:12*1024*1024} as const;
export const SLIDE_TEMPLATES=['title','content','quiz'] as const;
export type SlideTemplate=typeof SLIDE_TEMPLATES[number];
export type EditableSlide={slideId:string|null;title:string;body:string;speakerNotes:string;template:SlideTemplate};
export type DraftSave={expectedDraftVersion:number;title:string;slides:EditableSlide[]};
export type DraftSlide=Omit<EditableSlide,'slideId'>&{slideId:string;ordinal:number};
export type DraftView={
  revisionId:string;deckId:string;roomId:string;revision:number;draftVersion:number;title:string;
  sourceRevisionId:string|null;approvedAt:string|null;slides:DraftSlide[];
};
const invalid=()=>new AuthError(422,'INVALID_INPUT');
function exact(value:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
  const result=value as Record<string,unknown>;
  const names=Object.keys(result);
  if(names.length!==keys.length||!keys.every(k=>Object.prototype.hasOwnProperty.call(result,k)))throw invalid();
  return result;
}
function title(value:unknown):string{
  if(typeof value!=='string'||!value.trim()||Array.from(value).length>DRAFT_LIMITS.title||/[\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(value))throw invalid();
  return value;
}
function content(value:unknown,max:number):string{
  if(typeof value!=='string')throw invalid();
  const normalized=value.replace(/\r\n?/g,'\n');
  if(Array.from(value).length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value))throw invalid();
  return normalized;
}
function version(value:unknown):number{
  if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>DRAFT_LIMITS.version)throw invalid();
  return value;
}
export function parseCreateDeck(value:unknown):{title:string}{
  const input=exact(value,['title']);return {title:title(input.title)};
}
export function parseExpectedVersion(value:unknown):{expectedDraftVersion:number}{
  const input=exact(value,['expectedDraftVersion']);return {expectedDraftVersion:version(input.expectedDraftVersion)};
}
export function parseDraftSave(value:unknown):DraftSave{
  const input=exact(value,['title','expectedDraftVersion','slides']);
  const expectedDraftVersion=version(input.expectedDraftVersion),name=title(input.title);
  if(!Array.isArray(input.slides)||input.slides.length<1||input.slides.length>DRAFT_LIMITS.slides)throw invalid();
  const ids=new Set<string>();
  const slides=input.slides.map((raw:unknown):EditableSlide=>{
    const s=exact(raw,['slideId','title','body','speakerNotes','template']);
    let slideId:string|null=null;
    if(s.slideId!==null){
      if(typeof s.slideId!=='string'||!uuidPattern.test(s.slideId))throw invalid();
      slideId=s.slideId.toLowerCase();if(ids.has(slideId))throw invalid();ids.add(slideId);
    }
    if(!SLIDE_TEMPLATES.some(x=>x===s.template))throw invalid();
    return {slideId,title:title(s.title),body:content(s.body,DRAFT_LIMITS.body),
      speakerNotes:content(s.speakerNotes,DRAFT_LIMITS.notes),template:s.template as SlideTemplate};
  });
  return {expectedDraftVersion,title:name,slides};
}
