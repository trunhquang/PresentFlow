'use client';
import {useEffect,useRef,useState} from 'react';
import {ApiError,denied} from '../api';
import {getDraft,type Draft} from './model';
import {applyImport,cancelImport,getImport,importMessage,uploadImport,warningLabels,type Candidate} from './pptx-model';
export function ImportReview({token,initial,onClose,onApplied,onDenied}:{token:string;initial:Draft;onClose:()=>void;onApplied:(d:Draft)=>void;onDenied:()=>void}){
  const [base,setBase]=useState(initial),[candidate,setCandidate]=useState<Candidate|null>(null);
  const [file,setFile]=useState<File|null>(null),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState('');
  const [mode,setMode]=useState<'append'|'replace'>('append'),[confirm,setConfirm]=useState(false);
  const [selected,setSelected]=useState(0);
  const alive=useRef(true),lock=useRef(false),input=useRef<HTMLInputElement>(null);
  function clearSelection(){
    setFile(null);
    if(input.current)input.current.value='';
  }
  function review(next:Candidate|null){
    if(next?.importId!==candidate?.importId)setMode('append');
    setCandidate(next);setSelected(0);setConfirm(false);setReady(true);
  }
  function fail(e:unknown){
    if(!alive.current)return;
    setReady(false);setConfirm(false);setError(importMessage(e));
    if(denied(e)){setCandidate(null);setFile(null);onDenied();}
  }
  async function refresh(){
    if(lock.current)return;
    lock.current=true;setBusy(true);setReady(false);setError('');setConfirm(false);
    // Another client may have staged an import while this file was selected.
    clearSelection();
    try{
      const d=await getDraft(token,initial.roomId,initial.revisionId);
      const c=await getImport(token,d);
      if(alive.current){setBase(d);review(c);}
    }catch(e){fail(e);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  useEffect(()=>{alive.current=true;void refresh();return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(!candidate)return;
    const timer=window.setTimeout(()=>{setCandidate(null);setReady(false);setConfirm(false);setError('Bản import đã hết hạn. Kiểm tra máy chủ.');},Math.max(0,Date.parse(candidate.expiresAt)-Date.now()));
    return()=>window.clearTimeout(timer);
  },[candidate]);
  const stale=!!candidate&&(candidate.sourceDraftVersion!==base.draftVersion||!!base.approvedAt);
  const count=(mode==='append'?base.slides.length:0)+(candidate?.slides.length??0);
  async function upload(){
    if(lock.current||!ready||candidate||!file||base.approvedAt)return;
    lock.current=true;setBusy(true);setReady(false);setError('');
    try{const c=await uploadImport(token,base,file);if(alive.current)review(c);}
    catch(e){fail(e);}
    finally{lock.current=false;if(alive.current){setBusy(false);clearSelection();}}
  }
  async function cancel(){
    if(lock.current||!candidate)return;
    if(!window.confirm('Hủy bản import đang chờ? Draft hiện tại không thay đổi.'))return;
    lock.current=true;setBusy(true);setReady(false);setConfirm(false);setError('');
    try{await cancelImport(token,base,candidate);if(alive.current)review(null);}
    catch(e){if(e instanceof ApiError&&e.status===404){setCandidate(null);setError('Candidate đã hết hạn hoặc không còn khả dụng. Kiểm tra máy chủ.');}else fail(e);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function apply(){
    if(lock.current||!ready||!candidate||stale||!confirm||count>60||Date.parse(candidate.expiresAt)<=Date.now())return;
    lock.current=true;setBusy(true);setReady(false);setError('');
    try{const d=await applyImport(token,base,candidate,mode);if(alive.current)onApplied(d);}
    catch(e){fail(e);}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  const slide=candidate?.slides[selected];
  return <main id="main" className="authoring-shell stack" data-testid="pptx-review">
    <header className="authoring-top"><div><p className="eyebrow">PRESENTFLOW · PRIVATE IMPORT</p><h1>Nhập PPTX</h1><p>{base.title} · v{base.draftVersion}</p></div><button disabled={busy} onClick={onClose}>‹ Về editor</button></header>
    <section className="panel stack">
      <p>Chỉ nhập văn bản và speaker notes. Không giữ nguyên bố cục PowerPoint. File gốc không lưu; bản review riêng tư hết hạn trong 24 giờ.</p>
      {error&&<p role="alert" className="error">{error}</p>}
      {busy&&<p role="status">Đang xử lý. Không tự gửi lại…</p>}
      <button disabled={busy} onClick={()=>void refresh()}>Kiểm tra bản import trên máy chủ</button>
      {!candidate&&<><label htmlFor="pptx-file">Chọn tệp .pptx (tối đa 20 MiB)</label><input ref={input} id="pptx-file" type="file" accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation" disabled={busy||!ready||!!base.approvedAt} onChange={e=>setFile(e.target.files?.[0]??null)}/>
        <button className="primary" disabled={!ready||busy||!file||!!base.approvedAt} onClick={()=>void upload()}>Tải lên để review</button></>}
      {candidate&&<><h2>Review {candidate.slides.length} slide</h2><p className="muted small">Nguồn v{candidate.sourceDraftVersion} · Hết hạn {new Date(candidate.expiresAt).toLocaleString()}</p>
        {stale&&<p role="alert" className="error">Bản import không còn khớp phiên bản. Hủy và nhập lại; không tự ghi đè.</p>}
        <h3>Cảnh báo fidelity</h3><ul>{candidate.warnings.map(w=><li key={w}>{warningLabels[w]}</li>)}</ul>
        <div className="pptx-review-grid"><div className="stack authoring-slide-list">{candidate.slides.map((s,i)=><button key={i} aria-pressed={i===selected} onClick={()=>setSelected(i)}>{s.ordinal}. {s.title}</button>)}</div>
          {slide&&<section className="stack"><div className="authoring-stage" data-testid="pptx-preview"><h3>{slide.title}</h3><div className="authoring-stage-body">{slide.body}</div></div>
            <h3>Speaker notes · Riêng tư</h3><p className="pptx-private-notes">{slide.speakerNotes||'Không có ghi chú.'}</p>
            <ul>{slide.warnings.map(w=><li key={w}>{warningLabels[w]}</li>)}</ul></section>}
        </div>
        <fieldset className="pptx-mode">
          <legend>Cách nhập vào bản nháp</legend>
          <label className="pptx-choice"><input type="radio" name="pptx-mode" checked={mode==='append'} disabled={busy} onChange={()=>{setMode('append');setConfirm(false);}}/><span>Thêm vào cuối bản nháp</span></label>
          <label className="pptx-choice"><input type="radio" name="pptx-mode" checked={mode==='replace'} disabled={busy} onChange={()=>{setMode('replace');setConfirm(false);}}/><span>Thay toàn bộ slide hiện tại</span></label>
        </fieldset>
        <p role="status">Sau khi nhập sẽ có {count}/60 slide. Bạn vẫn có thể chỉnh sửa trước khi duyệt và trình chiếu.</p>
        <label className="pptx-choice"><input type="checkbox" checked={confirm} disabled={busy||!ready||stale||count>60} onChange={e=>setConfirm(e.target.checked)}/><span>Tôi đã kiểm tra nội dung, ghi chú và cảnh báo. Tôi đồng ý {mode==='replace'?'thay toàn bộ slide':'thêm slide vào cuối bản nháp'}.</span></label>
        <div className="authoring-actions"><button disabled={busy} onClick={()=>void cancel()}>Hủy bản import</button><button className="primary" disabled={busy||!ready||stale||!confirm||count>60} onClick={()=>void apply()}>Áp dụng vào bản nháp</button></div>
      </>}
    </section>
  </main>;
}
