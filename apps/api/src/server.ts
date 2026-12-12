import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { Server as SocketServer, type Socket } from 'socket.io';
import type { Pool } from 'pg';
import { AuthService, type Principal, type SessionAccess } from './auth/service.js';
import { AuthError, unauthorized } from './auth/errors.js';
import { bearer } from './auth/credentials.js';
import { RoomSessionService } from './sessions/service.js';
import { registerSessionRoutes } from './sessions/routes.js';
import { SlideAssetService } from './resources/service.js';
import { registerResourceRoutes } from './resources/routes.js';
import type { PrivateAssetStore } from './resources/store.js';
import { RealtimeDispatcher } from './realtime/dispatcher.js';
import { PrivateNotesService } from './notes/service.js';
import { registerNoteRoutes } from './notes/routes.js';
import { AuthoringService } from './authoring/service.js';
import { registerAuthoringRoutes } from './authoring/routes.js';
import type {PptxParser} from './pptx/adapter.js';
import {registerImportRoutes} from './pptx/routes.js';

export interface ServerOptions {
  pool?: Pool;
  auth?: AuthService;
  logger?: boolean;
  enableRoomSessions?: boolean;
  joinKey?: Buffer;
  enableSlideAssets?: boolean;
  assetStore?: PrivateAssetStore;
  enableRealtime?: boolean;
  enablePrivateNotes?: boolean;
  enableAuthoring?: boolean;
  pptxParser?: PptxParser;
  // Test control only: 0 disables timer, permitting manual deterministic drain.
  realtimePollMs?: number;
  // Test override only. Production uses periodic revalidation, plus exact expiry.
  socketRecheckMs?: number;
}

export async function authenticateRequest(auth: AuthService | undefined, request: FastifyRequest): Promise<Principal> {
  if (!auth) throw new AuthError(503,'AUTH_UNAVAILABLE');
  const distinct = request.raw.headersDistinct?.authorization;
  if (distinct && distinct.length !== 1) throw unauthorized();
  return auth.authenticate(bearer(request.headers.authorization));
}
function sendAuthError(reply: FastifyReply, error: unknown) {
  const e = error instanceof AuthError ? error : new AuthError(503,'AUTH_UNAVAILABLE');
  if (e.status===401) reply.header('WWW-Authenticate','Bearer');
  return reply.header('Cache-Control','no-store').code(e.status).send({code:e.code,message:e.code});
}

