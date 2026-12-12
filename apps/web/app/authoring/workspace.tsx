'use client';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {ApiError,denied,explain,type Room} from '../api';
import {ImportReview} from './pptx-review';
import {pptxEnabled} from './pptx-model';
import {acknowledge,approveDraft,cloneDraft,createDraft,deleteDraft,dirty,fresh,getDraft,limits,listDrafts,move,newSlide,pasteSlides,putDraft,rebase,scalarLength,valid,validTitle,type Draft,type LocalSlide,type Model,type Summary,type Template} from './model';

const labels:Record<Template,string>={title:'Tiêu đề',content:'Nội dung',quiz:'Quiz placeholder'};
const message=(e:unknown)=>{
  const code=e instanceof ApiError?e.code:'';
  const messages:Record<string,string>={STALE_DRAFT:'Xung đột phiên bản. Bản máy chủ đã thay đổi.',REVISION_APPROVED:'Revision đã được duyệt ở nơi khác.',DRAFT_UNSUPPORTED_ASSETS:'Bản này có tài nguyên đính kèm; chưa hỗ trợ sửa hoặc xóa.',CLONE_UNSUPPORTED_ASSETS:'Chưa hỗ trợ clone revision có tài nguyên.',INVALID_TRANSITION:'Cần lưu nội dung hợp lệ trước khi duyệt.',VERSION_EXHAUSTED:'Đã đạt giới hạn phiên bản.',PAYLOAD_TOO_LARGE:'Dữ liệu vượt giới hạn request.',IMPORT_PENDING:'Còn bản import chờ review. Mở Nhập PPTX để áp dụng hoặc hủy.'};
  return messages[code]??explain(e);
};
const uncertain=(e:unknown)=>!(e instanceof ApiError)||e.status>=500;
const sameRevision=(a:Draft,b:Draft)=>a.revisionId===b.revisionId&&a.deckId===b.deckId&&a.roomId===b.roomId&&a.revision===b.revision;
type Props={token:string;room:Room;onExit:()=>void;onLogout:()=>void};

