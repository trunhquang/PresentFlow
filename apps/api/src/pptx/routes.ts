import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Principal} from '../auth/service.js';
import {AuthError,forbidden,unauthorized} from '../auth/errors.js';
import {parseExpectedVersion} from '../authoring/contract.js';
import type {AuthoringService} from '../authoring/service.js';
import {PPTX_BYTES,PPTX_MIME} from './contract.js';
import type {PptxParser} from './adapter.js';

const invalid=()=>new AuthError(422,'INVALID_INPUT');
function bodyFields(value:unknown,keys:string[]){
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
  const r=value as Record<string,unknown>;
  if(Object.keys(r).length!==keys.length||!keys.every(k=>Object.hasOwn(r,k)))throw invalid();
  return r;
}
type Params={revisionId:string};
export function registerImportRoutes(app:FastifyInstance,service:AuthoringService,parser:PptxParser,authenticate:(r:FastifyRequest)=>Promise<Principal>){
  const path='/v1/drafts/:revisionId/import-jobs';
  const principals=new WeakMap<FastifyRequest,Principal>(),versions=new WeakMap<FastifyRequest,number>();
  let active=false;
  const principal=(r:FastifyRequest)=>{const p=principals.get(r);if(!p)throw unauthorized();return p;};
  app.addContentTypeParser(PPTX_MIME,{parseAs:'buffer',bodyLimit:PPTX_BYTES},(_req,body,done)=>done(null,body));
  app.addHook('onRequest',async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    const p=await authenticate(request);
    if(p.kind!=='user'||!p.teacherEntitled)throw forbidden();
    principals.set(request,p);
    bodyFields(request.query,[]);
    if(request.method==='POST'&&request.routeOptions.url===path){
      if(request.headers['content-type']!==PPTX_MIME||request.headers['content-encoding']&&request.headers['content-encoding']!=='identity')throw new AuthError(415,'UNSUPPORTED_MEDIA_TYPE');
      const v=request.headers['x-pf-draft-version'];
      if(typeof v!=='string'||!/^[1-9][0-9]{0,9}$/.test(v))throw invalid();
      const version=parseExpectedVersion({expectedDraftVersion:Number(v)}).expectedDraftVersion;
      const params=request.params as Params;
      await service.prepareImport(p,params.revisionId,version);
      if(active)throw new AuthError(429,'IMPORT_BUSY');
      if(request.raw.destroyed)throw new AuthError(503,'CONNECTION_LOST');
      active=true;versions.set(request,version);
      // Keep the worker slot until its promise settles, even after client disconnect.
      // If body parsing fails/aborts, the route handler will never run.
      let handling=false;
      const deadline=setTimeout(()=>{if(!handling)request.raw.destroy();},20000);deadline.unref();
      started.set(request,()=>{handling=true;clearTimeout(deadline);});
      const release=()=>{clearTimeout(deadline);if(!handling&&versions.has(request)){active=false;versions.delete(request);}};
      reply.raw.once('close',release);
      request.raw.once('aborted',release);
    }else if(['POST','DELETE'].includes(request.method)&&!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']??''))throw new AuthError(415,'UNSUPPORTED_MEDIA_TYPE');
  });
  const started=new WeakMap<FastifyRequest,()=>void>();
  app.setErrorHandler((error,request,reply)=>{
    if(versions.has(request)){started.get(request)?.();active=false;versions.delete(request);}
    const status=typeof error==='object'&&error!==null&&'statusCode' in error?error.statusCode:undefined;
    const e=error instanceof AuthError?error:status===413?new AuthError(413,'PAYLOAD_TOO_LARGE'):status===415?new AuthError(415,'UNSUPPORTED_MEDIA_TYPE'):status===400?invalid():new AuthError(503,'SERVICE_UNAVAILABLE');
    if(e.status===401)reply.header('WWW-Authenticate','Bearer');
    return reply.header('Cache-Control','no-store').code(e.status).send({code:e.code,message:e.code});
  });
  app.post<{Params:Params}>(path,{bodyLimit:PPTX_BYTES},async(request,reply)=>{
    started.get(request)?.();
    try{
      const version=versions.get(request);
      if(version===undefined||!Buffer.isBuffer(request.body)||request.body.length===0)throw invalid();
      // The draft or entitlement can change while the body is being received.
      // Recheck after buffering, without holding a transaction across parsing.
      const owner=principal(request),revisionId=request.params.revisionId;
      await service.prepareImport(owner,revisionId,version);
      if(reply.raw.destroyed)throw new AuthError(503,'CONNECTION_LOST');
      const extracted=await parser.parse(request.body);
      // If the client disconnected during parsing, don't create an abandoned candidate.
      if(reply.raw.destroyed)throw new AuthError(503,'CONNECTION_LOST');
      return reply.code(201).send({candidate:await service.stageImport(owner,revisionId,version,extracted)});
    }finally{versions.delete(request);active=false;}
  });
  app.get<{Params:Params}>(path,async request=>({candidate:await service.getImport(principal(request),request.params.revisionId)}));
  app.delete<{Params:Params}>(path,async(request,reply)=>{
    const b=bodyFields(request.body,['importId']);
    await service.cancelImport(principal(request),request.params.revisionId,b.importId);
    return reply.code(204).send();
  });
  app.post<{Params:Params}>(path+'/apply',async request=>{
    const b=bodyFields(request.body,['importId','expectedDraftVersion','mode']);
    if(b.mode!=='append'&&b.mode!=='replace')throw invalid();
    const v=parseExpectedVersion({expectedDraftVersion:b.expectedDraftVersion}).expectedDraftVersion;
    return service.applyImport(principal(request),request.params.revisionId,b.importId,v,b.mode);
  });
  let timer:ReturnType<typeof setInterval>|undefined;
  app.addHook('onReady',async()=>{
    await service.pruneImports();
    timer=setInterval(()=>{void service.pruneImports().catch(()=>app.log.warn('PPTX import cleanup failed'));},60000);timer.unref();
  });
  app.addHook('onClose',async()=>{if(timer)clearInterval(timer);});
}
