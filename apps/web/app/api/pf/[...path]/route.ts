// Fixed, same-origin bridge. No cookie auth, arbitrary target or forwarded
// browser headers. Backend still performs every authorization decision.
export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuid='[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const session='v1/sessions/'+uuid;
const getRoutes=new RegExp('^(v1/auth/me|v1/teacher/workspace|'+session+'/(snapshot|presenter|slides/'+uuid+'(?:/note)?|assets/'+uuid+'))$');
const putRoutes=new RegExp('^'+session+'/slides/'+uuid+'/note$');
const postRoutes=new RegExp('^(v1/join|v1/rooms|v1/rooms/'+uuid+'/sessions|'+session+'/(commands|end))$');
const authoringList=new RegExp('^v1/rooms/'+uuid+'/decks$');
const authoringDraft=new RegExp('^v1/drafts/'+uuid+'$');
const authoringAction=new RegExp('^v1/drafts/'+uuid+'/(approve|clone)$');
const importPath=new RegExp('^v1/drafts/'+uuid+'/import-jobs$');
const importApply=new RegExp('^v1/drafts/'+uuid+'/import-jobs/apply$');
const pptxMime='application/vnd.openxmlformats-officedocument.presentationml.presentation';
let uploadActive=false;
const uuidOnly=new RegExp('^'+uuid+'$');
const error=(status:number,code:string)=>Response.json({code,message:code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function origin(){
  const value=process.env.PF_API_ORIGIN;
  if(!value)throw Error('Missing API origin');
  const url=new URL(value);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Invalid API origin');
  return url.origin;
}
async function body(request:Request,limit:number,deadlineMs?:number):Promise<Uint8Array>{
  const reader=request.body?.getReader();if(!reader)return new Uint8Array();
  const chunks:Uint8Array[]=[];let size=0;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const deadline=deadlineMs===undefined?undefined:new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Upload timed out')),deadlineMs);
  });
  try{
    for(;;){const result=await (deadline?Promise.race([reader.read(),deadline]):reader.read());if(result.done)break;
      size+=result.value.byteLength;if(size>limit){await reader.cancel();throw Error('Too large');}
      chunks.push(result.value);}
  }catch(e){void reader.cancel().catch(()=>{});throw e;}
  finally{if(timer)clearTimeout(timer);reader.releaseLock();}
  const result=new Uint8Array(size);let pos=0;
  for(const chunk of chunks){result.set(chunk,pos);pos+=chunk.byteLength;}
  return result;
}
type Context={params:Promise<{path:string[]}>};
async function bridge(request:Request,context:Context){
  const path=(await context.params).path.join('/');
  const get=request.method==='GET',put=request.method==='PUT',del=request.method==='DELETE';
  const imports=process.env.PF_WEB_AUTHORING_ENABLED==='true'&&process.env.PF_WEB_IMPORT_ENABLED==='true'&&(
    (importPath.test(path)&&(get||del||request.method==='POST'))||(importApply.test(path)&&request.method==='POST'));
  const upload=imports&&importPath.test(path)&&request.method==='POST';
  const authoring=imports||process.env.PF_WEB_AUTHORING_ENABLED==='true'&&(
    (get&&(authoringList.test(path)||authoringDraft.test(path)))||
    (put&&authoringDraft.test(path))||(del&&authoringDraft.test(path))||
    (request.method==='POST'&&(authoringList.test(path)||authoringAction.test(path))));
  const query=new URL(request.url).searchParams;
  let suffix='';
  if(query.size){
    if(!authoring||!get||!authoringList.test(path)||query.size!==1||!uuidOnly.test(query.get('cursor')??''))return error(404,'NOT_FOUND');
    suffix='?cursor='+encodeURIComponent(query.get('cursor')!);
  }
  if(!authoring&&(del||!(get?getRoutes:put?putRoutes:postRoutes).test(path)))return error(404,'NOT_FOUND');
  const authorization=request.headers.get('authorization');
  const publicJoin=request.method==='POST'&&path==='v1/join';
  // Join is the only public route; reject caller identity and never trust
  // caller-provided forwarding or IP headers.
  if(publicJoin?authorization!==null:(!authorization||authorization.length>8200||!/^Bearer [A-Za-z0-9_.-]+$/i.test(authorization)))return error(401,'UNAUTHORIZED');
  const headers:Record<string,string>={};
  if(authorization)headers.Authorization=authorization;
  let payload:Uint8Array|undefined;
  if(upload){
    if(request.headers.get('content-type')!==pptxMime||request.headers.has('content-encoding'))return error(415,'UNSUPPORTED_MEDIA_TYPE');
    const version=request.headers.get('x-pf-draft-version')??'';
    if(!/^[1-9][0-9]{0,9}$/.test(version)||Number(version)>2147483647)return error(422,'INVALID_INPUT');
    const length=request.headers.get('content-length');
    if(length!==null&&(!/^\d+$/.test(length)||Number(length)>20*1024*1024))return error(413,'PAYLOAD_TOO_LARGE');
    if(uploadActive)return error(429,'IMPORT_BUSY');
    uploadActive=true;
    try{
      // Authorize against the fixed upstream before buffering a large file.
      const pre=await fetch(origin()+'/'+path,{headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!pre.ok){await pre.body?.cancel();return error(pre.status===401||pre.status===403||pre.status===404?pre.status:503,pre.status===401?'UNAUTHORIZED':pre.status===403?'FORBIDDEN':pre.status===404?'NOT_FOUND':'SERVICE_UNAVAILABLE');}
      await pre.body?.cancel();
      payload=await body(request,20*1024*1024,20000);
      if(!payload.length)return error(422,'INVALID_INPUT');
      const upstream=await fetch(origin()+'/'+path,{method:'POST',headers:{...headers,'Content-Type':pptxMime,'X-PF-Draft-Version':version},body:payload as BodyInit,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(50000)});
      if(!/^application\/json(?:;|$)/i.test(upstream.headers.get('content-type')??'')){await upstream.body?.cancel();return error(503,'SERVICE_UNAVAILABLE');}
      return new Response(upstream.body,{status:upstream.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
    }catch(e){return error(e instanceof Error&&e.message==='Too large'?413:503,e instanceof Error&&e.message==='Too large'?'PAYLOAD_TOO_LARGE':'SERVICE_UNAVAILABLE');}
    finally{uploadActive=false;}
  }
  if(!get){
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return authoring?error(415,'UNSUPPORTED_MEDIA_TYPE'):error(422,'INVALID_INPUT');
    try{payload=await body(request,authoring?(put?12*1024*1024:65536):(put?640*1024:65536));}catch{return authoring?error(413,'PAYLOAD_TOO_LARGE'):error(422,'INVALID_INPUT');}
    headers['Content-Type']='application/json';
  }
  try{
    const upstream=await fetch(origin()+'/'+path+suffix,{method:request.method,headers,body:payload as BodyInit|undefined,
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(imports?30000:authoring?30000:10000)});
    if(authoring&&del&&upstream.status===204){
      await upstream.body?.cancel();
      return new Response(null,{status:204,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
    }
    const type=upstream.headers.get('content-type')??'';
    const isAsset=upstream.ok&&path.includes('/assets/');
    if(isAsset?!/^(image\/(png|jpeg|webp)|text\/plain)(;|$)/i.test(type):!/^application\/json(;|$)/i.test(type)){
      await upstream.body?.cancel();return error(503,'SERVICE_UNAVAILABLE');
    }
    const responseHeaders=new Headers({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    if(authoring&&upstream.status===401)responseHeaders.set('WWW-Authenticate','Bearer');
    if(upstream.status===429&&upstream.headers.get('retry-after')==='60')responseHeaders.set('Retry-After','60');
    if(isAsset){
      responseHeaders.set('Content-Security-Policy',"default-src 'none'; sandbox");
      responseHeaders.set('Cross-Origin-Resource-Policy','same-origin');
      responseHeaders.set('Content-Disposition',upstream.headers.get('content-disposition')??'attachment');
    }
    return new Response(upstream.body,{status:upstream.status,headers:responseHeaders});
  }catch{return error(503,'SERVICE_UNAVAILABLE');}
}
export async function GET(request:Request,context:Context){return bridge(request,context);}
export async function POST(request:Request,context:Context){return bridge(request,context);}

export async function PUT(request:Request,context:Context){return bridge(request,context);}
export async function DELETE(request:Request,context:Context){return bridge(request,context);}