export function AuthoringWorkspace({token,room,onExit,onLogout}:Props){
  const [items,setItems]=useState<Summary[]>([]);
  const [cursor,setCursor]=useState<string|null>(null);
  const [title,setTitle]=useState('');
  const [opened,setOpened]=useState<Draft|null>(null);
  const [busy,setBusy]=useState(false);
  const [ready,setReady]=useState(false);
  const [error,setError]=useState('');
  const alive=useRef(true),lock=useRef(false);
  const load=useCallback(async(after:string|null=null)=>{
    if(lock.current)return;
    lock.current=true;setBusy(true);setError('');
    try{
      const p=await listDrafts(token,room.roomId,after);
      if(!alive.current)return;
      setItems(old=>after?[...old,...p.revisions.filter(r=>!old.some(o=>o.revisionId===r.revisionId))]:p.revisions);
      setCursor(p.nextCursor);setReady(true);
    }catch(e){if(alive.current){setError(message(e));if(denied(e)){setItems([]);setCursor(null);setReady(false);}}}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  },[token,room.roomId]);
  useEffect(()=>{alive.current=true;void load();return()=>{alive.current=false;};},[load]);
  async function open(id:string){
    if(lock.current)return;lock.current=true;setBusy(true);setError('');
    try{const d=await getDraft(token,room.roomId,id);if(alive.current)setOpened(d);}
    catch(e){if(alive.current)setError(message(e));}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  async function create(e:FormEvent){
    e.preventDefault();if(lock.current||!ready||!validTitle(title))return;
    lock.current=true;setBusy(true);setError('');
    try{const d=await createDraft(token,room.roomId,title);if(alive.current){setOpened(d);setTitle('');}}
    catch(e){if(alive.current){setError(message(e)+(uncertain(e)?' Hãy tải lại danh sách trước khi tạo lại.':''));if(uncertain(e)||denied(e))setReady(false);}}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  }
  function back(){setOpened(null);void load();}
  if(opened)return <DraftEditor key={opened.revisionId} token={token} initial={opened} room={room} onBack={back} onClone={setOpened} onLogout={onLogout}/>;
  return <main id="main" className="authoring-shell stack">
    <header className="authoring-top"><div><p className="eyebrow">PRESENTFLOW · FOCUS PRESENTATION</p><h1>Soạn bài trình chiếu</h1><p className="muted">{room.name}</p></div><div className="authoring-actions"><button disabled={busy} onClick={()=>{if(!title||window.confirm('Rời trang và bỏ tiêu đề chưa tạo?'))onExit();}}>‹ Quay lại phòng</button><button disabled={busy} onClick={onLogout}>Đăng xuất</button></div></header>
    {error&&<p role="alert" className="error">{error}</p>}
    <section className="panel stack"><h2>Tạo bản nháp</h2><form onSubmit={create} className="stack">
      <label htmlFor="authoring-new-title">Tên bài trình chiếu mới</label><input id="authoring-new-title" value={title} onChange={e=>setTitle(e.target.value)} placeholder="Ví dụ: Product Roadmap Workshop" required/>
      <p className="small muted">{scalarLength(title)}/200 ký tự · Tạo thủ công hoặc dán nội dung trong editor.</p>
      <button className="primary" disabled={busy||!ready||!validTitle(title)}>Tạo bản nháp</button>
    </form><div className="authoring-sources"><span>Thủ công / Dán văn bản</span><span className="muted">AI tạo slide — chưa khả dụng</span><span className="muted">{pptxEnabled?'Nhập PPTX từ editor':'PPTX import — chưa khả dụng'}</span></div></section>
    <section className="panel stack"><div className="authoring-top"><h2>Revision trong phòng</h2><button disabled={busy} onClick={()=>void load()}>Tải lại revision</button></div>
      {busy&&<p role="status">Đang tải dữ liệu…</p>}
      {!busy&&ready&&!items.length&&<p className="muted">Chưa có bản soạn thảo. Tạo bản nháp để bắt đầu.</p>}
      {items.map(d=><div className="authoring-list-row" key={d.revisionId}><div><strong>{d.title}</strong><p className="muted small">Revision {d.revision} · v{d.draftVersion} · {d.slideCount} slide · {d.approvedAt?'Đã duyệt':'Bản nháp'}</p></div><button disabled={busy||!ready} aria-label={'Mở '+d.title+' revision '+d.revision} onClick={()=>void open(d.revisionId)}>Mở</button></div>)}
      {cursor&&<button disabled={busy||!ready} onClick={()=>void load(cursor)}>Tải thêm revision</button>}
      <p className="small muted">Chỉ hiển thị revision soạn thảo mới. Bài trình chiếu legacy vẫn có trong workspace phòng.</p>
    </section>
  </main>;
}

type Phase='ready'|'saving'|'checking'|'paused'|'manual'|'conflict'|'denied'|'action';
function DraftEditor({token,room,initial,onBack,onClone,onLogout}:{token:string;room:Room;initial:Draft;onBack:()=>void;onClone:(d:Draft)=>void;onLogout:()=>void}){
  const [model,setModel]=useState(()=>fresh(initial));
  const latest=useRef(model),lock=useRef(false),alive=useRef(true);
  const [selected,setSelected]=useState(initial.slides[0]?.slideId??'');
  const [phase,renderPhase]=useState<Phase>('ready');
  const phaseRef=useRef<Phase>('ready');
  const setPhase=useCallback((p:Phase)=>{phaseRef.current=p;renderPhase(p);},[]);
  const [online,setOnline]=useState(typeof navigator==='undefined'||navigator.onLine);
  const [error,setError]=useState('');
  const [remote,setRemote]=useState<Draft|null>(null);
  const [paste,setPaste]=useState('');
  const [pasteError,setPasteError]=useState('');
  const [confirm,setConfirm]=useState<'approve'|'delete'|null>(null);
  const [mustCatalog,setMustCatalog]=useState(false);
  const [importOpen,setImportOpen]=useState(false);
  const unsaved=dirty(model),approved=!!model.base.approvedAt;
  const busy=phase==='saving'||phase==='checking'||phase==='action';
  const canEdit=!approved&&phase!=='denied'&&phase!=='action'&&!confirm&&!mustCatalog;
  const validContent=valid(model.title,model.slides);
  const canSave=unsaved&&online&&validContent&&(phase==='ready'||phase==='manual')&&!confirm&&!mustCatalog;
  const canApprove=!approved&&!unsaved&&online&&validContent&&phase==='ready'&&!paste.trim()&&!confirm&&!mustCatalog;
  const index=model.slides.findIndex(s=>s.key===selected);
  const current=model.slides[index]??model.slides[0];
  const activeIndex=current?model.slides.indexOf(current):-1;
  const change=useCallback((next:Model)=>{latest.current=next;setModel(next);},[]);
  function edit(patch:Partial<Pick<Model,'title'|'slides'>>){
    if(!canEdit)return;const m=latest.current;change({...m,...patch,epoch:m.epoch+1});
  }
  function editSlide(key:string,patch:Partial<LocalSlide>){edit({slides:latest.current.slides.map(s=>s.key===key?{...s,...patch}:s)});}
  function reset(d:Draft){change(fresh(d));setSelected(d.slides[0]?.slideId??'');setRemote(null);setPhase('ready');setError('');setConfirm(null);setPaste('');setMustCatalog(false);}
  useEffect(()=>{
    alive.current=true;
    const sync=()=>setOnline(navigator.onLine);
    window.addEventListener('online',sync);window.addEventListener('offline',sync);
    return()=>{alive.current=false;window.removeEventListener('online',sync);window.removeEventListener('offline',sync);};
  },[]);
  useEffect(()=>{
    if(!unsaved&&!paste.trim()&&!busy&&!mustCatalog)return;
    const handler=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};
    window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler);
  },[unsaved,paste,busy,mustCatalog]);
  const fail=useCallback((e:unknown)=>{
    if(!alive.current)return;
    setError(message(e)+(uncertain(e)?' Chưa rõ máy chủ đã lưu hay chưa. Kiểm tra phiên bản trước khi thử lại.':''));
    setPhase(denied(e)?'denied':'paused');
    setConfirm(null);
  },[setPhase]);
  const save=useCallback(async()=>{
    const sent=latest.current;
    if(lock.current||!['ready','manual'].includes(phaseRef.current)||!navigator.onLine||!dirty(sent)||sent.base.approvedAt||!valid(sent.title,sent.slides))return;
    lock.current=true;setPhase('saving');setError('');
    try{
      const d=await putDraft(token,sent);if(!alive.current)return;
      change(acknowledge(sent,latest.current,d));setPhase('ready');
    }catch(e){fail(e);}
    finally{lock.current=false;}
  },[token,change,fail,setPhase]);
  useEffect(()=>{
    if(!canSave||phase!=='ready')return;
    const timer=window.setTimeout(()=>void save(),900);
    return()=>window.clearTimeout(timer);
  },[canSave,phase,model.epoch,save]);
  async function checkServer(){
    if(lock.current||!online||mustCatalog)return;
    lock.current=true;setPhase('checking');setError('');
    try{
      const m=latest.current,d=await getDraft(token,room.roomId,m.base.revisionId);
      if(!alive.current)return;
      if(!sameRevision(d,m.base)||d.draftVersion<m.base.draftVersion)throw new ApiError(503,'INVALID_RESPONSE');
      if(dirty(latest.current)&&(d.draftVersion!==m.base.draftVersion||d.approvedAt!==m.base.approvedAt)){
        setRemote(d);setPhase('conflict');setError('Xung đột phiên bản. So sánh bản nháp của bạn với bản máy chủ.');
      }else if(dirty(latest.current)){
        setRemote(null);setPhase('manual');setError('Đã kiểm tra phiên bản. Bấm Lưu nháp để thử lại.');
      }else reset(d);
    }catch(e){fail(e);}
    finally{lock.current=false;}
  }
  function chooseRemote(){
    if(!remote||lock.current||!window.confirm('Bỏ thay đổi local và dùng bản máy chủ?'))return;
    reset(remote);
  }
  function keepLocal(){
    if(!remote||remote.approvedAt||lock.current||!window.confirm('Giữ toàn bộ nội dung local trên phiên bản máy chủ mới? Các thay đổi khác trên máy chủ có thể bị thay thế khi bạn lưu.'))return;
    try{change(rebase(latest.current,remote));setRemote(null);setPhase('manual');setError('Đã chọn nội dung local. Kiểm tra lại rồi bấm Lưu nháp.');}
    catch(e){fail(e);}
  }
  async function action(kind:'approve'|'clone'|'delete'){
    const m=latest.current;
    if(lock.current||!online||dirty(m)||paste.trim()||phase!=='ready')return;
    if(kind==='approve'&&(m.base.approvedAt||!valid(m.title,m.slides)))return;
    if(kind==='clone'&&!m.base.approvedAt)return;
    if(kind==='delete'&&m.base.approvedAt)return;
    lock.current=true;setPhase('action');setConfirm(null);setError('');
    try{
      if(kind==='delete'){await deleteDraft(token,m);if(alive.current)onBack();}
      else if(kind==='clone'){const d=await cloneDraft(token,m);if(alive.current)onClone(d);}
      else{const d=await approveDraft(token,m);if(alive.current)reset(d);}
    }catch(e){if(alive.current&&uncertain(e)&&(kind==='clone'||kind==='delete')){setMustCatalog(true);setError(message(e)+' Hãy quay lại và tải danh sách để kiểm tra kết quả trước khi thao tác lại.');setPhase('paused');}else fail(e);}
    finally{lock.current=false;}
  }
  function leave(to:()=>void){
    if(lock.current)return;
    if((dirty(latest.current)||paste.trim())&&!window.confirm('Thay đổi chưa lưu chỉ nằm trong bộ nhớ tab. Rời editor và bỏ chúng?'))return;
    to();
  }
  function add(){
    if(!canEdit||latest.current.slides.length>=limits.slides)return;
    const s=newSlide('Slide mới','',latest.current.slides.length?'content':'title');
    edit({slides:[...latest.current.slides,s]});setSelected(s.key);
  }
  function applyPaste(){
    if(!canEdit)return;
    try{
      const rows=pasteSlides(paste);
      if(rows.length+latest.current.slides.length>limits.slides)throw Error('Tổng số slide vượt 60.');
      edit({slides:[...latest.current.slides,...rows]});setSelected(rows[0]!.key);setPaste('');setPasteError('');
    }catch(e){setPasteError(e instanceof Error?e.message:'Nội dung dán không hợp lệ.');}
  }
  if(importOpen)return <ImportReview token={token} initial={model.base}
    onClose={()=>{setImportOpen(false);lock.current=false;setPhase('ready');void checkServer();}}
    onApplied={d=>{lock.current=false;setImportOpen(false);reset(d);}}
    onDenied={()=>{lock.current=false;setImportOpen(false);setPhase('denied');setError('Không thể truy cập bản import.');}}/>;
  const status=approved?'Đã duyệt · bất biến':!online?'Offline · chỉ giữ local':phase==='saving'?'Đang lưu…':phase==='checking'?'Đang kiểm tra phiên bản…':phase==='action'?'Đang thực hiện…':phase==='conflict'?'Xung đột phiên bản':phase==='paused'?'Tạm dừng lưu':phase==='manual'?'Cần lưu thủ công':unsaved?'Chưa lưu':'Đã lưu';
  if(phase==='denied')return <main className="authoring-shell stack" id="main"><h1>Không thể truy cập bản nháp</h1><p role="alert" className="error">{error}</p><button onClick={onBack}>‹ Về danh sách bản nháp</button><button onClick={onLogout}>Đăng xuất</button></main>;
  return <main className="authoring-shell stack" id="main">
    <header className="authoring-top"><div><p className="eyebrow">PRESENTFLOW · {room.name}</p><h1>Slide Editor</h1><p data-testid="authoring-status" data-version={model.base.draftVersion} data-dirty={String(unsaved)} role="status" className="muted">Revision {model.base.revision} · v{model.base.draftVersion} · {status}</p></div><div className="authoring-actions">
      <button disabled={busy} onClick={()=>leave(onBack)}>‹ Về danh sách bản nháp</button><button disabled={busy} onClick={()=>leave(onLogout)}>Đăng xuất</button>
    </div></header>
    <section className="panel stack">
      <label htmlFor="deck-title">Tên bài trình chiếu</label><input id="deck-title" value={model.title} disabled={!canEdit} onChange={e=>edit({title:e.target.value})}/>
      <div className="authoring-top"><p className="small muted">{model.slides.length}/60 slide · Autosave sau 900ms khi hợp lệ</p><div className="authoring-actions">
        {!approved&&<button disabled={!canSave} onClick={()=>void save()}>Lưu nháp</button>}
        {approved?<button className="primary" disabled={busy||!online||phase!=='ready'||mustCatalog} onClick={()=>void action('clone')}>Clone thành bản nháp</button>:<button className="primary" disabled={!canApprove} onClick={()=>setConfirm('approve')}>Duyệt revision</button>}
      </div></div>
      {!validContent&&!approved&&<p className="notice">Cần 1–60 slide; tiêu đề không rỗng và tối đa 200 ký tự; nội dung/ghi chú tối đa 8.000 ký tự mỗi slide.</p>}
      {error&&<p role="alert" className="error">{error}</p>}
      {phase==='paused'&&!mustCatalog&&<button disabled={!online||busy} onClick={()=>void checkServer()}>Kiểm tra bản máy chủ</button>}
      {mustCatalog&&<button onClick={()=>leave(onBack)}>Tải lại danh sách để kiểm tra</button>}
      {confirm&&<section role="alertdialog" aria-labelledby="author-confirm-title" className="authoring-confirm stack"><h2 id="author-confirm-title">{confirm==='approve'?'Xác nhận duyệt revision':'Xác nhận xóa bản nháp'}</h2><p>{confirm==='approve'?'Duyệt '+model.slides.length+' slide đã lưu ở v'+model.base.draftVersion+'. Revision trở thành bất biến. Thao tác này không bắt đầu phiên live.':'Xóa bản nháp v'+model.base.draftVersion+'; không xóa revision đã duyệt hoặc phòng.'}</p><div className="authoring-actions"><button onClick={()=>setConfirm(null)}>Hủy</button><button className={confirm==='delete'?'danger-button':'primary'} disabled={!online} onClick={()=>void action(confirm)}>{confirm==='approve'?'Xác nhận duyệt':'Xác nhận xóa'}</button></div></section>}
    </section>
    {remote&&phase==='conflict'&&<section className="panel stack authoring-conflict" data-testid="authoring-conflict"><h2>So sánh phiên bản</h2><p>Local v{model.base.draftVersion} · Máy chủ v{remote.draftVersion}{remote.approvedAt?' · Đã duyệt':''}. Không tự ghi đè.</p><div className="authoring-compare"><RevisionText title="Nội dung local" name={model.title} slides={model.slides}/><RevisionText title="Nội dung máy chủ" name={remote.title} slides={remote.slides}/></div><div className="authoring-actions"><button onClick={chooseRemote}>Dùng bản máy chủ</button><button disabled={!!remote.approvedAt} onClick={keepLocal}>Giữ nội dung local</button></div>{remote.approvedAt&&<p className="small muted">Revision đã duyệt không thể ghi đè. Sao chép phần nội dung cần giữ trước khi dùng bản máy chủ.</p>}</section>}
    <div className="authoring-grid">
      <section className="panel stack authoring-outline"><div className="authoring-top"><h2>Slides</h2><span className="pill">{model.slides.length}</span></div>
        <div className="authoring-slide-list">{model.slides.map((s,i)=><button key={s.key} aria-pressed={current?.key===s.key} aria-label={'Slide '+(i+1)+': '+s.title} onClick={()=>setSelected(s.key)}><span className="authoring-thumb">{i+1}</span><span>{s.title||'Chưa có tiêu đề'}<small>{labels[s.template]}</small></span></button>)}</div>
        <button disabled={!canEdit||model.slides.length>=60} onClick={add}>+ Thêm slide</button>
        <div className="authoring-actions"><button disabled={!canEdit||activeIndex<=0} onClick={()=>edit({slides:move(model.slides,activeIndex,-1)})}>Lên</button><button disabled={!canEdit||activeIndex<0||activeIndex===model.slides.length-1} onClick={()=>edit({slides:move(model.slides,activeIndex,1)})}>Xuống</button></div>
        <button className="danger-button" disabled={!canEdit||!current||model.slides.length<=1} onClick={()=>{if(!current||!window.confirm('Xóa slide đang chọn?'))return;const rows=model.slides.filter(s=>s.key!==current.key);edit({slides:rows});setSelected(rows[Math.max(0,activeIndex-1)]?.key??'');}}>Xóa slide</button>
      </section>
      <section className="panel stack authoring-canvas"><div className="authoring-top"><h2>Preview 16:9</h2>{current&&<span className="pill">{labels[current.template]}</span>}</div>
        {current?<><div data-testid="authoring-preview" className={'authoring-stage template-'+current.template}><span className="authoring-stage-label">{current.template==='quiz'?'QUIZ · PLACEHOLDER':'PRESENTFLOW'}</span><h3>{current.title||'Slide chưa có tiêu đề'}</h3><div className="authoring-stage-body">{current.body}</div>{current.template==='quiz'&&<small>Chưa có câu hỏi/đáp án tương tác.</small>}</div>
          <label htmlFor="slide-title">Tiêu đề slide</label><input id="slide-title" value={current.title} disabled={!canEdit} onChange={e=>editSlide(current.key,{title:e.target.value})}/>
          <label htmlFor="slide-body">Nội dung slide</label><textarea id="slide-body" rows={6} value={current.body} disabled={!canEdit} onChange={e=>editSlide(current.key,{body:e.target.value})}/>
          <p className="small muted">{scalarLength(current.body)}/8.000 ký tự</p>
        </>:<div className="authoring-empty"><p>Chưa có slide. Thêm slide hoặc dán nội dung để bắt đầu.</p></div>}
      </section>
      <aside className="panel stack authoring-inspector"><h2>Thuộc tính & ghi chú</h2>
        {current&&<><label htmlFor="slide-template">Template</label><select id="slide-template" value={current.template} disabled={!canEdit} onChange={e=>editSlide(current.key,{template:e.target.value as Template})}>{Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select>
          <label htmlFor="slide-notes">Speaker notes · Riêng tư</label><textarea id="slide-notes" rows={5} value={current.speakerNotes} disabled={!canEdit} onChange={e=>editSlide(current.key,{speakerNotes:e.target.value})}/><p className="small muted">{scalarLength(current.speakerNotes)}/8.000 ký tự</p></>}
        {!approved&&<><div className="line"/><h2>Dán nội dung</h2><label htmlFor="authoring-paste">Văn bản (mỗi slide cách nhau bằng --- trên một dòng)</label><textarea id="authoring-paste" rows={5} value={paste} disabled={!canEdit} onChange={e=>{setPaste(e.target.value);setPasteError('');}} placeholder={'Tiêu đề\nNội dung\n---\nTiêu đề tiếp theo'}/><p className="muted small">{scalarLength(paste)}/40.000 ký tự</p>{pasteError&&<p role="alert" className="error">{pasteError}</p>}<button disabled={!canEdit||!paste.trim()} onClick={applyPaste}>Thêm slide từ văn bản</button></>}
        <div className="line"/><h2>AI & nhập PPTX</h2><p className="muted small">AI chưa khả dụng. {pptxEnabled?'PPTX nhập văn bản và notes riêng tư.':'PPTX chưa khả dụng.'}</p>
        {pptxEnabled&&!approved&&<button data-testid="open-pptx-import" disabled={busy||unsaved||!online||phase!=='ready'||!!paste.trim()||!!confirm||mustCatalog} onClick={()=>{if(lock.current)return;lock.current=true;setPhase('action');setImportOpen(true);}}>Nhập PPTX</button>}
        {!approved&&<button className="danger-button" disabled={busy||unsaved||!online||phase!=='ready'||!!paste.trim()||!!confirm} onClick={()=>setConfirm('delete')}>Xóa bản nháp</button>}
      </aside>
    </div>
    <p className="small muted">Nội dung chưa lưu chỉ nằm trong bộ nhớ tab. Không khôi phục sau khi đóng tab hoặc tải lại trang. Preview là text template, không phải PowerPoint renderer.</p>
  </main>;
}
function RevisionText({title,name,slides}:{title:string;name:string;slides:{title:string;body:string;speakerNotes:string;template:Template}[]}){
  return <section className="authoring-version stack"><h3>{title}</h3><strong>{name}</strong>{slides.map((s,i)=><div className="stack" key={i}><strong>{i+1}. {s.title} · {labels[s.template]}</strong><p>{s.body}</p><small>Ghi chú: {s.speakerNotes}</small></div>)}</section>;
}
