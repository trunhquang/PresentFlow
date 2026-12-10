import type {Slide,Snapshot} from '../api';

type RecordValue=Record<string,unknown>;
export type Released={slideId:string;ordinal:number};
export type LiveSnapshot=Extract<Snapshot,{state:'live'}>&{releasedSlides:Released[]};
export type ParticipantSnapshot=LiveSnapshot|Extract<Snapshot,{state:'ended'}>;
export type JoinResult={sessionId:string;membershipId:string;role:'participant';token:string;expiresAt:string;snapshot:LiveSnapshot};
export type Hint={sessionId:string;sequence:number;kind:'session.changed'|'session.ended'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isObject=(v:unknown):v is RecordValue=>typeof v==='object'&&v!==null&&!Array.isArray(v);
const keys=(v:RecordValue,expected:string[])=>Object.keys(v).length===expected.length&&expected.every(k=>Object.hasOwn(v,k));
const id=(v:unknown):v is string=>typeof v==='string'&&uuid.test(v);
const seq=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const invalid=()=>new Error('INVALID_RESPONSE');

export function parseSlide(value:unknown):Slide{
  if(!isObject(value)||!keys(value,['slideId','title','body','authorizedAssetIds'])||!id(value.slideId)||
    typeof value.title!=='string'||typeof value.body!=='string'||!Array.isArray(value.authorizedAssetIds)||
    !value.authorizedAssetIds.every(id)||new Set(value.authorizedAssetIds).size!==value.authorizedAssetIds.length)throw invalid();
  return {slideId:value.slideId,title:value.title,body:value.body,authorizedAssetIds:value.authorizedAssetIds};
}
export function parseSnapshot(value:unknown,sessionId:string):ParticipantSnapshot{
  if(!isObject(value)||!id(value.sessionId)||value.sessionId!==sessionId||!seq(value.sequence))throw invalid();
  if(value.state==='ended'&&keys(value,['sessionId','state','sequence']))return {sessionId,state:'ended',sequence:value.sequence};
  if(value.state!=='live'||!keys(value,['sessionId','state','sequence','currentSlideId','currentSlide','releasedSlides'])||
    !id(value.currentSlideId)||!Array.isArray(value.releasedSlides))throw invalid();
  const current=parseSlide(value.currentSlide);
  if(current.slideId!==value.currentSlideId)throw invalid();
  const released:Released[]=[];const seen=new Set<string>();let ordinal=0;
  for(const item of value.releasedSlides){
    if(!isObject(item)||!keys(item,['slideId','ordinal'])||!id(item.slideId)||!seq(item.ordinal)||item.ordinal<=ordinal||seen.has(item.slideId))throw invalid();
    seen.add(item.slideId);ordinal=item.ordinal;released.push({slideId:item.slideId,ordinal});
  }
  if(!seen.has(current.slideId))throw invalid();
  return {sessionId,state:'live',sequence:value.sequence,currentSlideId:current.slideId,currentSlide:current,releasedSlides:released};
}
export function parseJoin(value:unknown):JoinResult{
  if(!isObject(value)||!keys(value,['sessionId','membershipId','role','token','expiresAt','snapshot'])||
    !id(value.sessionId)||!id(value.membershipId)||value.role!=='participant'||
    typeof value.token!=='string'||!/^pfg1_[A-Za-z0-9_-]{43}$/.test(value.token)||
    typeof value.expiresAt!=='string'||!Number.isFinite(Date.parse(value.expiresAt))||Date.parse(value.expiresAt)<=Date.now())throw invalid();
  const snapshot=parseSnapshot(value.snapshot,value.sessionId);if(snapshot.state!=='live')throw invalid();
  return {sessionId:value.sessionId,membershipId:value.membershipId,role:'participant',token:value.token,expiresAt:value.expiresAt,snapshot};
}
export function parseHint(value:unknown,sessionId:string,kind:Hint['kind']):Hint|null{
  if(!isObject(value)||!keys(value,['sessionId','sequence','kind'])||value.sessionId!==sessionId||value.kind!==kind||!seq(value.sequence))return null;
  return {sessionId,sequence:value.sequence,kind};
}
// Socket hints only set a watermark. No hint grants access or changes slides.
// Reject lower sequences and any regression of immutable release history.
export function acceptSnapshot(current:LiveSnapshot,incoming:ParticipantSnapshot,watermark:number):ParticipantSnapshot|null{
  if(incoming.sessionId!==current.sessionId||incoming.sequence<Math.max(current.sequence,watermark))return null;
  if(incoming.state==='ended')return incoming.sequence>current.sequence?incoming:null;
  const byId=new Map(incoming.releasedSlides.map(r=>[r.slideId,r.ordinal]));
  if(current.releasedSlides.some(r=>byId.get(r.slideId)!==r.ordinal))return null;
  if(incoming.sequence===current.sequence&&(incoming.currentSlideId!==current.currentSlideId||incoming.releasedSlides.length!==current.releasedSlides.length))return null;
  return incoming;
}
export function viewSelection(snapshot:LiveSnapshot,reviewId:string|null){
  return reviewId&&snapshot.releasedSlides.some(r=>r.slideId===reviewId)?{mode:'review' as const,slideId:reviewId}:{mode:'follow' as const,slideId:snapshot.currentSlideId};
}
