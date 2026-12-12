// F001-18: actual Chromium pages and Android native integration_test on
// one runner, one real API/DB/Socket.IO. No production mock or access bypass.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const {Pool}=require('../../api/node_modules/pg');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const evidence=process.env.PF_ANDROID_EVIDENCE;
const origin='http://127.0.0.1:3100';
const bridge='http://127.0.0.1:3102/coord/';
assert.equal(process.env.CI,'true');assert.equal(process.env.PF_MULTI_CLIENT,'true');
assert.equal(fixture.origin,'http://127.0.0.1:3101');
assert.equal(new URL(process.env.TEST_DATABASE_URL).pathname,'/presentflow_test');
assert.equal(new URL(process.env.TEST_DATABASE_URL).hostname,'127.0.0.1');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const waitText=(p,id,text)=>p.waitForFunction(({id,text})=>document.querySelector('[data-testid="'+id+'"]')?.textContent.includes(text),{id,text});
const stage=(p,n)=>waitText(p,'participant-stage','Slide '+n+' —');
const mini=(p,n)=>waitText(p,'mini-ordinal','Slide '+n);
const seq=(p,n)=>waitText(p,'participant-sequence','Sequence '+n);
const connected=p=>waitText(p,'participant-connection','Đã kết nối realtime');
const offline=p=>waitText(p,'participant-connection','Mất kết nối');
const releases=async(p,expected)=>assert.deepEqual(await p.locator('[data-testid="released-slides"] button').evaluateAll(nodes=>nodes.map(x=>Number(x.getAttribute('data-ordinal')))),expected);
const shot=(p,name)=>p.screenshot({path:path.join(evidence,'multi-web-'+name+'.png'),fullPage:true});
const steps=[];
function mark(id){steps.push(id);console.log('PF_MULTI_WEB_STEP: '+id);}
async function publish(name,value={ok:true}){
  const r=await fetch(bridge+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value),signal:AbortSignal.timeout(5000)});
  assert.equal(r.status,201,'barrier '+name);
}
async function wait(name,seconds=110){
  const stop=Date.now()+seconds*1000;
  do{
    const r=await fetch(bridge+name,{signal:AbortSignal.timeout(5000)});
    if(r.status===200)return r.json();assert.equal(r.status,404,'barrier '+name);await sleep(250);
  }while(Date.now()<stop);
  throw Error('barrier timed out '+name);
}
async function backend(method,route,token,body){
  const r=await fetch(fixture.origin+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)});
  return {status:r.status,data:await r.json()};
}
const route=(id,tail)=>'/v1/sessions/'+id+'/'+tail;
async function move(id,n,seq,deck){
  const r=await backend('POST',route(id,'commands'),fixture.host,{commandId:randomUUID(),expectedSequence:seq,action:'jump',slideId:deck.slides[n]});
  assert.equal(r.status,200);assert.equal(r.data.sequence,seq+1);
}
async function end(id,seq){
  const r=await backend('POST',route(id,'end'),fixture.host,{commandId:randomUUID(),expectedSequence:seq});
  assert.equal(r.status,200);assert.equal(r.data.sequence,seq+1);
}
function observe(p){
  const frames=[],errors=[];let connections=0;
  p.on('pageerror',e=>errors.push(e.name));
  p.on('websocket',ws=>{
    if(!new URL(ws.url()).pathname.startsWith('/socket.io/'))return;
    connections++;
    ws.on('framereceived',({payload})=>{
      if(typeof payload!=='string'||!payload.startsWith('42['))return;
      const [name,value]=JSON.parse(payload.slice(2));
      if(name==='session.changed'||name==='session.ended'||name==='session.ready')frames.push({name,value});
    });
  });
  return {frames,errors,connections:()=>connections};
}
async function hint(o,id,n,kind='session.changed'){
  const stop=Date.now()+10000;
  do{
    const e=o.frames.find(x=>x.name===kind&&x.value.sessionId===id&&x.value.sequence===n);
    if(e){assert.deepEqual(e.value,{sessionId:id,sequence:n,kind});return;}
    await sleep(50);
  }while(Date.now()<stop);
  throw Error('missing real socket hint sequence '+n);
}
function isolation(o,id){
  assert.ok(o.frames.every(e=>e.value.sessionId===id),'cross-session frame');
  for(const e of o.frames){
    if(e.name==='session.ready')assert.deepEqual(e.value,{sessionId:id});
    else assert.deepEqual(e.value,{sessionId:id,sequence:e.value.sequence,kind:e.name});
  }
  assert.deepEqual(o.errors,[]);
}
async function join(p,code,name){
  await p.goto(origin+'/join');
  await p.getByLabel('Mã tham gia').fill(code);
  await p.getByLabel('Tên hiển thị').fill(name);
  const pending=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/pf/v1/join'&&r.request().method()==='POST');
  await p.getByRole('button',{name:'Tham gia phiên',exact:true}).click();
  const r=await pending;assert.equal(r.status(),201);const j=await r.json();
  await connected(p);await p.getByTestId('participant-stage').waitFor();return j;
}
// The emulator's ADB reverse maps its 3101 to host 3103. This TCP proxy
// forwards the actual bytes (HTTP and WS) to the same backend as Chromium.
// Drop all established connections and refuse new ones, only for Android.
let enabled=true,accepted=0,cut=0;
const sockets=new Set();
const proxy=net.createServer(client=>{
  if(!enabled){client.destroy();return;}
  accepted++;
  const upstream=net.createConnection({host:'127.0.0.1',port:3101});
  sockets.add(client);sockets.add(upstream);
  const close=()=>{sockets.delete(client);sockets.delete(upstream);client.destroy();upstream.destroy();};
  client.on('error',close);upstream.on('error',close);
  client.on('close',close);upstream.on('close',close);
  client.pipe(upstream);upstream.pipe(client);
});
const disable=()=>{enabled=false;cut=sockets.size;for(const s of [...sockets])s.destroy();assert.ok(cut>0,'no Android transport to interrupt');};
const restore=()=>{enabled=true;};
async function main(){
  await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(3103,'127.0.0.1',resolve);});
  fs.writeFileSync(process.env.PF_MULTI_PROXY_READY,'ready\n',{mode:0o600});
  let browser;const pool=new Pool({connectionString:process.env.TEST_DATABASE_URL});
  try{
    browser=await chromium.launch({headless:true});
    const mk=async()=>{const context=await browser.newContext({viewport:{width:1280,height:900}});context.setDefaultTimeout(20000);const page=await context.newPage();return {context,page,o:observe(page)};};
    const H=await mk(),A=await mk(),B=await mk(),R=await mk();
    const host=H.page,a=A.page,b=B.page,r=R.page;
    // The original native E2E runs first, then starts a fresh Workshop via UI.
    const native=await wait('native-room',600);
    const wid=native.id;
    await host.goto(origin);await host.getByLabel('Access token').fill(fixture.host);
    await host.getByRole('button',{name:'Kết nối người trình bày'}).click();
    await host.getByRole('button',{name:'Lớp SE01'}).click();
    await host.getByLabel('Chọn bản bài trình chiếu').selectOption(fixture.deck.revision);
    const startResponse=host.waitForResponse(x=>new URL(x.url()).pathname==='/api/pf/v1/rooms/'+fixture.deck.room+'/sessions'&&x.request().method()==='POST');
    await host.getByRole('button',{name:'Bắt đầu trình chiếu'}).click();
    const started=await startResponse;assert.equal(started.status(),201);const aid=(await started.json()).sessionId;
    assert.notEqual(aid,wid);
    await host.getByTestId('current-stage').waitFor();
    await host.getByRole('button',{name:'Mời tham gia'}).click();
    const code=(await host.getByTestId('join-code').textContent()).trim();assert.match(code,/^[A-HJ-NP-Z2-9]{12}$/);
    await host.getByRole('button',{name:'Mời tham gia'}).click();
    const [ja,jb,jr]=await Promise.all([join(a,code,'Cross web education'),join(b,native.code,'Cross web workshop'),join(r,native.code,'Cross web reviewer')]);
    assert.equal(ja.sessionId,aid);assert.equal(jb.sessionId,wid);assert.equal(jr.sessionId,wid);
    await Promise.all([stage(a,1),stage(b,1),stage(r,1)]);
    const before=await pool.query("SELECT room_id,state FROM sessions WHERE id=ANY($1::uuid[])",[[aid,wid]]);
    assert.equal(before.rowCount,2);assert.equal(new Set(before.rows.map(x=>x.room_id)).size,2);assert.ok(before.rows.every(x=>x.state==='live'));
    mark('MC-01');await publish('browser-ready',{id:aid,code});
    await wait('native-workshop-moved');
    await Promise.all([hint(B.o,wid,1),hint(R.o,wid,1),stage(b,7),stage(r,7),seq(b,1),seq(r,1)]);
    await stage(a,1);await seq(a,0);await releases(a,[1]);await releases(b,[1,7]);
    isolation(A.o,aid);isolation(B.o,wid);isolation(R.o,wid);
    await shot(b,'01-workshop-native-command');mark('MC-02');
    await publish('workshop-observed');await wait('native-joined');
    await host.getByRole('button',{name:'Tiếp ›'}).click();
    await hint(A.o,aid,1);await stage(a,2);await seq(a,1);
    await a.getByRole('button',{name:'Xem lại slide 1',exact:true}).click();await stage(a,1);await mini(a,2);
    await r.getByRole('button',{name:'Xem lại slide 1',exact:true}).click();await stage(r,1);await mini(r,7);
    await shot(a,'02-education-review');await publish('education-advanced');
    await wait('native-review');mark('MC-03');
    const noteRoute=route(aid,'slides/'+fixture.deck.slides[0]+'/note');
    assert.deepEqual((await backend('GET',noteRoute,ja.token)).data,{body:'',version:0});
    async function nativeNote(){
      const q=await pool.query("SELECT n.body,n.version FROM notes n JOIN memberships m ON m.id=n.membership_id WHERE n.session_id=$1 AND n.slide_id=$2 AND m.display_name=$3",[aid,fixture.deck.slides[0],'Cross native attendee']);
      assert.equal(q.rowCount,1);return q.rows[0];
    }
    assert.deepEqual(await nativeNote(),{body:'Cross native baseline',version:1});
    assert.equal((await backend('GET',route(wid,'snapshot'),ja.token)).status,404);
    assert.equal((await backend('GET',route(aid,'snapshot'),jb.token)).status,404);
    mark('MC-04');
    const webConnections=R.o.connections(),nativeAccepted=accepted;
    disable();await R.context.setOffline(true);await offline(r);
    await publish('offline-ready');await wait('native-draft');
    await seq(r,1);await stage(r,1);await mini(r,7);
    assert.deepEqual(await nativeNote(),{body:'Cross native baseline',version:1});
    await shot(r,'03-workshop-offline-review');mark('MC-05');
    // Both rooms advance independently while one participant in each room is
    // offline. The online witnesses receive actual socket hints.
    await host.getByRole('button',{name:/7 Slide 7/}).click();
    await hint(A.o,aid,2);await seq(a,2);await mini(a,7);
    await move(wid,1,1,fixture.notesDeck);await hint(B.o,wid,2);await stage(b,2);
    // Web presenter UI stays authoritative for A; no direct state mutation.
    await host.getByRole('button',{name:/2 Slide 2/}).click();
    await hint(A.o,aid,3);await seq(a,3);await mini(a,2);
    await move(wid,0,2,fixture.notesDeck);await hint(B.o,wid,3);await stage(b,1);
    await host.getByRole('button',{name:/7 Slide 7/}).click();
    await hint(A.o,aid,4);await seq(a,4);await mini(a,7);await stage(a,1);
    await seq(b,3);await seq(r,1);await stage(r,1);
    assert.equal(R.o.frames.some(e=>e.value.sequence===2||e.value.sequence===3),false);
    assert.deepEqual(await nativeNote(),{body:'Cross native baseline',version:1});
    assert.equal(await a.getByRole('button',{name:'Xem lại slide 3',exact:true}).count(),0);
    await releases(a,[1,2,7]);await releases(b,[1,2,7]);
    isolation(A.o,aid);isolation(B.o,wid);isolation(R.o,wid);mark('MC-06');
    restore();await R.context.setOffline(false);await publish('online-ready');
    await connected(r);await seq(r,3);await stage(r,1);await mini(r,1);
    assert.ok(R.o.connections()>webConnections,'browser opened a new actual websocket');
    assert.equal(await r.getByTestId('participant-mode').textContent(),'Xem lại độc lập');
    await releases(r,[1,2,7]);await shot(r,'04-workshop-reconnected-review');
    await wait('native-recovered');assert.ok(accepted>nativeAccepted,'Android TCP reconnected');
    assert.deepEqual(await nativeNote(),{body:'Cross native offline draft',version:2});
    assert.deepEqual((await backend('GET',noteRoute,ja.token)).data,{body:'',version:0});
    mark('MC-07');
    const L=await mk(),late=await join(L.page,code,'Cross late participant');
    assert.equal(late.sessionId,aid);await stage(L.page,7);await seq(L.page,4);await releases(L.page,[1,2,7]);
    assert.equal(await L.page.getByRole('button',{name:'Xem lại slide 3',exact:true}).count(),0);
    assert.equal((await backend('GET',route(aid,'slides/'+fixture.deck.slides[2]),late.token)).status,404);
    assert.ok(!(await L.page.locator('body').textContent()).includes('PRIVATE_NOTES'));
    assert.ok(!(await L.page.locator('body').textContent()).includes('Cross native'));
    await shot(L.page,'05-education-late-join');mark('MC-08');
    await host.getByRole('button',{name:'Kết thúc phiên',exact:true}).click();
    await host.getByRole('button',{name:'Xác nhận kết thúc'}).click();
    for(const p of [a,L.page]){await p.getByTestId('participant-terminal').waitFor();assert.equal(await p.getByTestId('participant-stage').count(),0);}
    await hint(A.o,aid,5,'session.ended');await publish('education-ended');await wait('native-ended');
    await move(wid,3,3,fixture.notesDeck);await hint(B.o,wid,4);await hint(R.o,wid,4);await stage(b,7);await mini(r,7);
    await seq(b,4);await connected(b);await shot(b,'06-workshop-still-live');
    await end(wid,4);
    for(const p of [b,r]){await p.getByTestId('participant-terminal').waitFor();assert.equal(await p.getByTestId('participant-stage').count(),0);}
    await hint(B.o,wid,5,'session.ended');
    for(const [o,id] of [[A.o,aid],[B.o,wid],[R.o,wid],[L.o,aid]])isolation(o,id);
    assert.deepEqual(H.o.errors,[]);
    const final=await pool.query("SELECT state,sequence FROM sessions WHERE id=ANY($1::uuid[])",[[aid,wid]]);
    assert.equal(final.rowCount,2);assert.ok(final.rows.every(x=>x.state==='ended'&&Number(x.sequence)===5));
    mark('MC-09');
    fs.writeFileSync(path.join(evidence,'multi-web-result.json'),JSON.stringify({status:'PASS',checkout:process.env.PF_CHECKOUT_SHA,profile:process.env.PF_DEVICE_PROFILE,cases:steps,rooms:2,webParticipantContexts:4,webPresenterContexts:1,nativeClient:1,nativeInterruptedSockets:cut,nativeNewTcpConnections:accepted-nativeAccepted,webReconnected:true,missedSequences:{education:[2,3,4],workshop:[2,3]},offlineDraftVersion:2},null,2)+'\n');
    await publish('browser-finished');console.log('PF_MULTI_WEB_PASS: actual concurrent rooms, isolation, event gap, reconnect, late join and terminal');
    if(process.env.PF_NATIVE_AUTHORING_CI==='true'){
      await wait('authoring-offline',240);
      enabled=false;for(const s of [...sockets])s.destroy();
      // Keep host API and handoff alive; Android proxy alone rejects requests.
      assert.equal((await fetch(fixture.origin+'/readyz')).status,200);
      console.log('PF_NATIVE_AUTHOR_PROXY_OFFLINE');
      await publish('authoring-offline-ready');
      await wait('authoring-offline-retained',90);
      restore();console.log('PF_NATIVE_AUTHOR_PROXY_ONLINE');
      await publish('authoring-online-ready');
      await wait('authoring-finished',240);
      console.log('PF_NATIVE_AUTHOR_PROXY_PASS');
    }
  }finally{
    restore();for(const s of [...sockets])s.destroy();
    await new Promise(resolve=>proxy.close(resolve));try{if(browser)await browser.close();}finally{await pool.end();}
  }
}
main().catch(e=>{console.error('PF_MULTI_WEB_FAIL: '+e.name+' '+String(e.message).replace(/pfg1_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[REDACTED]').slice(0,2000));process.exitCode=1;});
