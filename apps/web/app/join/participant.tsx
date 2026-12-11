'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {api,ApiError,explain,sessionPath,type Slide} from '../api';
import {SlideStage} from '../slide-stage';
import {parseJoin,parseSlide,viewSelection,type JoinResult} from './state';
import {useParticipantSync,type Connection,type Terminal} from './sync';
import {useNotes} from './use-notes';
import {NoteEditor} from './note-editor';
import {Materials} from './materials';

function Brand(){return <div className="brand"><span className="mark" aria-hidden="true">PF</span><div><strong>PresentFlow</strong><small>FOCUS PRESENTATION</small></div></div>;}
export default function ParticipantApp({socketOrigin}:{socketOrigin:string}){
  const [join,setJoin]=useState<JoinResult|null>(null);
  const [terminal,setTerminal]=useState<Terminal|null>(null);
  const [code,setCode]=useState('');
  const [name,setName]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const guard=useRef(false);
  const terminate=useCallback((reason:Terminal)=>{setJoin(null);setTerminal(reason);setCode('');setName('');},[]);
  const leave=useCallback(()=>{setJoin(null);setTerminal(null);setCode('');setName('');setError('');},[]);
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(guard.current)return;
    const clean=code.trim().toUpperCase(),displayName=name.trim();
    if(!/^[A-HJ-NP-Z2-9]{12}$/.test(clean)){setError('Nhập đúng mã tham gia gồm 12 ký tự.');return;}
    if(!displayName){setError('Nhập tên hiển thị của bạn.');return;}
    guard.current=true;setBusy(true);setError('');
    try{
      const raw=await api<unknown>('','/join',{code:clean,displayName});
      const result=parseJoin(raw);setJoin(result);setCode('');setName('');
    }catch(e){
      setError(e instanceof ApiError?(e.status===404?'Mã không hợp lệ, đã hết hạn hoặc phiên đã kết thúc.':explain(e)):'Phản hồi máy chủ không hợp lệ. Hãy thử lại.');
    }finally{guard.current=false;setBusy(false);}
  }
  if(join)return <ParticipantSession key={join.membershipId} join={join} socketOrigin={socketOrigin} terminate={terminate} leave={leave}/>;
  if(terminal)return <main className="signin" id="main"><Brand/><section className="panel login-card" data-testid="participant-terminal">
    <p className="eyebrow">KHÔNG GIAN NGƯỜI THAM GIA</p>
    <h1>{terminal==='ended'?'Phiên trình chiếu đã kết thúc':terminal==='expired'?'Quyền tham gia đã hết hạn':'Không còn quyền truy cập phiên'}</h1>
    <p className="muted">Nội dung slide, bản nháp chưa lưu và thông tin xác thực đã được loại khỏi giao diện. Bạn có thể tham gia một phiên khác bằng mã mới.</p>
    <button className="primary" onClick={leave}>Tham gia phiên khác</button>
    <a className="secondary-link" href="/">Về trang chủ</a>
  </section></main>;
  return <main className="signin" id="main"><Brand/><section className="panel login-card">
    <p className="eyebrow">KHÔNG GIAN NGƯỜI THAM GIA</p><h1>Tham gia phiên.</h1>
    <p className="muted">Nhập mã do người trình bày cung cấp. Bạn sẽ đến đúng slide đang trình chiếu và có thể xem lại các slide đã công bố.</p>
    <form className="stack" onSubmit={submit}>
      <label htmlFor="join-code">Mã tham gia</label>
      <input id="join-code" name="code" className="code-input" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={64} placeholder="12 ký tự" required disabled={busy}/>
      <label htmlFor="display-name">Tên hiển thị</label>
      <input id="display-name" name="displayName" value={name} onChange={e=>setName(e.target.value)} maxLength={120} placeholder="Tên của bạn" autoComplete="off" required disabled={busy}/>
      <button className="primary" disabled={busy}>{busy?'Đang tham gia…':'Tham gia phiên'}</button>
    </form>
    {error&&<p className="error" role="alert" data-testid="join-error">{error}</p>}
    <p className="muted small">Mỗi lượt tham gia tạo quyền riêng cho phiên này. Tải lại trang hoặc rời phiên sẽ cần nhập mã lại.</p>
    <a className="secondary-link" href="/">Tôi là người trình bày</a>
  </section></main>;
}

