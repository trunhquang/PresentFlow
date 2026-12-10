export type Note={body:string;version:number};
export type Pending={body:string;expectedVersion:number};
export type Entry={ack:Note|null;draft:string;pending:Pending|null;conflict:Note|null;needsRead:boolean;error:string;due:number;busy:boolean;blocked:boolean};
export const MAX_NOTE_LENGTH=50000,MAX_NOTE_VERSION=2147483647;
export const fresh=():Entry=>({ack:null,draft:'',pending:null,conflict:null,needsRead:true,error:'',due:0,busy:false,blocked:false});
export const validBody=(value:string)=>Array.from(value).length<=MAX_NOTE_LENGTH&&!/[\u0000\uD800-\uDFFF]/u.test(value);
export function parseNote(v:unknown):Note{
  if(typeof v!=='object'||v===null||Array.isArray(v)||Object.keys(v).length!==2||!('body'in v)||!('version'in v)||
    typeof v.body!=='string'||!validBody(v.body)||typeof v.version!=='number'||!Number.isInteger(v.version)||v.version<0||v.version>MAX_NOTE_VERSION||
    (v.version===0&&v.body!==''))throw Error('INVALID_RESPONSE');
  return {body:v.body,version:v.version};
}
export const dirty=(e:Entry)=>!!e.pending||!!e.conflict||!!e.ack&&e.draft!==e.ack.body;
export function edit(e:Entry,body:string,now:number):Entry{
  if(!e.ack||!validBody(body))return e;
  return {...e,draft:body,due:now+800,error:e.blocked?e.error:''};
}
export function readResult(e:Entry,remote:Note,now:number):Entry{
  if(e.conflict&&remote.version<e.conflict.version)throw Error('REGRESSING_VERSION');
  if(e.ack&&remote.version<e.ack.version)throw Error('REGRESSING_VERSION');
  if(e.ack&&remote.version===e.ack.version&&remote.body!==e.ack.body)throw Error('CHANGED_VERSION');
  const base={...e,busy:false,needsRead:false,error:'',due:now};
  if(!e.ack)return {...base,ack:remote,draft:remote.body};
  if(e.pending){
    if(remote.version===e.pending.expectedVersion+1&&remote.body===e.pending.body)
      return {...base,ack:remote,pending:null,conflict:null};
    if(remote.version===e.pending.expectedVersion&&remote.body===e.ack.body)return base;
    return {...base,pending:null,conflict:remote};
  }
  if(e.conflict)return {...base,conflict:remote};
  if(e.draft===e.ack.body)return {...base,ack:remote,draft:remote.body};
  if(remote.version===e.ack.version)return base;
  return {...base,conflict:remote};
}
export function beginSave(e:Entry):Entry{
  if(!e.ack||e.conflict||e.blocked||e.needsRead||(!e.pending&&e.draft===e.ack.body))return e;
  if(e.ack.version===MAX_NOTE_VERSION)return {...e,blocked:true,error:'Ghi chú đã đạt giới hạn phiên bản.'};
  return {...e,pending:e.pending??{body:e.draft,expectedVersion:e.ack.version},busy:true,error:''};
}
export function saved(e:Entry,remote:Note,now:number):Entry{
  if(!e.pending||remote.version!==e.pending.expectedVersion+1||remote.body!==e.pending.body)throw Error('INVALID_SAVE_RECEIPT');
  return {...e,ack:remote,pending:null,conflict:null,busy:false,error:'',due:now+800};
}
export function resolve(e:Entry,choice:'server'|'draft',now:number):Entry{
  if(!e.conflict||e.busy)return e;
  return {...e,ack:e.conflict,draft:choice==='server'?e.conflict.body:e.draft,pending:null,conflict:null,error:'',due:now,needsRead:false,blocked:false};
}
