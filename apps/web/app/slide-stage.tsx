'use client';
import {useEffect,useState} from 'react';
import {response,sessionPath,type Slide} from './api';

export function SlideStage({slide,token,sessionId,ordinal,compact=false,testId,onAccessError}:{slide:Slide;token:string;sessionId:string;ordinal?:number;compact?:boolean;testId?:string;onAccessError?:(error:unknown)=>void}){
  const [assetCount,setAssetCount]=useState(4);
  const ids=slide.authorizedAssetIds.slice(0,assetCount);
  return <article className={'stage '+(compact?'compact':'')} data-testid={testId??(compact?'preview-stage':'current-stage')}><span className="stage-meta">{ordinal===undefined?'PRESENTFLOW':'SLIDE '+String(ordinal).padStart(2,'0')}</span><h3>{slide.title}</h3><p className="preserve">{slide.body}</p>
    {ids.length>0&&<div className="stage-assets">{ids.map(assetId=><Asset key={assetId} token={token} sessionId={sessionId} assetId={assetId} onAccessError={onAccessError}/>)}</div>}
    {assetCount<slide.authorizedAssetIds.length&&<button onClick={()=>setAssetCount(n=>n+4)}>Xem thêm tài nguyên ({slide.authorizedAssetIds.length-assetCount})</button>}
  </article>;
}
function Asset({token,sessionId,assetId,onAccessError}:{token:string;sessionId:string;assetId:string;onAccessError?:(error:unknown)=>void}){
  const [file,setFile]=useState<{url:string;image:boolean}|null>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();let objectUrl='';
    void (async()=>{
      try{
        const r=await response(token,sessionPath(sessionId,'assets/'+assetId),undefined,abort.signal);
        const blob=await r.blob();if(abort.signal.aborted)return;
        if(blob.size>8*1024*1024)throw Error('Asset too large');
        objectUrl=URL.createObjectURL(blob);setFile({url:objectUrl,image:/^image\/(png|jpeg|webp)$/.test(blob.type)&&!r.headers.get('content-disposition')?.startsWith('attachment')});
      }catch(error){if(!abort.signal.aborted){setError(true);onAccessError?.(error);}}
    })();
    return()=>{abort.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[token,sessionId,assetId,onAccessError]);
  if(error)return <span className="asset-status">Không tải được tài nguyên.</span>;
  if(!file)return <span className="asset-status">Đang tải tài nguyên…</span>;
  return file.image?<img src={file.url} alt="Tài nguyên slide" className="slide-image"/>:<a className="asset-download" href={file.url} download={'presentflow-'+assetId}>Tải tài liệu</a>;
}