const connectionText:Record<Connection,string>={connecting:'Đang kết nối',syncing:'Đang đồng bộ',live:'Đã kết nối realtime',http:'Đồng bộ qua HTTP',offline:'Mất kết nối — bản gần nhất'};
function ParticipantSession({join,socketOrigin,terminate,leave}:{join:JoinResult;socketOrigin:string;terminate:(reason:Terminal)=>void;leave:()=>void}){
  const {snapshot,connection,refresh,accessError,accessReady}=useParticipantSync(join,socketOrigin,terminate);
  const notes=useNotes(join,accessReady,accessError);
  const [workspace,setWorkspace]=useState<'slides'|'notes'|'materials'>('slides');
  const [reviewId,setReviewId]=useState<string|null>(null);
  const [collapsed,setCollapsed]=useState(false);
  const [confirmLeave,setConfirmLeave]=useState(false);
  const selection=viewSelection(snapshot,reviewId);
  const review=selection.mode==='review';
  const currentOrdinal=snapshot.releasedSlides.find(s=>s.slideId===snapshot.currentSlideId)!.ordinal;
  const selectedOrdinal=snapshot.releasedSlides.find(s=>s.slideId===selection.slideId)!.ordinal;
  function goLive(){setWorkspace('slides');setReviewId(null);refresh();}
  function openWorkspace(kind:'slides'|'notes'|'materials'){
    setWorkspace(kind);
    if(kind!=='slides'){setReviewId(selection.slideId);if(kind==='notes')notes.open(selection.slideId);}
  }
  function focusNote(){if(window.innerWidth<=800)setCollapsed(true);}
  function choose(id:string){
    if(snapshot.releasedSlides.some(s=>s.slideId===id)){setReviewId(id);setCollapsed(false);if(workspace==='notes')notes.open(id);}
  }
  const index=snapshot.releasedSlides.findIndex(s=>s.slideId===selection.slideId);
  const previous=snapshot.releasedSlides[index-1],next=snapshot.releasedSlides[index+1];
  return <div className="participant-workspace">
    <a className="skip" href="#main">Bỏ qua điều hướng</a>
    <header className="participant-header"><Brand/><div className="participant-header-actions">
      <span className={'pill '+(connection==='live'?'live':connection==='offline'?'warn':'')} role="status" data-testid="participant-connection">{connectionText[connection]}</span>
      <button onClick={()=>setConfirmLeave(true)}>Rời phiên</button>
    </div></header>
    <main id="main" className="participant-main">
      <div className="heading"><div><p className="eyebrow">PHIÊN TRÌNH CHIẾU TRỰC TIẾP</p>
        <h1>{review?'Không gian xem lại':'Theo dõi bài trình chiếu'}</h1><div className="row">
        <span className="pill" data-testid="participant-mode">{review?'Xem lại độc lập':'Follow Live'}</span>
        <span className="muted small" data-testid="participant-sequence">Sequence {snapshot.sequence}</span></div>
      </div><button onClick={refresh}>Đồng bộ lại</button></div>
      {connection==='offline'&&<p className="notice" role="status">Đang hiển thị nội dung đã nhận gần nhất. Kết nối lại để cập nhật; không có quyền mở slide chưa công bố.</p>}
      {connection==='http'&&<p className="notice" role="status">Kênh realtime chưa sẵn sàng. Hệ thống đang đối soát qua HTTP.</p>}
      {connection==='syncing'&&<p className="notice" role="status">Đang lấy trạng thái mới từ máy chủ.</p>}
      {confirmLeave&&<section className="panel stack" role="alertdialog" aria-label="Xác nhận rời phiên"><h2>Rời phiên trình chiếu?</h2><p>Bạn sẽ cần mã tham gia để vào lại với quyền người tham gia mới.</p>{notes.unsaved&&<p className="error">Bạn còn ghi chú chưa lưu. Rời phiên sẽ bỏ bản nháp chưa được xác nhận.</p>}<div className="actions"><button onClick={()=>setConfirmLeave(false)}>Hủy</button><button className="danger-button" onClick={leave}>Xác nhận rời phiên</button></div></section>}
      <div className={'participant-grid '+(review?'reviewing':'following')}>
        <div className="stack participant-content">
          <nav className="workspace-tabs" aria-label="Không gian cá nhân"><button aria-pressed={workspace==='slides'} onClick={()=>openWorkspace('slides')}>Bài trình chiếu</button><button aria-pressed={workspace==='notes'} onClick={()=>openWorkspace('notes')}>Ghi chú</button><button aria-pressed={workspace==='materials'} onClick={()=>openWorkspace('materials')}>Tài liệu</button></nav>
          {notes.unsaved&&<p className="notice small" data-testid="unsaved-notes">Có ghi chú chưa được xác nhận lưu trong phiên này.</p>}
          <div className="row"><h2>{workspace==='notes'?'Ghi chú cá nhân':workspace==='materials'?'Tài liệu đã công bố':review?'Slide đang xem lại':'Slide đang trình chiếu'}</h2><span className={'pill '+(!review&&connection==='live'?'live':'')}>Slide {selectedOrdinal}</span></div>
          {workspace==='notes'?<NoteEditor key={selection.slideId} notes={notes} slideId={selection.slideId} ordinal={selectedOrdinal} online={accessReady} onFocus={focusNote}/>:workspace==='materials'?<Materials key={selection.slideId} join={join} slideId={selection.slideId} ordinal={selectedOrdinal} initial={selection.slideId===snapshot.currentSlideId?snapshot.currentSlide:undefined} online={accessReady} accessError={accessError}/>:review?<ReviewStage key={selection.slideId} join={join} slideId={selection.slideId} initial={selection.slideId===snapshot.currentSlideId?snapshot.currentSlide:undefined} ordinal={selectedOrdinal} accessError={accessError} connection={connection}/>:<SlideStage key={snapshot.currentSlideId} slide={snapshot.currentSlide} token={join.token} sessionId={join.sessionId} ordinal={currentOrdinal} testId="participant-stage" onAccessError={accessError}/>}
          <div className="controls"><button disabled={!previous} onClick={()=>previous&&choose(previous.slideId)}>‹ Slide đã mở trước</button><span className="small muted">Slide {selectedOrdinal}</span><button disabled={!next} onClick={()=>next&&choose(next.slideId)}>Slide đã mở tiếp ›</button></div>
          <section className="panel stack"><h2>Không gian cá nhân</h2><p className="muted">Ghi chú và tài liệu gắn với slide đang chọn. Mini Live tiếp tục cập nhật độc lập khi bạn làm việc.</p></section>
        </div>
        {review&&<section className="panel stack mini-live" aria-label="Mini Live"><div className="row"><div><h2>Mini Live</h2><p className="small muted" data-testid="mini-ordinal">{connection==='live'?'Đang chiếu':'Bản gần nhất'} · Slide {currentOrdinal}</p></div><button aria-expanded={!collapsed} aria-controls="mini-live-stage" onClick={()=>setCollapsed(v=>!v)}>{collapsed?'Mở Mini Live':'Thu gọn'}</button></div>
          {!collapsed&&<div id="mini-live-stage"><SlideStage key={snapshot.currentSlideId} slide={snapshot.currentSlide} token={join.token} sessionId={join.sessionId} ordinal={currentOrdinal} compact testId="participant-mini" onAccessError={accessError}/></div>}
          <button className="primary" onClick={goLive}>Go Live — Về bài trình chiếu</button>
        </section>}
        <section className="panel stack participant-release"><div className="row"><h2>Slide đã công bố</h2><span className="pill">{snapshot.releasedSlides.length} slide</span></div>
          <p className="small muted">Chỉ hiển thị các slide đã được người trình bày mở. Slide chưa công bố không có trong danh sách.</p>
          <div className="released-grid" aria-label="Danh sách slide đã công bố" data-testid="released-slides">
            {snapshot.releasedSlides.map(s=><button key={s.slideId} aria-label={'Xem lại slide '+s.ordinal} aria-pressed={selection.slideId===s.slideId} data-ordinal={s.ordinal} onClick={()=>choose(s.slideId)}><strong>{s.ordinal}</strong><small>{s.slideId===snapshot.currentSlideId?'Đang chiếu':'Đã mở'}</small></button>)}
          </div>
          {!review&&<button onClick={()=>choose(snapshot.currentSlideId)}>Xem lại độc lập</button>}
        </section>
      </div>
    </main>
  </div>;
}
function ReviewStage({join,slideId,initial,ordinal,accessError,connection}:{join:JoinResult;slideId:string;initial?:Slide;ordinal:number;accessError:(error:unknown)=>void;connection:Connection}){
  const [slide,setSlide]=useState<Slide|null>(initial??null);
  const [error,setError]=useState('');
  const [attempt,setAttempt]=useState(0);
  const online=connection!=='offline';
  // The component is keyed by slide ID. Stale requests cannot replace the
  // chosen review slide after selection changes or session termination.
  useEffect(()=>{
    const abort=new AbortController();
    if(!online)return()=>abort.abort();
    void(async()=>{
      try{
        const value=parseSlide(await api<unknown>(join.token,sessionPath(join.sessionId,'slides/'+slideId),undefined,abort.signal));
        if(value.slideId!==slideId)throw Error('Invalid slide');
        if(!abort.signal.aborted){setSlide(value);setError('');}
      }catch(e){
        if(!abort.signal.aborted){
          if(e instanceof ApiError&&[401,403,404,409].includes(e.status)){setSlide(null);accessError(e);}
          setError(explain(e));
        }
      }
    })();
    return()=>abort.abort();
  },[join,slideId,attempt,accessError,online]);
  if(slide)return <><SlideStage slide={slide} token={join.token} sessionId={join.sessionId} ordinal={ordinal} testId="participant-stage" onAccessError={accessError}/>{error&&<p className="notice" role="status">{error}</p>}</>;
  return <section className="panel stack" data-testid="participant-review-loading"><h3>{online?'Đang tải slide xem lại':'Chưa có bản slide này trên thiết bị'}</h3>{error&&<p className="error" role="alert">{error}</p>}<button disabled={!online} onClick={()=>setAttempt(n=>n+1)}>Tải lại slide</button></section>;
}
