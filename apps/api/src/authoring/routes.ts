import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Principal} from '../auth/service.js';
import {AuthError,forbidden,unauthorized} from '../auth/errors.js';
import {DRAFT_LIMITS} from './contract.js';
import type {AuthoringService} from './service.js';

type Authenticator=(request:FastifyRequest)=>Promise<Principal>;
const invalid=()=>new AuthError(422,'INVALID_INPUT');
function query(value:unknown,allowCursor=false):string|null{
  if(value===null||typeof value!=='object'||Array.isArray(value))throw invalid();
  const q=value as Record<string,unknown>;
  const keys=Object.keys(q);
  if(!keys.length)return null;
  if(!allowCursor||keys.length!==1||keys[0]!=='cursor'||typeof q.cursor!=='string')throw invalid();
  return q.cursor;
}

// Encapsulated plugin. Existing F001 auth, validation and response contracts
// remain unchanged. Authenticate before parsing the large save body.
export function registerAuthoringRoutes(app:FastifyInstance,service:AuthoringService,authenticate:Authenticator){
  const principals=new WeakMap<FastifyRequest,Principal>();
  const principal=(request:FastifyRequest)=>{
    const p=principals.get(request);if(!p)throw unauthorized();return p;
  };
  app.addHook('onRequest',async(request,reply)=>{
    reply.header('Cache-Control','no-store');
    const p=await authenticate(request);
    if(p.kind!=='user'||!p.teacherEntitled)throw forbidden();
    principals.set(request,p);
    if(['POST','PUT','DELETE'].includes(request.method)){
      const type=request.headers['content-type'];
      if(typeof type!=='string'||!/^application\/json(?:\s*;|$)/i.test(type))throw new AuthError(415,'UNSUPPORTED_MEDIA_TYPE');
    }
  });
  app.setErrorHandler((error,_request,reply)=>{
    const candidate=typeof error==='object'&&error!==null?error:{};
    const status='statusCode' in candidate?candidate.statusCode:undefined;
    let e:AuthError;
    if(error instanceof AuthError)e=error;
    else if(status===413)e=new AuthError(413,'PAYLOAD_TOO_LARGE');
    else if(status===415)e=new AuthError(415,'UNSUPPORTED_MEDIA_TYPE');
    else if(status===400||('validation' in candidate&&Boolean(candidate.validation)))e=invalid();
    else e=new AuthError(503,'SERVICE_UNAVAILABLE');
    if(e.status===401)reply.header('WWW-Authenticate','Bearer');
    return reply.header('Cache-Control','no-store').code(e.status).send({code:e.code,message:e.code});
  });
  app.post<{Params:{roomId:string}}>('/v1/rooms/:roomId/decks',async(request,reply)=>{
    query(request.query);
    return reply.code(201).send(await service.create(principal(request),request.params.roomId,request.body));
  });
  app.get<{Params:{roomId:string}}>('/v1/rooms/:roomId/decks',async request=>
    service.list(principal(request),request.params.roomId,query(request.query,true)));
  app.get<{Params:{revisionId:string}}>('/v1/drafts/:revisionId',async request=>{
    query(request.query);return service.get(principal(request),request.params.revisionId);
  });
  app.put<{Params:{revisionId:string}}>('/v1/drafts/:revisionId',{bodyLimit:DRAFT_LIMITS.requestBytes},async request=>{
    query(request.query);return service.save(principal(request),request.params.revisionId,request.body);
  });
  app.post<{Params:{revisionId:string}}>('/v1/drafts/:revisionId/approve',async request=>{
    query(request.query);return service.approve(principal(request),request.params.revisionId,request.body);
  });
  app.post<{Params:{revisionId:string}}>('/v1/drafts/:revisionId/clone',async(request,reply)=>{
    query(request.query);return reply.code(201).send(await service.clone(principal(request),request.params.revisionId,request.body));
  });
  app.delete<{Params:{revisionId:string}}>('/v1/drafts/:revisionId',async(request,reply)=>{
    query(request.query);await service.deleteDraft(principal(request),request.params.revisionId,request.body);
    return reply.code(204).send();
  });
}
