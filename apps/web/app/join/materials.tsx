'use client';
import {useEffect,useState,useRef} from 'react';
import {api,response,ApiError,explain,sessionPath,type Slide} from '../api';
import {parseSlide,type JoinResult} from './state';

type Access=(e:unknown)=>void;
type FileValue={url:string;kind:'image'|'text'|'download';text?:string;extension:string;size:number};
export function Materials({join,slideId,ordinal,initial,online,accessError}:{join:JoinResult;slideId:string;ordinal:number;initial?:Slide;online:boolean;accessError:Access}){
  const [slide,setSlide]=useState<Slide|null>(initial??null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const [selected,setSelected]=useState<string|null>(null);
  useEffect(()=>{
    if(!online)return;
    const abort=new AbortController();
    void(async()=>{
      try{
        const s=parseSlide(await api<unknown>(join.token,sessionPath(join.sessionId,'slides/'+slideId),undefined,abort.signal));
        if(s.slideId!==slideId)throw Error('INVALID_RESPONSE');
        if(!abort.signal.aborted){setSlide(s);setError('');}
      }catch(e){if(!abort.signal.aborted){setError(explain(e));if(e instanceof ApiError&&[401,403,404,409].includes(e.status)){setSlide(null);setSelected(null);}accessError(e);}}
    })();
    return()=>abort.abort();
  },[join,slideId,online,accessError,attempt]);
  return <section className="panel stack" data-testid="materials-panel">
    <div className="row"><h2>Tài liệu · Slide {ordinal}</h2><span className="pill">Đã cấp quyền</span></div>
    <p className="muted small">Chọn tài nguyên của slide đã công bố để đọc hoặc tải về. Không tải toàn bộ bài giảng.</p>
    {error&&<p className="error" role="alert">{error}</p>}
    {!slide?<><p role="status">{online?'Đang tải danh sách tài nguyên…':'Chưa có danh sách trên thiết bị.'}</p><button disabled={!online} onClick={()=>setAttempt(v=>v+1)}>Tải lại danh sách</button></>:
      slide.authorizedAssetIds.length===0?<p className="muted">Slide này chưa có tài liệu đính kèm.</p>:<>
        <p className="small muted" data-testid="material-count">{slide.authorizedAssetIds.length} tài nguyên</p>
        <div className="material-list">{slide.authorizedAssetIds.map((id,i)=><button key={id} aria-pressed={selected===id} disabled={!online&&selected!==id} onClick={()=>setSelected(id)}>Tài nguyên {i+1}</button>)}</div>
        {selected&&slide.authorizedAssetIds.includes(selected)&&<MaterialFile key={selected} join={join} assetId={selected} online={online} accessError={accessError}/>}
      </>}
  </section>;
}
function MaterialFile({join,assetId,online,accessError}:{join:JoinResult;assetId:string;online:boolean;accessError:Access}){
  const [file,setFile]=useState<FileValue|null>(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const url=useRef('');
  useEffect(()=>()=>{if(url.current){URL.revokeObjectURL(url.current);url.current='';}},[]);
  useEffect(()=>{
    if(!online||file)return;
    const abort=new AbortController();
    void(async()=>{
      setBusy(true);setError('');
      try{
        const r=await response(join.token,sessionPath(join.sessionId,'assets/'+assetId),undefined,abort.signal);
        const blob=await r.blob();
        if(blob.size<1||blob.size>8*1024*1024)throw Error('INVALID_ASSET');
        const mime=blob.type.split(';')[0].trim().toLowerCase();
        const ext:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','text/plain':'txt'};
        if(!Object.hasOwn(ext,mime))throw Error('INVALID_ASSET');
        const attachment=r.headers.get('content-disposition')?.startsWith('attachment');
        const kind=mime==='text/plain'?'text':attachment?'download':'image';
        // Plain text only; React escapes it. Never render active document HTML.
        const text=kind==='text'&&blob.size<=256*1024?await blob.text():undefined;
        if(abort.signal.aborted)return;
        url.current=URL.createObjectURL(blob);
        setFile({url:url.current,kind,text,extension:ext[mime],size:blob.size});
      }catch(e){if(!abort.signal.aborted){setError(explain(e));accessError(e);}}
      finally{if(!abort.signal.aborted)setBusy(false);}
    })();
    return()=>{abort.abort();};
  },[join,assetId,online,accessError,attempt,file]);
  if(!file)return <div className="material-preview stack"><p role="status">{error||(!online?'Ngoại tuyến — chưa có tài liệu.':busy?'Đang tải tài nguyên…':'Chờ tải tài nguyên')}</p><button disabled={!online||busy&&online&&!error} onClick={()=>setAttempt(n=>n+1)}>Thử tải lại</button></div>;
  return <div className="material-preview stack" data-testid="material-preview">
    <div className="row"><strong>{file.extension.toUpperCase()}</strong><span className="small muted">{file.size.toLocaleString('vi-VN')} bytes</span></div>
    {file.kind==='image'&&<img className="material-image" src={file.url} alt="Tài nguyên của slide"/>}
    {file.kind==='text'&&file.text!==undefined&&<pre className="material-text" data-testid="material-text">{file.text}</pre>}
    {(file.kind==='download'||file.kind==='text'&&file.text===undefined)&&<p className="muted">Tài nguyên chỉ hỗ trợ tải về.</p>}
    <a className="secondary-link material-download" download={'presentflow-'+assetId+'.'+file.extension} href={file.url}>Tải tài nguyên</a>
  </div>;
}
