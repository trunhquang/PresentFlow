import {AuthError} from '../auth/errors.js';
import {PPTX_BYTES,PPTX_OUTPUT,parseWorker,type Extracted} from './contract.js';
export interface PptxParser{parse(bytes:Buffer):Promise<Extracted>}
export class BrokerPptxParser implements PptxParser{
  private readonly origin:string;
  constructor(origin:string,private readonly secret:string){
    const u=new URL(origin);
    // Dedicated trusted host broker, never a caller-supplied URL or Docker socket.
    if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||u.pathname!=='/'||u.username||u.password||u.search||u.hash||!u.port||!/^[a-f0-9]{64}$/.test(secret))throw Error('Invalid private PPTX broker configuration');
    this.origin=u.origin;
  }
  async parse(bytes:Buffer):Promise<Extracted>{
    if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>PPTX_BYTES)throw new AuthError(413,'PAYLOAD_TOO_LARGE');
    try{
      const res=await fetch(this.origin+'/parse',{method:'POST',redirect:'error',cache:'no-store',headers:{
        Authorization:'Bearer '+this.secret,'Content-Type':'application/octet-stream'},
        body:bytes as unknown as BodyInit,signal:AbortSignal.timeout(38000)});
      if(!res.ok||!/^application\/json(?:;|$)/i.test(res.headers.get('content-type')??'')){
        await res.body?.cancel();throw new AuthError(503,'PPTX_WORKER_UNAVAILABLE');
      }
      const reader=res.body?.getReader();if(!reader)throw new AuthError(503,'INVALID_PARSER_RESPONSE');
      const chunks:Uint8Array[]=[];let size=0;
      try{
        for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;
          if(size>PPTX_OUTPUT){await reader.cancel();throw new AuthError(503,'INVALID_PARSER_RESPONSE');}
          chunks.push(r.value);}
      }finally{reader.releaseLock();}
      return parseWorker(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))),bytes.length);
    }catch(e){if(e instanceof AuthError)throw e;throw new AuthError(503,'PPTX_WORKER_UNAVAILABLE');}
  }
}
export function configuredPptxParser(env:NodeJS.ProcessEnv):PptxParser|undefined{
  if(env.ENABLE_PPTX_IMPORT_API!=='true')return undefined;
  return new BrokerPptxParser(env.PF_PPTX_BROKER_ORIGIN??'',env.PF_PPTX_BROKER_SECRET??'');
}
