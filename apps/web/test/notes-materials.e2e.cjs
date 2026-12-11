// Actual Next production UI + PostgreSQL, Fastify, real guest tokens and Socket.IO.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {chromium}=require('playwright');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const deck=fixture.notesDeck,origin='http://127.0.0.1:3100';
const evidence=process.env.PF_NOTES_EVIDENCE||'evidence-notes';
fs.mkdirSync(evidence,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const shot=(p,name)=>p.screenshot({path:evidence+'/'+name+'.png',fullPage:true});
const text=(p,id,value)=>p.waitForFunction(({id,value})=>document.querySelector('[data-testid="'+id+'"]')?.textContent.includes(value),{id,value});
const noteStatus=(p,value)=>text(p,'note-status',value);
const version=(p,v)=>text(p,'note-version','Version '+v);
const input=p=>p.getByLabel('Ghi chú của bạn');
async function backend(method,path,token,body){
  const r=await fetch(fixture.origin+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:await r.json()};
}
async function join(p,code,name){
  await p.goto(origin+'/join');
  await p.getByLabel('Mã tham gia').fill(code);
  await p.getByLabel('Tên hiển thị').fill(name);
  const pending=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/pf/v1/join'&&r.request().method()==='POST');
  await p.getByRole('button',{name:'Tham gia phiên',exact:true}).click();
  const r=await pending;assert.equal(r.status(),201);const j=await r.json();
  await text(p,'participant-connection','Đã kết nối realtime');return j;
}
async function choose(p,n){await p.getByRole('button',{name:'Xem lại slide '+n,exact:true}).click();}
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const ac=await browser.newContext({viewport:{width:1440,height:960},acceptDownloads:true});
    const bc=await browser.newContext({viewport:{width:390,height:844}});
    const a=await ac.newPage(),b=await bc.newPage(),errors=[];
    for(const p of [a,b])p.on('pageerror',e=>errors.push(e.message));
    const start=await backend('POST','/v1/rooms/'+deck.room+'/sessions',fixture.host,{deckRevisionId:deck.revision});
    assert.equal(start.status,201);
    const ja=await join(a,start.data.joinCode,'Notes A'),jb=await join(b,start.data.joinCode,'Notes B');
    const endpoint='/v1/sessions/'+ja.sessionId;
    const notePath=(i=0)=>endpoint+'/slides/'+deck.slides[i]+'/note';
    const get=async(i=0,token=ja.token)=>{const r=await backend('GET',notePath(i),token);assert.equal(r.status,200);return r.data;};
    const put=(body,expectedVersion,token=ja.token)=>backend('PUT',notePath(),token,{body,expectedVersion});
    const move=async(seq,index)=>{const r=await backend('POST',endpoint+'/commands',fixture.host,{commandId:randomUUID(),expectedSequence:seq,action:'jump',slideId:deck.slides[index]});assert.equal(r.status,200);};
    await a.getByRole('button',{name:'Ghi chú',exact:true}).click();
    await input(a).waitFor();await version(a,0);
    assert.equal(await input(a).inputValue(),'');await text(a,'participant-mode','Xem lại độc lập');
    await text(a,'participant-mini','Slide 1');
    await input(a).fill('Ghi chú riêng A 🐎');await version(a,1);await noteStatus(a,'Đã lưu');
    assert.deepEqual(await get(),{body:'Ghi chú riêng A 🐎',version:1});
    await shot(a,'01-note-saved-desktop');
    await b.getByRole('button',{name:'Ghi chú',exact:true}).click();await input(b).waitFor();
    assert.equal(await input(b).inputValue(),'');await version(b,0);
    await input(b).fill('Ghi chú riêng B');await version(b,1);await noteStatus(b,'Đã lưu');
    assert.deepEqual(await get(0,jb.token),{body:'Ghi chú riêng B',version:1});
    assert.deepEqual(await get(),{body:'Ghi chú riêng A 🐎',version:1});
    const proxy=origin+'/api/pf';
    const headers={Authorization:'Bearer '+ja.token};
    assert.equal((await ac.request.get(proxy+notePath(2),{headers})).status(),404);
    assert.equal((await ac.request.put(proxy+notePath(2),{headers,data:{body:'locked',expectedVersion:0}})).status(),404);
    assert.equal((await ac.request.get(proxy+notePath(),{headers:{Authorization:'Bearer '+fixture.host}})).status(),403);
    assert.equal((await ac.request.get(proxy+notePath()+'?membershipId='+jb.membershipId,{headers})).status(),404);
    assert.equal((await ac.request.put(proxy+notePath(),{headers,data:{body:'foreign',expectedVersion:1,membershipId:jb.membershipId}})).status(),422);
    assert.equal((await ac.request.get(proxy+notePath())).status(),401);
    assert.equal((await ac.request.put(proxy+endpoint+'/commands',{headers,data:{}})).status(),404);
    // A real commit whose HTTP response is held. A later edit must not be lost.
    const pattern='**/api/pf'+notePath();
    let held=false,entered,unblock;
    const reached=new Promise(r=>{entered=r;}),gate=new Promise(r=>{unblock=r;});
    await a.route(pattern,async route=>{
      if(route.request().method()!=='PUT'||held)return route.continue();
      held=true;const r=await route.fetch();assert.equal(r.status(),200);
      assert.deepEqual(await r.json(),{body:'First in-flight edit',version:2});entered();await gate;await route.fulfill({response:r});
    });
    try{
      await input(a).fill('First in-flight edit');
      await Promise.race([reached,sleep(8000).then(()=>{throw Error('PUT not held');})]);
      await input(a).fill('New typing while saving');
      assert.equal(await input(a).inputValue(),'New typing while saving');
    }finally{unblock();}
    await version(a,3);await noteStatus(a,'Đã lưu');
    assert.deepEqual(await get(),{body:'New typing while saving',version:3});await a.unroute(pattern);
    // Lost response after real commit; GET acknowledges it without increment.
    let dropped=false;
    await a.route(pattern,async route=>{
      if(route.request().method()==='PUT'&&!dropped){dropped=true;const r=await route.fetch();assert.equal(r.status(),200);await route.abort('failed');}
      else await route.continue();
    });
    await input(a).fill('Commit response lost');
    await version(a,4);await noteStatus(a,'Đã lưu');assert.equal(dropped,true);
    assert.deepEqual(await get(),{body:'Commit response lost',version:4});
    await a.unroute(pattern);
    // Real offline: keep the draft; host jumps over 2/3, then back to 2.
    await ac.setOffline(true);await text(a,'participant-connection','Mất kết nối');
    await input(a).fill('Offline draft survives');await noteStatus(a,'Bản nháp ngoại tuyến');
    await move(0,3);await text(b,'mini-ordinal','Slide 7');
    await shot(a,'02-offline-draft');
    await ac.setOffline(false);await text(a,'participant-connection','Đã kết nối realtime');
    await text(a,'participant-mini','Slide 7');await version(a,5);await noteStatus(a,'Đã lưu');
    assert.equal(await input(a).inputValue(),'Offline draft survives');
    assert.deepEqual(await get(),{body:'Offline draft survives',version:5});
    assert.equal(await a.getByRole('button',{name:'Xem lại slide 3',exact:true}).count(),0);
    // Edit on another authenticated client sharing this exact membership.
    await ac.setOffline(true);await text(a,'participant-connection','Mất kết nối');
    await input(a).fill('Local conflict draft');
    assert.equal((await put('Remote concurrent edit',5)).status,200);
    await ac.setOffline(false);await a.getByTestId('note-conflict').waitFor();
    assert.equal(await input(a).inputValue(),'Local conflict draft');
    assert.equal(await a.getByTestId('note-server-body').textContent(),'Remote concurrent edit');
    assert.deepEqual(await get(),{body:'Remote concurrent edit',version:6});
    await shot(a,'03-version-conflict');
    await a.getByRole('button',{name:'Xác nhận lưu bản nháp'}).click();
    await version(a,7);await noteStatus(a,'Đã lưu');
    assert.deepEqual(await get(),{body:'Local conflict draft',version:7});
    // Other resolution branch: choose the current server text, no new PUT.
    await ac.setOffline(true);await text(a,'participant-connection','Mất kết nối');
    await input(a).fill('Discard this local draft');
    assert.equal((await put('Server version chosen',7)).status,200);
    await ac.setOffline(false);await a.getByTestId('note-conflict').waitFor();
    await a.getByRole('button',{name:'Dùng bản máy chủ'}).click();
    await version(a,8);await noteStatus(a,'Đã lưu');
    assert.equal(await input(a).inputValue(),'Server version chosen');
    assert.deepEqual(await get(),{body:'Server version chosen',version:8});
    // Draft remains associated with slide 1 while selection moves to slide 7.
    await ac.setOffline(true);await text(a,'participant-connection','Mất kết nối');
    await input(a).fill('Draft on slide one');
    await choose(a,7);
    await a.getByTestId('note-editor').waitFor();assert.equal(await input(a).count(),0);
    await choose(a,1);await input(a).waitFor();assert.equal(await input(a).inputValue(),'Draft on slide one');
    await ac.setOffline(false);await text(a,'participant-connection','Đã kết nối realtime');
    await version(a,9);await noteStatus(a,'Đã lưu');
    await choose(a,7);await input(a).waitFor();await version(a,0);
    await input(a).fill('Separate slide seven');await version(a,1);await noteStatus(a,'Đã lưu');
    await choose(a,1);await version(a,9);assert.equal(await input(a).inputValue(),'Draft on slide one');
    assert.deepEqual(await get(3),{body:'Separate slide seven',version:1});
    await move(1,1);await text(a,'mini-ordinal','Slide 2');
    // Actual material bytes: allowlisted released resources only.
    await a.getByRole('button',{name:'Tài liệu',exact:true}).click();
    await text(a,'material-count','2 tài nguyên');
    const buttons=a.locator('.material-list button');
    assert.equal(await buttons.count(),2);
    let foundText=false,foundImage=false;
    for(let i=0;i<2;i++){
      await buttons.nth(i).click();await a.getByTestId('material-preview').waitFor();
      if(await a.getByTestId('material-text').count()){
        foundText=true;assert.ok((await a.getByTestId('material-text').textContent()).includes('<script>không thực thi</script>'));
        assert.equal(await a.locator('.material-text script').count(),0);
        const download=a.waitForEvent('download');await a.getByRole('link',{name:'Tải tài nguyên',exact:true}).click();
        const d=await download;assert.ok(d.suggestedFilename().endsWith('.txt'));
        const file=await d.path();assert.ok(fs.readFileSync(file,'utf8').includes('Tài liệu được công bố'));
        await shot(a,'04-material-text');
      }else{
        foundImage=true;await a.waitForFunction(()=>document.querySelector('.material-image')?.naturalWidth>0);
        await shot(a,'05-material-image');
      }
    }
    assert.equal(foundText&&foundImage,true);
    assert.equal((await ac.request.get(proxy+endpoint+'/assets/'+deck.attachments[1],{headers})).status(),404);
    assert.equal((await ac.request.get(proxy+endpoint+'/assets/'+fixture.other.assets[0],{headers})).status(),404);
    await choose(a,2);await a.getByText('Slide này chưa có tài liệu đính kèm.').waitFor();
    await shot(a,'06-material-empty');
    await choose(a,1);await a.getByRole('button',{name:'Ghi chú',exact:true}).click();await input(a).waitFor();
    assert.equal(await input(a).inputValue(),'Draft on slide one');
    for(const width of [1440,1024,768,390,375]){
      await a.setViewportSize({width,height:width<800?844:960});
      assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow at '+width);
      assert.ok(await input(a).isVisible());
      await shot(a,'07-notes-'+width);
    }
    await input(a).focus();await a.getByRole('button',{name:'Mở Mini Live'}).waitFor();
    assert.equal(await a.getByTestId('participant-mini').count(),0);
    await a.getByRole('button',{name:'Mở Mini Live'}).click();await text(a,'participant-mini','Slide 2');
    await a.getByRole('button',{name:'Go Live — Về bài trình chiếu'}).click();
    await text(a,'participant-stage','Slide 2');await text(a,'participant-mode','Follow Live');
    assert.equal(await a.getByTestId('note-editor').count(),0);
    // 50k astral characters exceed old 64KiB proxy body limit; exact note route accepts.
    const large='🐎'.repeat(50000);
    const big=await ac.request.put(proxy+notePath(),{headers,data:{body:large,expectedVersion:9}});
    assert.equal(big.status(),200);assert.deepEqual(await big.json(),{body:large,version:10});
    assert.equal((await ac.request.put(proxy+notePath(),{headers,data:{body:'a'.repeat(700000),expectedVersion:10}})).status(),422);
    // Notes do not alter lecture state; end clears private UI and stops saves.
    const snap=await backend('GET',endpoint+'/snapshot',ja.token);assert.equal(snap.data.sequence,2);
    assert.ok(!JSON.stringify(snap.data).includes('Draft on slide one'));
    await b.getByRole('button',{name:'Rời phiên'}).click();await b.getByRole('button',{name:'Hủy',exact:true}).click();
    const end=await backend('POST',endpoint+'/end',fixture.host,{commandId:randomUUID(),expectedSequence:2});assert.equal(end.status,200);
    for(const p of [a,b]){
      await p.getByTestId('participant-terminal').waitFor();
      assert.equal(await p.getByTestId('note-editor').count(),0);assert.equal(await p.getByTestId('material-preview').count(),0);
      assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
    }
    assert.equal((await ac.request.get(proxy+notePath(),{headers})).status(),409);
    assert.deepEqual(errors,[]);
    await shot(b,'08-ended');
    console.log('PASS: production Notes/Materials autosave, private membership, in-flight edits, exact lost response, offline and conflict reconciliation, per-slide draft, safe released asset bytes/download, empty state, responsive keyboard-focus and end cleanup');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
