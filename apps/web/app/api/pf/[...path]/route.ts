// Fixed, same-origin bridge. No cookie auth, arbitrary target or forwarded
// browser headers. Backend still performs every authorization decision.
export const runtime='nodejs';
export const dynamic='force-dynamic';
const uuid='[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const session='v1/sessions/'+uuid;
const getRoutes=new RegExp('^(v1/auth/me|v1/teacher/workspace|'+session+'/(snapshot|presenter|slides/'+uuid+'(?:/note)?|assets/'+uuid+'))$');
const putRoutes=new RegExp('^'+session+'/slides/'+uuid+'/notenew RegExp('^(v1/join|v1/rooms|v1/rooms/'+uuid+'/sessions|'+session+'/(commands|end))$');
const error=(status:number,code:string)=>Response.json({code,message:code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function origin(){
  const value=process.env.PF_API_ORIGIN;
  if(!value)throw Error('Missing API origin');
  const url=new URL(value);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Invalid API origin');
  return url.origin;
}
async function body(request:Request,limit:number):Promise<Uint8Array>{
  const reader=request.body?.getReader();if(!reader)return new Uint8Array();
  const chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const result=await reader.read();if(result.done)break;
      size+=result.value.byteLength;if(size>limit){await reader.cancel();throw Error('Too large');}
      chunks.push(result.value);}
  }finally{reader.releaseLock();}
  const result=new Uint8Array(size);let pos=0;
  for(const chunk of chunks){result.set(chunk,pos);pos+=chunk.byteLength;}
  return result;
}
type Context={params:Promise<{path:string[]}>};
async function bridge(request:Request,context:Context){
  const path=(await context.params).path.join('/');
  const get=request.method==='GET',put=request.method==='PUT';
  if(new URL(request.url).search||!(get?getRoutes:put?putRoutes:postRoutes).test(path))return error(404,'NOT_FOUND');
  const authorization=request.headers.get('authorization');
  const publicJoin=request.method==='POST'&&path==='v1/join';
  // Join is the only public route; reject caller identity and never trust
  // caller-provided forwarding or IP headers.
  if(publicJoin?authorization!==null:(!authorization||authorization.length>8200||!/^Bearer [A-Za-z0-9_.-]+$/i.test(authorization)))return error(401,'UNAUTHORIZED');
  const headers:Record<string,string>={};
  if(authorization)headers.Authorization=authorization;
  let payload:Uint8Array|undefined;
  if(!get){
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return error(422,'INVALID_INPUT');
    try{payload=await body(request,put?640*1024:65536);}catch{return error(422,'INVALID_INPUT');}
    headers['Content-Type']='application/json';
  }
  try{
    const upstream=await fetch(origin()+'/'+path,{method:request.method,headers,body:payload as BodyInit|undefined,
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
    const type=upstream.headers.get('content-type')??'';
    const isAsset=upstream.ok&&path.includes('/assets/');
    if(isAsset?!/^(image\/(png|jpeg|webp)|text\/plain)(;|$)/i.test(type):!/^application\/json(;|$)/i.test(type)){
      await upstream.body?.cancel();return error(503,'SERVICE_UNAVAILABLE');
    }
    const responseHeaders=new Headers({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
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
);
const postRoutes=new RegExp('^(v1/join|v1/rooms|v1/rooms/'+uuid+'/sessions|'+session+'/(commands|end))$');
const error=(status:number,code:string)=>Response.json({code,message:code},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function origin(){
  const value=process.env.PF_API_ORIGIN;
  if(!value)throw Error('Missing API origin');
  const url=new URL(value);
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:'&&!(url.protocol==='http:'&&loopback))||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Invalid API origin');
  return url.origin;
}
async function body(request:Request):Promise<Uint8Array>{
  const reader=request.body?.getReader();if(!reader)return new Uint8Array();
  const chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){const result=await reader.read();if(result.done)break;
      size+=result.value.byteLength;if(size>65536){await reader.cancel();throw Error('Too large');}
      chunks.push(result.value);}
  }finally{reader.releaseLock();}
  const result=new Uint8Array(size);let pos=0;
  for(const chunk of chunks){result.set(chunk,pos);pos+=chunk.byteLength;}
  return result;
}
type Context={params:Promise<{path:string[]}>};
async function bridge(request:Request,context:Context){
  const path=(await context.params).path.join('/');
  const get=request.method==='GET';
  if(new URL(request.url).search||!(get?getRoutes:postRoutes).test(path))return error(404,'NOT_FOUND');
  const authorization=request.headers.get('authorization');
  const publicJoin=!get&&path==='v1/join';
  // Join is the only public route; reject caller identity and never trust
  // caller-provided forwarding or IP headers.
  if(publicJoin?authorization!==null:(!authorization||authorization.length>8200||!/^Bearer [A-Za-z0-9_.-]+$/i.test(authorization)))return error(401,'UNAUTHORIZED');
  const headers:Record<string,string>={};
  if(authorization)headers.Authorization=authorization;
  let payload:Uint8Array|undefined;
  if(!get){
    if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return error(422,'INVALID_INPUT');
    try{payload=await body(request);}catch{return error(422,'INVALID_INPUT');}
    headers['Content-Type']='application/json';
  }
  try{
    const upstream=await fetch(origin()+'/'+path,{method:request.method,headers,body:payload as BodyInit|undefined,
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000)});
    const type=upstream.headers.get('content-type')??'';
    const isAsset=upstream.ok&&path.includes('/assets/');
    if(isAsset?!/^(image\/(png|jpeg|webp)|text\/plain)(;|$)/i.test(type):!/^application\/json(;|$)/i.test(type)){
      await upstream.body?.cancel();return error(503,'SERVICE_UNAVAILABLE');
    }
    const responseHeaders=new Headers({'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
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
