import type { FastifyInstance,FastifyRequest } from 'fastify';
import type { Principal } from '../auth/service.js';
import type { SlideAssetService } from './service.js';

const id={type:'string',pattern:'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'};
const object=(properties:Record<string,unknown>)=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const slide=object({slideId:id,title:{type:'string'},body:{type:'string'},authorizedAssetIds:{type:'array',items:id}});
const presenter=object({sessionId:id,sequence:{type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER},
  currentSlide:slide,speakerNotes:{type:'string'},nextSlide:{anyOf:[slide,{type:'null'}]},
  outline:{type:'array',items:object({slideId:id,ordinal:{type:'integer',minimum:1},title:{type:'string'}})}});
type Authenticate=(request:FastifyRequest)=>Promise<Principal>;

export function registerResourceRoutes(app:FastifyInstance,service:SlideAssetService,authenticate:Authenticate){
  // Registered inside the existing session scope (no-store, generic errors).
  app.get<{Params:{id:string;slideId:string}}>('/v1/sessions/:id/slides/:slideId',{
    schema:{params:object({id,slideId:id}),response:{200:slide}}
  },async request=>service.slide(await authenticate(request),request.params.id,request.params.slideId));

  app.get<{Params:{id:string}}>('/v1/sessions/:id/presenter',{
    schema:{params:object({id}),response:{200:presenter}}
  },async request=>service.presenter(await authenticate(request),request.params.id));

  app.get<{Params:{id:string;assetId:string}}>('/v1/sessions/:id/assets/:assetId',{
    schema:{params:object({id,assetId:id})}
  },async(request,reply)=>{
    const asset=await service.asset(await authenticate(request),request.params.id,request.params.assetId);
    return reply.type(asset.mediaType)
      .header('Cache-Control','no-store')
      .header('X-Content-Type-Options','nosniff')
      .header('Content-Security-Policy',"default-src 'none'; sandbox")
      .header('Cross-Origin-Resource-Policy','same-origin')
      .header('Referrer-Policy','no-referrer')
      .header('Accept-Ranges','none')
      .header('Content-Disposition',(asset.attachment?'attachment':'inline')+'; filename="'+asset.assetId+'.'+asset.extension+'"')
      .send(asset.bytes);
  });
}
