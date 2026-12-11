// Browser production E2E. Real Fastify/PostgreSQL/Socket.IO, separate browser
// contexts, explicit fault injection only for a delayed genuine HTTP response.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const {Pool}=require('../../api/node_modules/pg');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const origin='http://127.0.0.1:3100';
const evidence=process.env.PF_PARTICIPANT_EVIDENCE||'evidence-participant';
fs.mkdirSync(evidence,{recursive:true});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const waitText=(page,testId,text)=>page.waitForFunction(({testId,text})=>document.querySelector('[data-testid="'+testId+'"]')?.textContent.includes(text),{testId,text});
const sequence=(p,n)=>waitText(p,'participant-sequence','Sequence '+n);
const connected=p=>waitText(p,'participant-connection','Đã kết nối realtime');
const stage=(p,n)=>waitText(p,'participant-stage','Slide '+n+' —');
const mini=(p,n)=>waitText(p,'participant-mini','Slide '+n+' —');
const shot=(p,n)=>p.screenshot({path:evidence+'/'+n+'.png',fullPage:true});
const release=async(p,ordinals)=>assert.deepEqual(await p.locator('[data-testid="released-slides"] button').evaluateAll(nodes=>nodes.map(x=>Number(x.getAttribute('data-ordinal')))),ordinals);
async function backend(method,path,token,body){
  const r=await fetch(fixture.origin+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:await r.json()};
}
async function start(room,revision,token){
  const r=await backend('POST','/v1/rooms/'+room+'/sessions',token,{deckRevisionId:revision});
  assert.equal(r.status,201);return r.data;
}
async function command(id,token,seq,slideId){
  const r=await backend('POST','/v1/sessions/'+id+'/commands',token,{commandId:randomUUID(),expectedSequence:seq,action:'jump',slideId});
  assert.equal(r.status,200);assert.equal(r.data.sequence,seq+1);
}
function observe(p){
  const frames=[],paths=[],errors=[];let connections=0;
  p.on('pageerror',e=>errors.push(e.message));
  p.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/pf/'))paths.push(u.pathname);});
  p.on('websocket',ws=>{
    if(!new URL(ws.url()).pathname.startsWith('/socket.io/'))return;
    connections++;
    ws.on('framereceived',({payload})=>{
      if(typeof payload!=='string'||!payload.startsWith('42['))return;
      try{const [name,value]=JSON.parse(payload.slice(2));if(name==='session.changed'||name==='session.ended'||name==='session.ready')frames.push({name,value});}catch{}
    });
  });
  return {frames,paths,errors,connections:()=>connections};
}
async function join(p,code,name){
  await p.goto(origin+'/join');
  await p.getByLabel('Mã tham gia').fill(code);
  await p.getByLabel('Tên hiển thị').fill(name);
  const pending=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/pf/v1/join'&&r.request().method()==='POST');
  await p.getByRole('button',{name:'Tham gia phiên',exact:true}).click();
  const r=await pending;assert.equal(r.status(),201);
  const joined=await r.json();assert.equal(joined.role,'participant');
  await connected(p);await p.getByTestId('participant-stage').waitFor();
  return joined;
}
async function hint(o,id,n,kind='session.changed'){
  const until=Date.now()+8000;
  while(Date.now()<until){
    const e=o.frames.find(x=>x.name===kind&&x.value.sessionId===id&&x.value.sequence===n);
    if(e){assert.deepEqual(e.value,{sessionId:id,sequence:n,kind});return;}
    await sleep(25);
  }
  throw Error('Missing real Socket.IO hint sequence '+n);
}
(async()=>{
  const browser=await chromium.launch({headless:true});
  const dbUrl=process.env.TEST_DATABASE_URL;
  assert.ok(process.env.CI==='true'&&dbUrl&&new URL(dbUrl).hostname==='127.0.0.1'&&new URL(dbUrl).pathname==='/presentflow_test');
  const db=new Pool({connectionString:dbUrl});
  try{
    const hc=await browser.newContext({viewport:{width:1440,height:960}});
    const ac=await browser.newContext({viewport:{width:1440,height:960}});
    const bc=await browser.newContext({viewport:{width:390,height:844}});
    const cc=await browser.newContext({viewport:{width:1024,height:768}});
    const oc=await browser.newContext({viewport:{width:768,height:900}});
    const sc=await browser.newContext({viewport:{width:768,height:900}});
    const [host,a,b,c,outside,same]=await Promise.all([hc,ac,bc,cc,oc,sc].map(x=>x.newPage()));
    const oa=observe(a),ob=observe(b),oc2=observe(c),oo=observe(outside),os=observe(same);
    await host.goto(origin);
    await host.getByLabel('Access token').fill(fixture.host);
    await host.getByRole('button',{name:'Kết nối người trình bày'}).click();
    await host.getByRole('button',{name:'Lớp SE01'}).click();
    await host.getByLabel('Chọn bản bài trình chiếu').selectOption(fixture.deck.revision);
    await host.getByRole('button',{name:'Bắt đầu trình chiếu'}).click();
    await host.getByTestId('current-stage').waitFor();
    await host.getByRole('button',{name:'Mời tham gia'}).click();
    const code=await host.getByTestId('join-code').textContent();
    await a.goto(origin+'/join');await shot(a,'01-join');
    await a.getByLabel('Mã tham gia').fill('AAAAAAAAAAAA');
    await a.getByLabel('Tên hiển thị').fill('Synthetic A');
    await a.getByRole('button',{name:'Tham gia phiên',exact:true}).click();
    await a.getByTestId('join-error').waitFor();await shot(a,'02-invalid-code');
    assert.ok((await a.getByTestId('join-error').textContent()).includes('không hợp lệ'));
    const ja=await join(a,code,'Synthetic A'),id=ja.sessionId,endpoint='/v1/sessions/'+id;
    await stage(a,1);await release(a,[1]);await shot(a,'03-follow-desktop');
    const sameStart=await start(fixture.deck.room,fixture.deck.revision,fixture.host);
    const foreignStart=await start(fixture.other.room,fixture.other.revision,fixture.foreign);
    const js=await join(same,sameStart.joinCode,'Same-room different session');
    const jo=await join(outside,foreignStart.joinCode,'Other room');
    assert.notEqual(js.sessionId,id);assert.notEqual(jo.sessionId,id);
    await host.getByRole('button',{name:'Tiếp ›'}).click();
    await hint(oa,id,1);await sequence(a,1);await stage(a,2);await release(a,[1,2]);
    await a.getByRole('button',{name:'Xem lại slide 1',exact:true}).click();
    await stage(a,1);await mini(a,2);
    assert.equal(await a.getByTestId('participant-mode').textContent(),'Xem lại độc lập');
    const jb=await join(b,code,'Synthetic B');assert.notEqual(jb.membershipId,ja.membershipId);
    await stage(b,2);await sequence(b,1);await release(b,[1,2]);await shot(b,'04-late-join-mobile');
    await host.getByRole('button',{name:/7 Slide 7/}).click();
    await Promise.all([hint(oa,id,2),hint(ob,id,2),sequence(a,2),sequence(b,2)]);
    await mini(a,7);await stage(a,1);await stage(b,7);
    await release(a,[1,2,7]);await release(b,[1,2,7]);
    assert.equal(await a.getByRole('button',{name:'Xem lại slide 3',exact:true}).count(),0);
    assert.equal(await b.getByRole('button',{name:'Xem lại slide 3',exact:true}).count(),0);
    for(const p of [a,b])assert.ok(!(await p.locator('body').textContent()).includes('PRIVATE_NOTES'));
    for(const o of [oa,ob]){
      assert.ok(!o.paths.some(p=>p.includes(fixture.deck.slides[2])||p.includes(fixture.deck.assets[2])));
      assert.ok(!o.paths.some(p=>p.endsWith('/presenter')||p.endsWith('/commands')));
    }
    const headers={Authorization:'Bearer '+ja.token};
    for(const path of ['/slides/'+fixture.deck.slides[2],'/assets/'+fixture.deck.assets[2],'/slides/'+fixture.other.slides[0],'/assets/'+fixture.other.assets[0]]){
      assert.equal((await ac.request.get(origin+'/api/pf'+endpoint+path,{headers})).status(),404);
    }
    assert.equal((await ac.request.get(origin+'/api/pf'+endpoint+'/presenter',{headers})).status(),403);
    assert.equal((await ac.request.get(origin+'/api/pf/v1/sessions/'+js.sessionId+'/snapshot',{headers})).status(),404);
    assert.equal((await ac.request.post(origin+'/api/pf'+endpoint+'/commands',{headers,data:{commandId:randomUUID(),expectedSequence:2,action:'next'}})).status(),403);
    assert.equal((await ac.request.get(origin+'/api/pf'+endpoint+'/snapshot')).status(),401);
    assert.equal((await ac.request.post(origin+'/api/pf/v1/join',{data:{code,displayName:'No',role:'host'}})).status(),422);
    assert.ok(!oo.frames.some(e=>e.value.sessionId===id));assert.ok(!os.frames.some(e=>e.value.sessionId===id));
    await sequence(outside,0);await sequence(same,0);await stage(outside,1);await stage(same,1);
    for(const width of [1440,1024,768,390,375]){
      await a.setViewportSize({width,height:width<800?844:960});
      const dims=await a.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
      assert.ok(dims.scroll<=dims.width+2,'overflow at '+width);
      await shot(a,'05-review-'+width);
    }
    await a.getByRole('button',{name:'Thu gọn',exact:true}).click();
    assert.equal(await a.getByTestId('participant-mini').count(),0);
    await a.getByRole('button',{name:'Go Live — Về bài trình chiếu'}).waitFor();
    await shot(a,'06-mini-collapsed-mobile');
    await a.getByRole('button',{name:'Mở Mini Live'}).click();await mini(a,7);
    // Independent review survives losing both HTTP and the real WebSocket.
    const beforeConnections=oa.connections();
    await ac.setOffline(true);
    await waitText(a,'participant-connection','Mất kết nối');
    await command(id,fixture.host,2,fixture.deck.slides[1]);
    await hint(ob,id,3);await sequence(b,3);await stage(b,2);
    await sequence(a,2);await stage(a,1);await mini(a,7);
    await shot(a,'07-offline-review');
    await ac.setOffline(false);
    await connected(a);await sequence(a,3);await stage(a,1);await mini(a,2);
    assert.ok(oa.connections()>beforeConnections,'real socket reconnected');
    await shot(a,'08-reconnected-review');
    // Hold an authentic snapshot response at sequence 3 while a newer real
    // committed command emits sequence 4. The delayed response cannot regress.
    const routePattern='**/api/pf'+endpoint+'/snapshot';
    let captured,unblock,held=false;
    const ready=new Promise(resolve=>{captured=resolve;});
    const gate=new Promise(resolve=>{unblock=resolve;});
    await a.route(routePattern,async route=>{
      if(held)return route.continue();
      held=true;const r=await route.fetch();assert.equal(r.status(),200);
      assert.equal((await r.json()).sequence,3);captured();await gate;await route.fulfill({response:r});
    });
    try{
      await a.getByRole('button',{name:'Đồng bộ lại'}).click();
      await Promise.race([ready,sleep(8000).then(()=>{throw Error('snapshot was not held');})]);
      await command(id,fixture.host,3,fixture.deck.slides[3]);
      await hint(oa,id,4);await sequence(b,4);await stage(b,7);
      await waitText(a,'participant-connection','Đang đồng bộ');
      await sequence(a,3);await stage(a,1);
    }finally{unblock();}
    await sequence(a,4);await mini(a,7);await stage(a,1);
    await a.unroute(routePattern);
    await a.getByRole('button',{name:'Go Live — Về bài trình chiếu'}).click();
    await stage(a,7);assert.equal(await a.getByTestId('participant-mode').textContent(),'Follow Live');
    assert.equal(await a.getByTestId('participant-mini').count(),0);
    const jc=await join(c,code,'Synthetic C');await stage(c,7);await release(c,[1,2,7]);await sequence(c,4);
    await c.getByRole('button',{name:'Rời phiên'}).click();
    await c.getByRole('button',{name:'Hủy',exact:true}).click();
    await stage(c,7);
    await c.getByRole('button',{name:'Rời phiên'}).click();
    await c.getByRole('button',{name:'Xác nhận rời phiên'}).click();
    await c.getByLabel('Mã tham gia').waitFor();assert.equal(await c.getByTestId('participant-stage').count(),0);
    const rejoined=await join(c,code,'Synthetic C');assert.notEqual(rejoined.membershipId,jc.membershipId);
    // Revoke B in disposable database. Actual next delivery rechecks auth,
    // disconnects B, and HTTP fallback must clear protected state.
    await db.query('UPDATE guest_credentials SET revoked_at=now() WHERE membership_id=$1',[jb.membershipId]);
    await command(id,fixture.host,4,fixture.deck.slides[0]);
    await hint(oa,id,5);await sequence(a,5);await stage(a,1);
    await b.getByTestId('participant-terminal').waitFor();
    assert.equal(await b.getByTestId('participant-stage').count(),0);
    assert.ok((await b.getByTestId('participant-terminal').textContent()).includes('Không còn quyền'));
    await shot(b,'09-revoked');
    assert.ok(!ob.frames.some(e=>e.value.sessionId===id&&e.value.sequence===5));
    await c.getByRole('button',{name:'Xem lại slide 7',exact:true}).click();
    await stage(c,7);await mini(c,1);
    const stopped=await backend('POST',endpoint+'/end',fixture.host,{commandId:randomUUID(),expectedSequence:5});
    assert.equal(stopped.status,200);
    for(const p of [a,c]){
      await p.getByTestId('participant-terminal').waitFor();
      assert.ok((await p.getByTestId('participant-terminal').textContent()).includes('Phiên trình chiếu đã kết thúc'));
      assert.equal(await p.getByTestId('participant-stage').count(),0);assert.equal(await p.getByTestId('participant-mini').count(),0);
      assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
    }
    await shot(c,'10-ended-review');
    await sequence(outside,0);await sequence(same,0);
    assert.ok(!oo.frames.some(e=>e.value.sessionId===id));assert.ok(!os.frames.some(e=>e.value.sessionId===id));
    for(const o of [oa,ob,oc2,oo,os])assert.deepEqual(o.errors,[]);
    console.log('PASS: production Participant join/late join, actual Socket.IO hints, independent review and mini live, released-only IDs/assets, two-room and same-room isolation, offline/reconnect, stale snapshot race, Go Live, revoke/end/leave, responsive screenshots');
  }finally{await db.end();await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
