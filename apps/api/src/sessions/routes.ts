import type { FastifyInstance, FastifyRequest } from 'fastify';
import { AuthError } from '../auth/errors.js';
import type { Principal } from '../auth/service.js';
import type { RoomSessionService, SlideCommand } from './service.js';

const id={type:'string',pattern:'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'};
const text={type:'string',minLength:1,maxLength:120};
const object=(properties:Record<string,unknown>,required=Object.keys(properties))=>({type:'object',additionalProperties:false,properties,required});
const seq={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
const ended=object({sessionId:id,state:{type:'string',const:'ended'},sequence:seq});
const slide=object({slideId:id,title:{type:'string'},body:{type:'string'},authorizedAssetIds:{type:'array',items:id}});
const liveProps={sessionId:id,state:{type:'string',const:'live'},sequence:seq,currentSlideId:id,currentSlide:slide};
const live=object({...liveProps,releasedSlides:{type:'array',items:object({slideId:id,ordinal:{type:'integer',minimum:1}})}},Object.keys(liveProps));
const snapshot={anyOf:[ended,live]};
const command= {oneOf:[
  object({commandId:id,expectedSequence:seq,action:{type:'string',enum:['next','previous']}}),
  object({commandId:id,expectedSequence:seq,action:{type:'string',const:'jump'},slideId:id})
]};
const receipt=object({commandId:id,sequence:seq,currentSlideId:id});
const roomResponse=object({roomId:id,name:text});
const startResponse=object({sessionId:id,joinCode:{type:'string'},joinExpiresAt:{type:'string'},snapshot});
const joinResponse=object({sessionId:id,membershipId:id,role:{type:'string',const:'participant'},token:{type:'string'},expiresAt:{type:'string'},snapshot});
type Authenticator=(request:FastifyRequest)=>Promise<Principal>;

export function registerSessionRoutes(app:FastifyInstance,service:RoomSessionService,authenticate:Authenticator){
  // Scoped handlers: strict body shape and generic errors; never leak SQL, code,
  // token, provider details, unrelated resource IDs or validation input values.
  app.addHook('onRequest',async(_request,reply)=>{reply.header('Cache-Control','no-store');});
  app.setErrorHandler((error,_request,reply)=>{
    const candidate=typeof error==='object'&&error!==null?error:{};
    const status='statusCode' in candidate?candidate.statusCode:undefined;
    const invalid=('validation' in candidate&&Boolean(candidate.validation))||status===400||status===413||status===415;
    const e=error instanceof AuthError?error:invalid?new AuthError(422,'INVALID_INPUT'):
      new AuthError(503,'SERVICE_UNAVAILABLE');
    if(e.status===401)reply.header('WWW-Authenticate','Bearer');
    if(e.status===429)reply.header('Retry-After','60');
    return reply.header('Cache-Control','no-store').code(e.status).send({code:e.code,message:e.code});
  });

  app.get('/v1/teacher/workspace',{
    schema:{querystring:object({}),response:{200:object({
      rooms:{type:'array',items:object({roomId:id,name:text})},
      revisions:{type:'array',items:object({revisionId:id,roomId:id,title:{type:'string'},revision:{type:'integer',minimum:1}})},
      sessions:{type:'array',items:object({sessionId:id,roomId:id,title:{type:'string'}})},
      limited:{type:'boolean'}
    })}}
  },async request=>service.workspace(await authenticate(request)));

  app.post<{Body:{name:string}}>('/v1/rooms',{
    schema:{body:object({name:text}),response:{201:roomResponse}}
  },async(request,reply)=>{
    const p=await authenticate(request);
    return reply.code(201).send(await service.createRoom(p,request.body.name));
  });

  app.post<{Params:{roomId:string};Body:{deckRevisionId:string}}>('/v1/rooms/:roomId/sessions',{
    schema:{params:object({roomId:id}),body:object({deckRevisionId:id}),response:{201:startResponse}}
  },async(request,reply)=>{
    const p=await authenticate(request);
    return reply.code(201).send(await service.startSession(p,request.params.roomId,request.body.deckRevisionId));
  });

  app.post<{Body:{code:string;displayName:string}}>('/v1/join',{
    onRequest:async request=>{await service.countJoinAttempt(request.ip);},
    schema:{body:object({code:{type:'string',minLength:1,maxLength:64},displayName:text}),response:{201:joinResponse}}
  },async(request,reply)=>{
    // A caller may already have an identity token; validate it if present.
    // Neither presence of a token nor a claimed role grants host access.
    if(request.headers.authorization!==undefined)await authenticate(request);
    return reply.code(201).send(await service.join(request.body.code,request.body.displayName));
  });

  app.get<{Params:{id:string}}>('/v1/sessions/:id/snapshot',{
    schema:{params:object({id}),response:{200:snapshot}}
  },async request=>service.snapshot(await authenticate(request),request.params.id));

  app.post<{Params:{id:string};Body:SlideCommand}>('/v1/sessions/:id/commands',{
    schema:{params:object({id}),body:command,response:{200:receipt}}
  },async request=>service.moveSlide(await authenticate(request),request.params.id,request.body));

  app.post<{Params:{id:string};Body:{commandId:string;expectedSequence:number}}>('/v1/sessions/:id/end',{
    schema:{params:object({id}),body:object({commandId:id,expectedSequence:seq}),response:{200:ended}}
  },async request=>service.endSession(await authenticate(request),request.params.id,request.body));
}
