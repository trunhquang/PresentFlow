'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {api,response,ApiError,denied,explain,sessionPath,type Workspace,type Start,type Presenter,type Snapshot,type Slide,type Command,type End,type LiveSession} from './api';

type Invite={code:string;expiresAt:string};
type Pending={kind:'move';body:Command}|{kind:'end';body:End};
type SyncState='loading'|'ready'|'offline'|'denied'|'ended';
type Active={sessionId:string;title:string;roomName:string;invite?:Invite};
const empty:Workspace={rooms:[],revisions:[],sessions:[],limited:false};

export default function TeacherApp(){
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const attempt=useRef(false);
  async function signIn(event:FormEvent<HTMLFormElement>){
    event.preventDefault();if(attempt.current)return;
    const form=event.currentTarget;
    const value=String(new FormData(form).get('accessToken')??'').trim();
    if(!value)return;
    attempt.current=true;setBusy(true);setError('');
    try{
      const me=await api<{kind:string;teacherEntitled?:boolean}>(value,'/auth/me');
      if(me.kind!=='user'||me.teacherEntitled!==true)throw new ApiError(403,'FORBIDDEN');
      form.reset();setToken(value);
    }catch(e){setError(explain(e));}
    finally{attempt.current=false;setBusy(false);}
  }
  if(token)return <WorkspaceView token={token} logout={()=>{setToken('');setError('');}}/>;
  return <main className="signin" id="main">
    <Brand/>
    <section className="panel login-card">
      <p className="eyebrow">KHÔNG GIAN GIẢNG VIÊN</p>
      <h1>Bắt đầu buổi học.</h1>
      <p className="muted">Kết nối bằng access token OIDC đã được cấp quyền giảng viên. Đây là phương thức kết nối tạm thời; đăng nhập qua nhà cung cấp danh tính sẽ được tích hợp sau.</p>
      <form onSubmit={signIn} className="stack">
        <label htmlFor="access-token">Access token</label>
        <input id="access-token" name="accessToken" type="password" autoComplete="off" spellCheck={false} required maxLength={8192} disabled={busy}/>
        <button className="primary" disabled={busy}>{busy?'Đang xác thực…':'Kết nối giảng viên'}</button>
      </form>
      {error&&<p role="alert" className="error">{error}</p>}
      <p className="muted small">Token chỉ được giữ trong bộ nhớ của tab; không lưu vào URL hoặc localStorage.</p>
    </section>
  </main>;
}
function Brand(){return <div className="brand"><span className="mark" aria-hidden="true">PF</span><div><strong>PresentFlow</strong><small>FOCUS CLASSROOM</small></div></div>;}
function WorkspaceView({token,logout}:{token:string;logout:()=>void}){
  const [data,setData]=useState<Workspace>(empty);
  const [roomId,setRoomId]=useState('');
  const [revision,setRevision]=useState('');
  const [name,setName]=useState('');
  const [active,setActive]=useState<Active|null>(null);
  const [section,setSection]=useState<'dashboard'|'rooms'>('dashboard');
  const [invites,setInvites]=useState<Record<string,Invite>>({});
  const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const guard=useRef(false);
  const generation=useRef(0);
  const reload=useCallback(async(prefer?:string)=>{
    const g=++generation.current;setStatus('loading');
    try{
      const next=await api<Workspace>(token,'/teacher/workspace');
      if(g!==generation.current)return;
      setData(next);setRoomId(old=>next.rooms.some(r=>r.roomId===(prefer??old))?(prefer??old):(next.rooms[0]?.roomId??''));setStatus('ready');setError('');
    }catch(e){if(g!==generation.current)return;setStatus('error');setError(explain(e));if(denied(e)){setData(empty);setActive(null);setInvites({});}}
  },[token]);
  useEffect(()=>{void reload();return()=>{generation.current++;};},[reload]);
  const room=data.rooms.find(r=>r.roomId===roomId);
  const revisions=data.revisions.filter(r=>r.roomId===roomId);
  const sessions=data.sessions.filter(s=>s.roomId===roomId);
  const selectedRevision=revisions.find(r=>r.revisionId===revision);
  const usable=status==='ready'&&!busy;
  function resume(s:LiveSession){
    const ownerRoom=data.rooms.find(r=>r.roomId===s.roomId);
    if(!ownerRoom)return;
    setActive({sessionId:s.sessionId,title:s.title,roomName:ownerRoom.name,invite:invites[s.sessionId]});
  }
  async function createRoom(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(guard.current||!usable||!name.trim())return;
    guard.current=true;setBusy(true);setError('');
    try{const r=await api<{roomId:string}>(token,'/rooms',{name:name.trim()});setName('');await reload(r.roomId);}
    catch(err){setError(explain(err)+' Nếu không rõ kết quả, tải lại danh sách trước khi tạo lại.');}
    finally{guard.current=false;setBusy(false);}
  }
  async function start(){
    if(guard.current||!usable||!room||!selectedRevision)return;
    guard.current=true;setBusy(true);setError('');
    try{
      const s=await api<Start>(token,'/rooms/'+room.roomId+'/sessions',{deckRevisionId:selectedRevision.revisionId});
      const invite={code:s.joinCode,expiresAt:s.joinExpiresAt};
      setInvites(old=>({...old,[s.sessionId]:invite}));setActive({sessionId:s.sessionId,title:selectedRevision.title,roomName:room.name,invite});
    }catch(err){setError(explain(err)+' Hãy tải lại danh sách phiên trước khi thử bắt đầu lại.');}
    finally{guard.current=false;setBusy(false);}
  }
  function back(){setActive(null);void reload();}
  return <div className="workspace">
    <a className="skip" href="#main">Bỏ qua điều hướng</a>
    <aside className="sidebar"><Brand/><nav aria-label="Không gian giảng viên">
      <p className="eyebrow">GIẢNG VIÊN</p>
      <button aria-current={!active&&section==='dashboard'?'page':undefined} disabled={busy} onClick={()=>{setSection('dashboard');if(active)back();}}>Tổng quan</button>
      <button aria-current={!active&&section==='rooms'?'page':undefined} disabled={busy} onClick={()=>{setSection('rooms');if(active)back();}}>Phòng học</button>
      {active&&<span className="nav-current">Đang trình chiếu</span>}
    </nav><div className="sidebar-bottom"><span className="muted small">Phiên xác thực OIDC</span><button onClick={logout}>Đăng xuất</button></div></aside>
    <main id="main" className="main">
      <header className="topbar"><div><span className="eyebrow">FOCUS CLASSROOM</span><strong>{active?active.roomName:'Không gian giảng dạy'}</strong></div><span className="pill">Giảng viên</span></header>
      {active?<PresenterView key={active.sessionId} token={token} active={active} back={back}/>:<>
      <div className="heading"><div><h1>{section==='rooms'?'Phòng học':'Không gian giảng dạy'}</h1><p className="muted">Chọn phòng, bài giảng đã duyệt và bắt đầu phiên trực tiếp.</p></div><button disabled={busy||status==='loading'} onClick={()=>void reload()}>Tải lại danh sách</button></div>
      {status==='loading'&&<p role="status" className="notice">Đang tải dữ liệu từ máy chủ…</p>}
      {error&&<p role="alert" className="error">{error}</p>}
      {data.limited&&<p className="notice">Danh sách đang giới hạn số mục gần nhất; chưa hỗ trợ phân trang.</p>}
      <div className="stats"><Stat title="Phòng học" value={data.rooms.length}/><Stat title="Bản bài giảng đã duyệt" value={data.revisions.length}/><Stat title="Phiên đang mở" value={data.sessions.length}/></div>
      <div className="dashboard-grid">
        <section className="panel stack"><h2>Phòng học</h2>
          <form onSubmit={createRoom} className="stack"><label htmlFor="room-name">Tên phòng mới</label><input id="room-name" value={name} onChange={e=>setName(e.target.value)} maxLength={120} placeholder="Ví dụ: Lớp SE01" required disabled={!usable}/><button className="primary" disabled={!usable||!name.trim()}>Tạo phòng</button></form>
          <div className="line"/>
          {data.rooms.length===0?<p className="muted">Chưa có phòng được cấp quyền.</p>:<div className="room-list">{data.rooms.map(r=><button key={r.roomId} aria-pressed={r.roomId===roomId} disabled={!usable} onClick={()=>{setRoomId(r.roomId);setRevision('');}}>{r.name}<span aria-hidden="true">›</span></button>)}</div>}
        </section>
        <div className="stack"><section className="panel stack"><div className="row"><h2>{room?.name??'Chọn phòng'}</h2><span className="pill">Bài giảng</span></div>
          {revisions.length===0?<p className="muted">Chưa có bản bài giảng đã duyệt trong phòng. Tạo/import và phê duyệt nội dung thuộc Feature 002; hiện cần dữ liệu đã duyệt được cấp từ máy chủ.</p>:<><label htmlFor="revision">Chọn bản bài giảng</label><select id="revision" value={selectedRevision?.revisionId??''} onChange={e=>setRevision(e.target.value)} disabled={!usable}><option value="">Chọn bài giảng…</option>{revisions.map(r=><option key={r.revisionId} value={r.revisionId}>{r.title} — v{r.revision}</option>)}</select><button className="primary" disabled={!usable||!selectedRevision} onClick={()=>void start()}>Bắt đầu trình chiếu</button></>}
        </section><section className="panel stack"><h2>Phiên đang hoạt động</h2>
          {sessions.length===0?<p className="muted">Chưa có phiên đang mở trong phòng này.</p>:sessions.map(s=><div className="session-row" key={s.sessionId}><div><strong>{s.title}</strong><div className="small muted">Đang mở</div></div><button disabled={!usable} onClick={()=>resume(s)}>Tiếp tục phiên</button></div>)}
        </section></div>
      </div>
      </>}
    </main>
  </div>;
}
function Stat({title,value}:{title:string;value:number}){return <div className="panel stat"><span className="muted">{title}</span><strong>{value}</strong></div>;}
function PresenterView({token,active,back}:{token:string;active:Active;back:()=>void}){
  const id=active.sessionId;
  const [data,setData]=useState<Presenter|null>(null);
  const [state,setState]=useState<SyncState>('loading');
  const [message,setMessage]=useState('');
  const [syncError,setSyncError]=useState('');
  const [pending,setPending]=useState<Pending|null>(null);
  const [busy,setBusy]=useState(false);
  const [confirmEnd,setConfirmEnd]=useState(false);
  const [showInvite,setShowInvite]=useState(false);
  const [copyStatus,setCopyStatus]=useState('');
  const alive=useRef(true),floor=useRef(0),commandLock=useRef(false);
  const syncing=useRef<Promise<void>|null>(null);
  const refresh=useCallback(()=>{
    if(syncing.current)return syncing.current;
    const run=async()=>{
      try{
        for(let attempt=0;attempt<3;attempt++){
          const snapshot=await api<Snapshot>(token,sessionPath(id,'snapshot'));
          if(!alive.current)return;
          if(snapshot.sessionId!==id||!Number.isSafeInteger(snapshot.sequence)||snapshot.sequence<floor.current)continue;
          if(snapshot.state==='ended'){floor.current=snapshot.sequence;setData(null);setPending(null);setConfirmEnd(false);setState('ended');setSyncError('');return;}
          if(snapshot.state!=='live')throw new ApiError(503,'INVALID_RESPONSE');
          const p=await api<Presenter>(token,sessionPath(id,'presenter'));
          if(!alive.current)return;
          if(p.sessionId!==id||p.sequence!==snapshot.sequence||p.sequence<floor.current||p.currentSlide.slideId!==snapshot.currentSlideId)continue;
          floor.current=p.sequence;setData(p);setState('ready');setSyncError('');return;
        }
        throw new ApiError(503,'SERVICE_UNAVAILABLE');
      }catch(e){
        if(!alive.current)return;
        if(denied(e)){setData(null);setPending(null);setConfirmEnd(false);setState('denied');}
        else{setState('offline');}
        setSyncError(explain(e));
      }
    };
    const promise=run().finally(()=>{if(syncing.current===promise)syncing.current=null;});
    syncing.current=promise;return promise;
  },[id,token]);
  useEffect(()=>{
    alive.current=true;void refresh();
    const timer=setInterval(()=>void refresh(),4000);
    const online=()=>void refresh();
    window.addEventListener('online',online);window.addEventListener('focus',online);
    return()=>{alive.current=false;clearInterval(timer);window.removeEventListener('online',online);window.removeEventListener('focus',online);};
  },[refresh]);
  async function execute(request:Pending){
    if(commandLock.current)return;
    commandLock.current=true;setBusy(true);setMessage('');setPending(request);
    try{
      const resource=request.kind==='move'?'commands':'end';
      const result=await api<{sequence:number}>(token,sessionPath(id,resource),request.body);
      if(!alive.current)return;
      if(!Number.isSafeInteger(result.sequence))throw new ApiError(503,'INVALID_RESPONSE');
      floor.current=Math.max(floor.current,result.sequence);
      setPending(null);setConfirmEnd(false);
      if(request.kind==='end'){setData(null);setState('ended');}
      // A previous in-flight refresh can complete before this receipt. Wait
      // then fetch once more; never render state lower than the receipt floor.
      setState(request.kind==='end'?'ended':'loading');
      if(syncing.current)await syncing.current;
      await refresh();
    }catch(e){
      if(!alive.current)return;
      if(e instanceof ApiError&&e.status<500){setPending(null);setConfirmEnd(false);setMessage(explain(e));await refresh();}
      else{setState('offline');setMessage('Chưa xác nhận được lệnh. Thử lại đúng lệnh này, không gửi lệnh mới.');}
    }finally{commandLock.current=false;if(alive.current)setBusy(false);}
  }
  const enabled=state==='ready'&&!!data&&!busy&&!pending;
  const position=data?.outline.findIndex(s=>s.slideId===data.currentSlide.slideId)??-1;
  function move(action:'next'|'previous'|'jump',slideId?:string){
    if(!enabled||!data||commandLock.current)return;
    const base={commandId:crypto.randomUUID(),expectedSequence:data.sequence};
    const body:Command=action==='jump'?{...base,action,slideId:slideId!}:{...base,action};
    void execute({kind:'move',body});
  }
  function stop(){
    if(!enabled||!data)return;
    void execute({kind:'end',body:{commandId:crypto.randomUUID(),expectedSequence:data.sequence}});
  }
  async function copy(){
    if(!active.invite)return;
    try{await navigator.clipboard.writeText(active.invite.code);setCopyStatus('Đã sao chép mã.');}
    catch{setCopyStatus('Không thể sao chép tự động; hãy chọn và sao chép mã thủ công.');}
  }
  const statusLabel:Record<SyncState,string>={loading:'Đang đồng bộ',ready:'Đang trình chiếu',offline:'Mất đồng bộ',denied:'Không có quyền',ended:'Đã kết thúc'};
  return <div className="presenter">
    <div className="heading"><div><button className="text-button" onClick={back}>‹ Quay lại phòng</button><h1>{active.title}</h1><div className="row"><span className={'pill '+(state==='ready'?'live':state==='offline'?'warn':'')} role="status">{statusLabel[state]}</span>{data&&<span className="small muted">Sequence {data.sequence}</span>}</div></div><div className="actions"><button onClick={()=>setShowInvite(v=>!v)} aria-expanded={showInvite} disabled={state==='ended'||state==='denied'}>Mời tham gia</button><button onClick={()=>void refresh()} disabled={busy}>Đồng bộ lại</button><button className="danger-button" disabled={!enabled} onClick={()=>setConfirmEnd(true)}>Kết thúc phiên</button></div></div>
    {showInvite&&state!=='ended'&&state!=='denied'&&<section className="panel stack invitation"><h2>Mời lớp tham gia</h2>{active.invite?<><div className="join-code" data-testid="join-code">{active.invite.code}</div><p className="muted small">Mã có hiệu lực đến {new Date(active.invite.expiresAt).toLocaleString('vi-VN')}.</p><button onClick={()=>void copy()}>Sao chép mã</button><span role="status" className="small">{copyStatus}</span></>:<p className="muted">Mã chỉ được trả khi tạo phiên, không thể đọc lại từ máy chủ. Nếu đã mất mã, cần bắt đầu phiên mới; chức năng cấp lại mã chưa có.</p>}<p className="muted small">QR và máy chiếu riêng thuộc Feature 004; giao diện tham gia của sinh viên thuộc F001-11.</p></section>}
    {message&&<p className="notice" role="alert">{message}</p>}
    {syncError&&<p className="error" role="alert">{syncError}</p>}
    {pending&&!busy&&state!=='ended'&&state!=='denied'&&<div className="notice row"><span>Lệnh chưa được xác nhận. Giữ nguyên mã lệnh khi thử lại.</span><button onClick={()=>void execute(pending)}>Thử lại lệnh</button></div>}
    {confirmEnd&&<section className="panel stack" role="alertdialog" aria-label="Xác nhận kết thúc phiên"><h2>Kết thúc phiên học?</h2><p>Sinh viên sẽ không thể tiếp tục lấy nội dung mới hoặc lưu ghi chú. Thao tác này không thể hoàn tác.</p><div className="actions"><button disabled={busy} onClick={()=>setConfirmEnd(false)}>Hủy</button><button className="danger-button" disabled={!enabled} onClick={stop}>Xác nhận kết thúc</button></div></section>}
    {state==='ended'?<section className="panel stack"><h2>Phiên đã kết thúc</h2><p className="muted">Nội dung phiên không còn được truy cập. Quay lại phòng để bắt đầu phiên mới.</p><button onClick={back}>Về phòng học</button></section>:state==='denied'?<section className="panel"><h2>Không có quyền truy cập phiên</h2><p>Quay lại phòng hoặc đăng nhập lại.</p></section>:data?<div className="presenter-grid">
      <section className="panel stack outline"><h2>Dàn ý</h2><p className="small muted">Riêng tư · Giảng viên</p>{data.outline.map(s=><button key={s.slideId} className="outline-button" aria-current={s.slideId===data.currentSlide.slideId?'true':undefined} disabled={!enabled||s.slideId===data.currentSlide.slideId} onClick={()=>move('jump',s.slideId)}><span>{s.ordinal}</span><span>{s.title}</span></button>)}</section>
      <div className="stack current-column"><div className="row"><h2>Slide hiện tại</h2><span className={state==='ready'?'pill live':'pill warn'}>{state==='ready'?'LIVE':'Bản gần nhất'}</span></div>
      <SlideStage key={data.currentSlide.slideId} slide={data.currentSlide} token={token} sessionId={id} ordinal={data.outline[position]?.ordinal}/>
      <div className="controls"><button disabled={!enabled||position<=0} onClick={()=>move('previous')}>‹ Trước</button><strong>Slide {position+1} / {data.outline.length}</strong><button className="primary" disabled={!enabled||position>=data.outline.length-1} onClick={()=>move('next')}>Tiếp ›</button></div>
      <section className="panel stack private"><h2>Ghi chú giảng viên <span className="pill">Riêng tư</span></h2><p className="preserve" data-testid="speaker-notes">{data.speakerNotes||'Chưa có ghi chú.'}</p></section></div>
      <div className="stack"><section className="panel stack private"><h2>Slide tiếp theo <span className="pill">Riêng tư</span></h2>{data.nextSlide?<div className="next-preview" data-testid="next-preview"><SlideStage key={data.nextSlide.slideId} slide={data.nextSlide} token={token} sessionId={id} compact/></div>:<p className="muted">Hết bài giảng.</p>}</section><section className="panel stack"><h2>Tương tác lớp</h2><p className="muted">Quiz, câu hỏi và phản hồi sẽ được kết nối ở các feature tương tác. Chưa có số liệu giả lập.</p></section></div>
    </div>:<section className="panel"><p role="status">{state==='offline'?'Chưa nhận được dữ liệu. Chọn Đồng bộ lại.':'Đang tải nội dung phiên…'}</p></section>}
  </div>;
}
function SlideStage({slide,token,sessionId,ordinal,compact=false}:{slide:Slide;token:string;sessionId:string;ordinal?:number;compact?:boolean}){
  const [assetCount,setAssetCount]=useState(4);
  const ids=slide.authorizedAssetIds.slice(0,assetCount);
  return <article className={'stage '+(compact?'compact':'')} data-testid={compact?'preview-stage':'current-stage'}><span className="stage-meta">{ordinal===undefined?'PRESENTFLOW':'SLIDE '+String(ordinal).padStart(2,'0')}</span><h3>{slide.title}</h3><p className="preserve">{slide.body}</p>
    {ids.length>0&&<div className="stage-assets">{ids.map(assetId=><Asset key={assetId} token={token} sessionId={sessionId} assetId={assetId}/>)}</div>}
    {assetCount<slide.authorizedAssetIds.length&&<button onClick={()=>setAssetCount(n=>n+4)}>Xem thêm tài nguyên ({slide.authorizedAssetIds.length-assetCount})</button>}
  </article>;
}
function Asset({token,sessionId,assetId}:{token:string;sessionId:string;assetId:string}){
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
      }catch{if(!abort.signal.aborted)setError(true);}
    })();
    return()=>{abort.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[token,sessionId,assetId]);
  if(error)return <span className="asset-status">Không tải được tài nguyên.</span>;
  if(!file)return <span className="asset-status">Đang tải tài nguyên…</span>;
  return file.image?<img src={file.url} alt="Tài nguyên slide" className="slide-image"/>:<a className="asset-download" href={file.url} download={'presentflow-'+assetId}>Tải tài liệu</a>;
}
