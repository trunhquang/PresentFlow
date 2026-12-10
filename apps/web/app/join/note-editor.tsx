'use client';
import {useId,useState} from 'react';
import {MAX_NOTE_LENGTH,validBody,dirty} from './notes-state';
import type {NotesController} from './use-notes';

export function NoteEditor({notes,slideId,ordinal,online,onFocus}:{notes:NotesController;slideId:string;ordinal:number;online:boolean;onFocus:()=>void}){
  const id=useId();
  const e=notes.entries[slideId];
  const [validation,setValidation]=useState('');
  if(!e?.ack)return <section className="panel stack" data-testid="note-editor">
    <h2>Ghi chú riêng · Slide {ordinal}</h2>
    <p role="status">{e?.error||(!online?'Chưa tải được ghi chú khi ngoại tuyến.':'Đang tải ghi chú của bạn…')}</p>
    <button disabled={!online||!!e?.busy} onClick={()=>notes.flush(slideId)}>Tải lại ghi chú</button>
  </section>;
  const unsaved=dirty(e);
  const state=e.conflict?'Xung đột phiên bản':e.busy?'Đang đồng bộ':unsaved?(!online?'Bản nháp ngoại tuyến':e.error?'Chưa xác nhận lưu':'Chưa lưu'):'Đã lưu';
  return <section className="panel stack note-editor" data-testid="note-editor">
    <div className="row"><h2>Ghi chú riêng · Slide {ordinal}</h2><span className="pill">Chỉ mình bạn</span></div>
    <div className="row"><span data-testid="note-status" role="status" className={'pill '+(!unsaved?'live':'warn')}>{state}</span><span className="small muted" data-testid="note-version">Version {e.ack.version}</span></div>
    <label htmlFor={id}>Ghi chú của bạn</label>
    <textarea id={id} value={e.draft} rows={9} spellCheck={false} onFocus={onFocus} onChange={event=>{
      const text=event.target.value;
      if(!validBody(text)){setValidation('Tối đa 50.000 ký tự Unicode, không chứa ký tự không hợp lệ.');return;}
      setValidation('');notes.write(slideId,text);
    }} aria-describedby={id+'-help'}/>
    <div className="row"><span id={id+'-help'} className="small muted">{Array.from(e.draft).length.toLocaleString('vi-VN')} / {MAX_NOTE_LENGTH.toLocaleString('vi-VN')} ký tự · Tự lưu khi có kết nối</span><button className="primary" disabled={!online||e.busy||!!e.conflict||(!unsaved&&!e.error)} onClick={()=>notes.flush(slideId)}>Lưu ngay / Thử lại</button></div>
    {validation&&<p role="alert" className="error">{validation}</p>}
    {e.error&&<p role="status" className="notice">{e.error}</p>}
    {e.conflict&&<section className="note-conflict stack" data-testid="note-conflict" aria-label="Xử lý xung đột ghi chú">
      <h3>Ghi chú đã thay đổi ở nơi khác</h3><p>Bản nháp của bạn ở ô phía trên vẫn được giữ. Máy chủ có version {e.conflict.version}. Hãy so sánh rồi chọn cách giải quyết.</p>
      <div className="note-remote"><strong>Bản trên máy chủ</strong><p className="preserve" data-testid="note-server-body">{e.conflict.body||'(Trống)'}</p></div>
      <div className="actions"><button disabled={!online||e.busy} onClick={()=>notes.choose(slideId,'server')}>Dùng bản máy chủ</button><button className="primary" disabled={!online||e.busy} onClick={()=>notes.choose(slideId,'draft')}>Xác nhận lưu bản nháp</button></div>
      <p className="small muted">Chỉ khi xác nhận, bản nháp mới được lưu dựa trên phiên bản mới; nếu lại có xung đột, bạn sẽ được hỏi lại.</p>
    </section>}
    <p className="small muted">Bản nháp chưa lưu chỉ tồn tại trong phiên/tab này. Không tải lại trang hoặc rời phiên nếu còn nội dung chưa lưu.</p>
  </section>;
}
