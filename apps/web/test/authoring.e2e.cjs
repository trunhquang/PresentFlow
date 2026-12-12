// Real production Next build, actual Fastify + PostgreSQL, signed fixture identities.
// Browser route interception is ONLY transport timing/loss injection, no mock API payloads.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const checkout=process.env.PF_WEB_AUTHORING_CHECKOUT;
assert.match(checkout,/^[0-9a-f]{40}$/);
const origin='http://127.0.0.1:3100';
const evidence=process.env.PF_WEB_AUTHORING_EVIDENCE;
assert.ok(evidence);
fs.mkdirSync(evidence,{recursive:true});
const cases=[],screenshots=[],errors=[];
let allowed=0,denied=0;
async function capture(page,name){
  const filename=name+'.png',bytes=await page.screenshot({path:path.join(evidence,filename),fullPage:true});
  screenshots.push({file:filename,bytes:bytes.length,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),sha256:createHash('sha256').update(bytes).digest('hex')});
}
async function runCase(id,fn){
  await fn();cases.push({id,status:'PASS'});console.log('PF_WEB_AUTHORING_CASE_PASS '+id);
}
async function backend(method,url,token,body,status=200){
  const r=await fetch(fixture.origin+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  assert.equal(r.status,status,'backend '+method+' unexpected status');
  return status===204?null:r.json();
}
async function proxy(context,method,url,token,body,status,raw=false){
  const r=await context.request.fetch(origin+'/api/pf'+url,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},data:body===undefined?undefined:raw?body:JSON.stringify(body)});
  assert.equal(r.status(),status,'bridge '+method+' unexpected status');
  assert.equal(r.headers()['cache-control'],'no-store');
  if(status>=400)denied++;else allowed++;
  return status===204?null:r.json();
}
const status=p=>p.getByTestId('authoring-status');
const version=async p=>Number(await status(p).getAttribute('data-version'));
async function saved(p,after){
  await p.waitForFunction(after=>{
    const s=document.querySelector('[data-testid=authoring-status]');
    return s&&s.dataset.dirty==='false'&&Number(s.dataset.version)>after&&s.textContent.includes('Đã lưu');
  },after,{timeout:45000});
  return version(p);
}
async function signin(p,token){
  await p.goto(origin);
  await p.getByLabel('Access token').fill(token);
  await p.getByRole('button',{name:'Kết nối người trình bày'}).click();
  await p.getByRole('button',{name:'Lớp SE01',exact:true}).waitFor();
}
async function enterRoom(p,name){
  await p.getByRole('button',{name,exact:true}).click();
  await p.getByRole('button',{name:'Soạn slide',exact:true}).click();
  await p.getByRole('heading',{name:'Soạn bài trình chiếu'}).waitFor();
}
async function create(p,title){
  await p.getByLabel('Tên bài trình chiếu mới').fill(title);
  await p.getByRole('button',{name:'Tạo bản nháp',exact:true}).click();
  await p.getByRole('heading',{name:'Slide Editor'}).waitFor();
}
async function approve(p){
  await p.getByRole('button',{name:'Duyệt revision',exact:true}).click();
  await p.getByRole('alertdialog').waitFor();
  await p.getByRole('button',{name:'Xác nhận duyệt'}).click();
  await p.getByRole('button',{name:'Clone thành bản nháp'}).waitFor();
}
const item=(title='Title',body='',speakerNotes='',template='content')=>({slideId:null,title,body,speakerNotes,template});
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const c=await browser.newContext({viewport:{width:1440,height:960}});
    const p=await c.newPage();p.on('pageerror',()=>errors.push('page-error'));
    const other=await browser.newContext({viewport:{width:1280,height:960}});
    const q=await other.newPage();q.on('pageerror',()=>errors.push('second-page-error'));
    const owner=fixture.host,roomName='Workshop sản phẩm F002';
    let room='',draftId='',original,cloneId='',liveId='',guest='',conflictVersion=0;
    let inFlightPreserved=false,lostAckVerified=false,offlineVerified=false,pinnedVerified=false;
    const get=()=>backend('GET','/v1/drafts/'+draftId,owner);
    await runCase('WE-01',async()=>{
      await signin(p,owner);
      await p.getByLabel('Tên phòng mới').fill(roomName);
      await p.getByRole('button',{name:'Tạo phòng',exact:true}).click();
      await p.getByRole('button',{name:roomName,exact:true}).waitFor();
      const workspace=await backend('GET','/v1/teacher/workspace',owner);
      room=workspace.rooms.find(r=>r.name===roomName).roomId;
      await enterRoom(p,roomName);
      await p.getByText('Chưa có bản soạn thảo.',{exact:false}).waitFor();
      await capture(p,'01-catalog');
      await create(p,'Workshop roadmap');
      assert.equal(await version(p),1);
      assert.equal(await p.getByRole('button',{name:'Duyệt revision',exact:true}).isDisabled(),true);
      const list=await backend('GET','/v1/rooms/'+room+'/decks',owner);
      assert.equal(list.revisions.length,1);draftId=list.revisions[0].revisionId;
      assert.equal((await get()).slides.length,0);
      await capture(p,'02-empty');
    });
    await runCase('WE-02',async()=>{
      const before=await version(p);
      await p.getByRole('button',{name:'+ Thêm slide',exact:true}).click();
      await p.getByLabel('Tiêu đề slide',{exact:true}).fill('Giới thiệu sản phẩm');
      await p.getByLabel('Nội dung slide',{exact:true}).fill('Roadmap\nGiải quyết nhu cầu khách hàng');
      await p.getByLabel('Speaker notes · Riêng tư').fill('SYNTHETIC_PRIVATE_NOTES');
      await saved(p,before);
      const d=await get();assert.equal(d.slides.length,1);assert.equal(d.slides[0].template,'title');assert.equal(d.slides[0].speakerNotes,'SYNTHETIC_PRIVATE_NOTES');
      assert.equal(d.slides[0].title,'Giới thiệu sản phẩm');
      assert.ok(!(await p.getByTestId('authoring-preview').textContent()).includes('SYNTHETIC_PRIVATE_NOTES'));
      await capture(p,'03-manual-saved');
    });
    await runCase('WE-03',async()=>{
      const old=(await get()).slides[0].slideId;
      const before=await version(p);
      await p.getByLabel('Văn bản (mỗi slide cách nhau bằng --- trên một dòng)').fill('x'.repeat(201));
      await p.getByRole('button',{name:'Thêm slide từ văn bản'}).click();
      await p.getByText('Cần 1–60 slide',{exact:false}).waitFor();
      assert.equal((await get()).slides.length,1);
      await p.getByLabel('Văn bản (mỗi slide cách nhau bằng --- trên một dòng)').fill('Vấn đề\nThiếu thời gian\n---\nTương tác\nCâu hỏi thảo luận');
      await p.getByRole('button',{name:'Thêm slide từ văn bản'}).click();
      await p.getByRole('button',{name:'Slide 3: Tương tác'}).click();
      assert.equal(await p.getByTestId('authoring-preview').evaluate(e=>e.classList.contains('template-content')),true);
      await p.getByLabel('Template',{exact:true}).selectOption('quiz');
      assert.equal(await p.getByTestId('authoring-preview').evaluate(e=>e.classList.contains('template-quiz')),true);
      await p.getByRole('button',{name:'Lên',exact:true}).click();
      await saved(p,before);
      const d=await get();assert.deepEqual(d.slides.map(s=>s.title),['Giới thiệu sản phẩm','Tương tác','Vấn đề']);assert.equal(d.slides[0].slideId,old);assert.equal(d.slides[1].template,'quiz');
      await p.getByRole('button',{name:'Slide 3: Vấn đề'}).click();
      const v=await version(p);p.once('dialog',d=>d.accept());
      await p.getByRole('button',{name:'Xóa slide',exact:true}).click();
      await saved(p,v);assert.equal((await get()).slides.length,2);
      await p.getByRole('button',{name:'Slide 2: Tương tác'}).click();
    });
    await runCase('WE-04',async()=>{
      for(const width of [375,390,768,1024,1440]){
        await p.setViewportSize({width,height:width<800?844:960});
        const m=await p.evaluate(()=>{
          const r=document.querySelector('[data-testid=authoring-preview]').getBoundingClientRect();
          return {actual:document.documentElement.scrollWidth,width:innerWidth,ratio:r.width/r.height};
        });
        assert.ok(m.actual<=m.width+2,'horizontal overflow '+width);
        assert.ok(Math.abs(m.ratio-16/9)<0.04,'preview aspect ratio '+width);
        await capture(p,'04-editor-'+width);
      }
      await p.getByLabel('Tiêu đề slide',{exact:true}).focus();
      assert.equal(await p.getByLabel('Tiêu đề slide',{exact:true}).evaluate(e=>e===document.activeElement),true);
    });
    await runCase('WE-05',async()=>{
      const before=await version(p);
      const routePattern='**/api/pf/v1/drafts/'+draftId;
      let committed,release;
      const waitCommit=new Promise(resolve=>{committed=resolve;});
      const gate=new Promise(resolve=>{release=resolve;});
      let intercepted=false;
      await p.route(routePattern,async route=>{
        if(route.request().method()!=='PUT'||intercepted)return route.continue();
        intercepted=true;const r=await route.fetch();assert.equal(r.status(),200);
        committed();await gate;await route.fulfill({response:r});
      });
      try{
        await p.getByLabel('Nội dung slide',{exact:true}).fill('First acknowledged body');
        await Promise.race([waitCommit,new Promise((_,reject)=>setTimeout(()=>reject(Error('save did not commit')),25000))]);
        await p.getByLabel('Nội dung slide',{exact:true}).fill('Edit while saving');
        release();await saved(p,before+1);
        assert.equal((await get()).slides[1].body,'Edit while saving');
        inFlightPreserved=true;
      }finally{release();await p.unroute(routePattern);}
    });
    await runCase('WE-06',async()=>{
      await signin(q,owner);await enterRoom(q,roomName);
      await q.getByRole('button',{name:'Mở Workshop roadmap revision 1'}).click();
      await q.getByRole('heading',{name:'Slide Editor'}).waitFor();
      await q.getByRole('button',{name:'Slide 2: Tương tác'}).click();
      const v=await version(q);
      await q.getByLabel('Nội dung slide',{exact:true}).fill('Server edit from second browser');
      conflictVersion=await saved(q,v);
      await p.getByLabel('Nội dung slide',{exact:true}).fill('Local conflict text');
      await p.getByRole('button',{name:'Kiểm tra bản máy chủ'}).waitFor({timeout:45000});
      assert.equal(await p.getByRole('button',{name:'Duyệt revision',exact:true}).isDisabled(),true);
      await p.getByRole('button',{name:'Kiểm tra bản máy chủ'}).click();
      const compare=p.getByTestId('authoring-conflict');await compare.waitFor();
      const text=await compare.textContent();assert.ok(text.includes('Local conflict text')&&text.includes('Server edit from second browser'));
      await capture(p,'05-conflict');
      p.once('dialog',d=>d.accept());
      await p.getByRole('button',{name:'Giữ nội dung local'}).click();
      assert.equal((await get()).draftVersion,conflictVersion);
      assert.equal((await get()).slides[1].body,'Server edit from second browser');
      await p.getByRole('button',{name:'Lưu nháp',exact:true}).click();
      await saved(p,conflictVersion);
      assert.equal((await get()).slides[1].body,'Local conflict text');
      await other.close();
    });
    await runCase('WE-07',async()=>{
      let v=await version(p);
      await c.setOffline(true);
      await p.getByTestId('authoring-status').filter({hasText:'Offline'}).waitFor();
      await p.getByLabel('Nội dung slide',{exact:true}).fill('Local while offline');
      assert.equal(await p.getByRole('button',{name:'Lưu nháp',exact:true}).isDisabled(),true);
      assert.equal((await get()).draftVersion,v);
      await capture(p,'06-offline');
      p.once('dialog',d=>d.dismiss());
      await p.getByRole('button',{name:'‹ Về danh sách bản nháp'}).click();
      assert.equal(await p.getByLabel('Nội dung slide',{exact:true}).inputValue(),'Local while offline');
      await c.setOffline(false);await saved(p,v);
      assert.equal((await get()).slides[1].body,'Local while offline');offlineVerified=true;
      v=await version(p);let dropped=false;
      const pattern='**/api/pf/v1/drafts/'+draftId;
      await p.route(pattern,async route=>{
        if(route.request().method()!=='PUT'||dropped)return route.continue();
        dropped=true;const r=await route.fetch();assert.equal(r.status(),200);await route.abort('failed');
      });
      await p.getByLabel('Nội dung slide',{exact:true}).fill('Committed despite lost response');
      await p.getByRole('button',{name:'Kiểm tra bản máy chủ'}).waitFor({timeout:45000});
      assert.equal((await get()).draftVersion,v+1);
      assert.equal(await p.getByLabel('Nội dung slide',{exact:true}).inputValue(),'Committed despite lost response');
      await p.unroute(pattern);
      await p.getByRole('button',{name:'Kiểm tra bản máy chủ'}).click();
      await p.getByTestId('authoring-conflict').waitFor();
      p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Dùng bản máy chủ'}).click();
      assert.equal(await version(p),v+1);assert.equal((await get()).draftVersion,v+1);lostAckVerified=true;
    });
    await runCase('WE-08',async()=>{
      const pre=await backend('GET','/v1/teacher/workspace',owner);
      await approve(p);original=await get();assert.ok(original.approvedAt);
      assert.equal(await p.getByLabel('Tiêu đề slide',{exact:true}).isDisabled(),true);
      const post=await backend('GET','/v1/teacher/workspace',owner);
      assert.deepEqual(post.sessions,pre.sessions);
      await capture(p,'07-approved');
      const start=await backend('POST','/v1/rooms/'+room+'/sessions',owner,{deckRevisionId:draftId},201);
      liveId=start.sessionId;const join=await backend('POST','/v1/join',null,{code:start.joinCode,displayName:'Synthetic viewer'},201);guest=join.token;
      const snapshot=await backend('GET','/v1/sessions/'+liveId+'/snapshot',guest);
      const cloneResponse=p.waitForResponse(r=>r.url().endsWith('/drafts/'+draftId+'/clone')&&r.request().method()==='POST');
      await p.getByRole('button',{name:'Clone thành bản nháp'}).click();
      const cr=await cloneResponse;assert.equal(cr.status(),201);const clone=await cr.json();cloneId=clone.revisionId;
      await p.getByRole('button',{name:'Duyệt revision',exact:true}).waitFor();
      assert.equal(clone.sourceRevisionId,draftId);assert.ok(clone.slides.every(s=>!original.slides.some(x=>x.slideId===s.slideId)));
      await p.getByLabel('Tên bài trình chiếu',{exact:true}).fill('Workshop roadmap revised');
      await saved(p,1);await capture(p,'08-clone');
      await approve(p);const newRevision=await backend('GET','/v1/drafts/'+cloneId,owner);
      assert.ok(newRevision.approvedAt);assert.equal(newRevision.title,'Workshop roadmap revised');
      assert.deepEqual(await get(),original);
      assert.deepEqual(await backend('GET','/v1/sessions/'+liveId+'/snapshot',guest),snapshot);pinnedVerified=true;
    });
    await runCase('WE-09',async()=>{
      const dp='/v1/drafts/'+draftId,lp='/v1/rooms/'+room+'/decks';
      await proxy(c,'GET',dp,null,undefined,401);
      await proxy(c,'GET',dp,fixture.foreign,undefined,404);
      await proxy(c,'GET',dp,fixture.unentitled,undefined,403);
      await proxy(c,'GET',dp,guest,undefined,403);
      await proxy(c,'GET',dp+'?owner=true',owner,undefined,404);
      await proxy(c,'GET',lp+'?cursor='+draftId+'&cursor='+cloneId,owner,undefined,404);
      await proxy(c,'GET',lp+'?cursor='+draftId,owner,undefined,200);
      await proxy(c,'POST',dp+'/unknown',owner,{},404);
      await proxy(c,'DELETE',dp,owner,{expectedDraftVersion:original.draftVersion},409);
      const cap=await proxy(c,'POST',lp,owner,{title:'Bridge Unicode cap'},201);
      const slides=Array.from({length:60},()=>item('😀'.repeat(200),'😀'.repeat(8000),'😀'.repeat(8000),'content'));
      const raw=JSON.stringify({expectedDraftVersion:1,title:'Bridge Unicode cap',slides}).replace(/😀/gu,'\\ud83d\\ude00');
      assert.ok(Buffer.byteLength(raw)>8*1024*1024&&Buffer.byteLength(raw)<12*1024*1024);
      const full=await proxy(c,'PUT','/v1/drafts/'+cap.revisionId,owner,raw,200,true);
      assert.equal(full.slides.length,60);assert.equal(full.slides[59].body,'😀'.repeat(8000));
      await proxy(c,'PUT','/v1/drafts/'+cap.revisionId,owner,JSON.stringify({title:'x'.repeat(12*1024*1024)}),413,true);
      await proxy(c,'POST',lp,owner,{title:'x'.repeat(65537)},413);
      await proxy(c,'DELETE','/v1/drafts/'+cap.revisionId,owner,{expectedDraftVersion:full.draftVersion},204);
    });
    await runCase('WE-10',async()=>{
      await p.getByRole('button',{name:'‹ Về danh sách bản nháp'}).click();
      await p.getByRole('button',{name:'Mở Workshop roadmap revised revision 2'}).waitFor();
      await create(p,'Delete this draft');
      await p.getByRole('button',{name:'Xóa bản nháp',exact:true}).click();
      await p.getByRole('button',{name:'Xác nhận xóa'}).click();
      await p.getByRole('heading',{name:'Soạn bài trình chiếu'}).waitFor();
      await p.getByRole('button',{name:'Mở Workshop roadmap revised revision 2'}).waitFor();
      assert.equal(await p.getByRole('button',{name:'Mở Delete this draft revision 1'}).count(),0);
      await p.getByRole('button',{name:'‹ Quay lại phòng'}).click();
      await p.getByLabel('Chọn bản bài trình chiếu').waitFor();
      await p.getByLabel('Chọn bản bài trình chiếu').selectOption(cloneId);
      // Required education case in addition to the general product workshop.
      await enterRoom(p,'Lớp SE01');
      await create(p,'TicketBox — Authoring');
      await p.getByLabel('Văn bản (mỗi slide cách nhau bằng --- trên một dòng)').fill('TicketBox\nGiữ ghế an toàn\n---\nXác nhận đặt chỗ\nTransaction và khóa');
      await p.getByRole('button',{name:'Thêm slide từ văn bản'}).click();
      await saved(p,1);
      const education=await backend('GET','/v1/rooms/'+fixture.deck.room+'/decks',owner);
      const edu=education.revisions.find(r=>r.title==='TicketBox — Authoring');
      assert.equal(edu.slideCount,2);
      await capture(p,'09-education');
      await p.getByRole('button',{name:'Đăng xuất'}).click();
      await p.getByLabel('Access token').waitFor();
      assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.ok(!(await p.locator('body').textContent()).includes('SYNTHETIC_PRIVATE_NOTES'));
      assert.deepEqual(errors,[]);
    });
    assert.ok(inFlightPreserved&&lostAckVerified&&offlineVerified&&pinnedVerified);
    fs.writeFileSync(path.join(evidence,'web-authoring-acceptance.json'),JSON.stringify({status:'PASS',feature:'F002-04',checkout,caseCount:cases.length,cases,screenshots,viewportWidths:[375,390,768,1024,1440],bridgeAllowed:allowed,bridgeDenied:denied,inFlightPreserved,lostAckVerified,offlineVerified,pinnedVerified,realBrowserContexts:2,scope:'Production Next Chromium, real Fastify and PostgreSQL; manual text authoring only'},null,2)+'\n');
    console.log('PF_WEB_AUTHORING_PASS cases=10 screenshots='+screenshots.length);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
