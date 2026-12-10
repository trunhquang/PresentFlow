import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {Principal} from '../auth/service.js';
import {PrivateNotesService,MAX_NOTE_LENGTH,MAX_NOTE_VERSION,type NoteUpdate} from './service.js';

const id={type:'string',pattern:'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'};
const object=(properties:Record<string,unknown>)=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const text={type:'string',maxLength:MAX_NOTE_LENGTH};
const version={type:'integer',minimum:0,maximum:MAX_NOTE_VERSION};
const params=object({id,slideId:id});
const result=object({body:text,version});
type Params={id:string;slideId:string};
type Authenticate=(request:FastifyRequest)=>Promise<Principal>;

export function registerNoteRoutes(app:FastifyInstance,notes:PrivateNotesService,authenticate:Authenticate){
  const route='/v1/sessions/:id/slides/:slideId/note';
  app.get<{Params:Params}>(route,{
    schema:{params,querystring:object({}),response:{200:result}}
  },async request=>notes.get(await authenticate(request),request.params.id,request.params.slideId));
  app.put<{Params:Params;Body:NoteUpdate}>(route,{
    // 50k Unicode scalars may need 600k JSON bytes with escaped astral
    // characters. Override only this route; all other body limits stay intact.
    bodyLimit:640*1024,
    schema:{params,querystring:object({}),body:object({body:text,expectedVersion:version}),response:{200:result}}
  },async request=>notes.save(await authenticate(request),request.params.id,request.params.slideId,request.body));
}