export function buildServer(options: ServerOptions = {}) {
  // Do not log headers, query strings or body (credentials, join codes and notes).
  if (options.enableRoomSessions && (!options.pool || !options.auth || !options.joinKey || options.joinKey.length<32)) {
    throw new Error('Room/session API requires database, verified auth and join HMAC key');
  }
  if(options.enableSlideAssets && (!options.enableRoomSessions || !options.pool || !options.auth || !options.assetStore)){
    throw new Error('Slide/asset API requires room/session API, verified auth and private asset storage');
  }
  if(options.enableRealtime&&(!options.enableRoomSessions||!options.pool||!options.auth)){
    throw new Error('Realtime requires room/session API, database and verified auth');
  }
  if(options.enablePrivateNotes&&(!options.enableRoomSessions||!options.pool||!options.auth)){
    throw new Error('Private notes require room/session API, database and verified auth');
  }
  if(options.enableAuthoring&&(!options.enableRoomSessions||!options.pool||!options.auth)){
    throw new Error('Authoring requires room/session API, database and verified auth');
  }
  if(options.pptxParser&&!options.enableAuthoring)throw Error('PPTX import requires authoring');
  const app = Fastify({
    logger: options.logger ? {
      serializers: { req: request => ({method:request.method,id:request.id}) },
      redact: ['req.headers.authorization','req.headers.cookie','res.headers.set-cookie']
    } : false,
    trustProxy: false,
    ajv: { customOptions: { removeAdditional:false, coerceTypes:false, useDefaults:false } },
    bodyLimit: 64 * 1024
  });
  const io = new SocketServer(app.server,{
    serveClient:false,transports:['websocket'],maxHttpBufferSize:64*1024,
  });
  const auth=options.auth;
  const realtime=options.enableRealtime&&options.pool&&auth?new RealtimeDispatcher(options.pool,auth,options.realtimePollMs??200,()=>app.log.warn('Realtime outbox dispatch unavailable')):undefined;
  if(realtime)app.addHook('onReady',async()=>{await realtime.start();});
  const pending = new WeakMap<Socket,{token:string;sessionId:string;expiresAt:number;principal:Principal;scope:SessionAccess}>();
  io.use(async (socket,next)=>{
    try {
      const {token,sessionId}=socket.handshake.auth;
      if (!auth || typeof token!=='string' || typeof sessionId!=='string'||(realtime&&!realtime.accepting)) throw unauthorized();
      const principal=await auth.authenticate(token);
      const scope=await auth.requireSession(principal,sessionId.toLowerCase(),'socket');
      pending.set(socket,{token,sessionId:scope.sessionId,expiresAt:principal.expiresAt,principal,scope});
      socket.data.scope={sessionId:scope.sessionId,membershipId:scope.membershipId,role:scope.role};
      // Role and room fields in handshake payload are untrusted, never used.
      delete socket.handshake.auth.token;
      next();
    } catch { next(new Error('UNAUTHORIZED')); }
  });
  io.on('connection',socket=>{
    const session=pending.get(socket);
    pending.delete(socket);
    if (!auth || !session || session.expiresAt<=Date.now()) {socket.disconnect(true);return;}
    if(realtime&&!realtime.subscribe(socket,session.principal,session.scope)){socket.disconnect(true);return;}
    // No client application events are accepted. Only server-owned subscriptions
    // and HTTP commands are part of this protocol.
    socket.onAny(()=>socket.disconnect(true));
    const expiry=setTimeout(()=>socket.disconnect(true),Math.min(2147483647,session.expiresAt-Date.now()));
    expiry.unref();
    let checking=false;
    const check=setInterval(async ()=>{
      if (checking || !socket.connected) return;
      checking=true;
      try {
        const principal=await auth.authenticate(session.token);
        const scope=await auth.requireSession(principal,session.sessionId,'socket');
        if (scope.membershipId!==socket.data.scope.membershipId || scope.role!==socket.data.scope.role) socket.disconnect(true);
      } catch { socket.disconnect(true); }
      finally { checking=false; }
    },options.socketRecheckMs??15000);
    check.unref();
    socket.once('disconnect',()=>{clearInterval(check);clearTimeout(expiry);});
    socket.emit('foundation.connected',{version:'v1'});
    if(realtime)socket.emit('session.ready',{sessionId:session.sessionId});
  });
  app.addHook('preClose', async ()=>{if(realtime)await realtime.stop();io.disconnectSockets(true);io.engine.close();});
  app.get('/healthz',{
    schema:{response:{200:{type:'object',additionalProperties:false,required:['status','service'],
      properties:{status:{type:'string',const:'ok'},service:{type:'string',const:'presentflow-api'}}}}}
  },async ()=>({status:'ok',service:'presentflow-api'}));
  app.get('/readyz',async (_request,reply)=>{
    try {if(!options.pool||(realtime&&!realtime.healthy)) throw new Error('service not ready');await options.pool.query('SELECT 1');return {status:'ready'};}
    catch{return reply.code(503).send({status:'not_ready'});}
  });
  // Always return an explicit auth identity allowlist.
  app.get('/v1/auth/me',async (request,reply)=>{
    try {
      const p=await authenticateRequest(auth,request);
      reply.header('Cache-Control','no-store');
      if(p.kind==='user')return {kind:'user',userId:p.userId,teacherEntitled:p.teacherEntitled,expiresAt:new Date(p.expiresAt).toISOString()};
      return {kind:'guest',membershipId:p.membershipId,sessionId:p.sessionId,role:p.role,expiresAt:new Date(p.expiresAt).toISOString()};
    }catch(error){return sendAuthError(reply,error);}
  });
  if(options.enableRoomSessions && options.pool && auth && options.joinKey){
    const sessions=new RoomSessionService(options.pool,auth,options.joinKey);
    void app.register(async scope=>{
      const authenticate=(request:FastifyRequest)=>authenticateRequest(auth,request);
      registerSessionRoutes(scope,sessions,authenticate);
      if(options.enableAuthoring&&options.pool){
        const authoringService=new AuthoringService(options.pool,auth);
        void scope.register(async authoring=>registerAuthoringRoutes(authoring,authoringService,authenticate));
        const parser=options.pptxParser;
        if(parser)void scope.register(async imports=>registerImportRoutes(imports,authoringService,parser,authenticate));
      }
      if(options.enablePrivateNotes&&options.pool){
        registerNoteRoutes(scope,new PrivateNotesService(options.pool,auth),authenticate);
      }
      if(options.enableSlideAssets && options.pool && options.assetStore){
        registerResourceRoutes(scope,new SlideAssetService(options.pool,auth,options.assetStore),authenticate);
      }
    });
  }
  return {app,io,realtime};
}
