// F002-07 real Next/Fastify/PostgreSQL + actual isolated worker.
// Playwright sets selected synthetic file bytes, not a mocked HTTP result.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {chromium}=require('playwright');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const checkout=process.env.PF_WEB_AUTHORING_CHECKOUT;
const evidence=process.env.PF_WEB_PPTX_EVIDENCE;
assert.match(checkout,/^[a-f0-9]{40}$/);assert.ok(evidence);
fs.mkdirSync(evidence,{recursive:true});
const origin='http://127.0.0.1:3100',owner=fixture.host;
const screenshots=[],cases=[],errors=[];
async function backend(method,p,body,who=owner,status=200){
  const r=await fetch(fixture.origin+p,{method,headers:{Authorization:'Bearer '+who,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  assert.equal(r.status,status,method+' '+status);
  return status===204?null:r.json();
}
async function capture(page,name){
  const file=name+'.png',bytes=await page.screenshot({path:path.join(evidence,file),fullPage:true});
  screenshots.push({file,bytes:bytes.length,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),sha256:createHash('sha256').update(bytes).digest('hex')});
}
async function run(id,fn){await fn();cases.push({id,status:'PASS'});console.log('PF_WEB_PPTX_CASE_PASS '+id);}
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const ctx=await browser.newContext({viewport:{width:1440,height:960}});
    const p=await ctx.newPage();p.on('pageerror',()=>errors.push('page-error'));
    p.setDefaultTimeout(65000);
    const button=name=>p.getByRole('button',{name,exact:true});
    const heading=name=>p.getByRole('heading',{name,exact:true});
    const choose=p.getByLabel('Chọn tệp .pptx (tối đa 20 MiB)');
    const review=p.getByTestId('pptx-review');
    const check=p.getByRole('checkbox');
    const apply=button('Áp dụng vào bản nháp');
    async function verifyChoices(){
      const group=p.getByRole('group',{name:'Cách nhập vào bản nháp'});
      assert.equal(await group.getByRole('radio').count(),2);
      const aligned=await review.locator('input[type=radio], input[type=checkbox]').evaluateAll(inputs=>inputs.map(input=>{
        const label=input.labels[0],box=input.getBoundingClientRect();
        const text=label.querySelector('span').getBoundingClientRect();
        return label.getBoundingClientRect().height>=44 && text.left>=box.right && text.left-box.right<=16 &&
          text.top<box.bottom && text.bottom>box.top;
      }));
      assert.deepEqual(aligned,[true,true,true]);
    }
    const open=async()=>{await p.getByTestId('open-pptx-import').click();await review.waitFor();};
    const select=async(file)=>{await p.waitForFunction(()=>{const input=document.querySelector('#pptx-file');return input&&!input.disabled;});await choose.setInputFiles(file);};
    const upload=async(file)=>{await select(file);await button('Tải lên để review').click();await heading('Review 2 slide').waitFor();};
    const cancel=async()=>{p.once('dialog',d=>d.accept());await button('Hủy bản import').click();await choose.waitFor();};
    let d,dp,ip;
    const get=()=>backend('GET',dp);
    const candidate=()=>backend('GET',ip);
    const clientUpload=(who,file)=>ctx.request.post(origin+'/api/pf'+ip,{
      headers:{Authorization:'Bearer '+who,'Content-Type':'application/vnd.openxmlformats-officedocument.presentationml.presentation','X-PF-Draft-Version':String(d.draftVersion)},
      data:fs.readFileSync(file),timeout:65000
    });
    await run('WI-01',async()=>{
      await p.goto(origin);await p.getByLabel('Access token').fill(owner);
      await button('Kết nối người trình bày').click();await button('Lớp SE01').click();await button('Soạn slide').click();
      await p.getByLabel('Tên bài trình chiếu mới').fill('Private import review');
      await button('Tạo bản nháp').click();await heading('Slide Editor').waitFor();
      const list=await backend('GET','/v1/rooms/'+fixture.deck.room+'/decks');
      d=list.revisions.find(r=>r.title==='Private import review');assert.ok(d);
      dp='/v1/drafts/'+d.revisionId;ip=dp+'/import-jobs';d=await get();
      await open();await upload(process.env.PF_PPTX_CI_FIXTURE);
      assert.equal((await candidate()).candidate.sourceDraftVersion,1);
      assert.deepEqual(await get(),d);
      assert.equal(await apply.isDisabled(),true);
      await p.getByTestId('pptx-preview').getByText('TicketBox — Giữ ghế').waitFor();
      await p.getByText('SYNTHETIC_PRIVATE_NOTE',{exact:true}).waitFor();
      await p.getByText('Không giữ nguyên bố cục.',{exact:true}).waitFor();
      await verifyChoices();
      await capture(p,'01-education-review');
    });
    await run('WI-02',async()=>{
      await check.check();await apply.click();await heading('Slide Editor').waitFor();
      d=await get();assert.equal(d.draftVersion,2);assert.equal(d.approvedAt,null);assert.equal(d.slides.length,2);
      assert.equal(d.slides[0].speakerNotes,'SYNTHETIC_PRIVATE_NOTE');assert.equal((await candidate()).candidate,null);
      await capture(p,'02-applied');
    });
    await run('WI-03',async()=>{
      await open();await select(process.env.PF_PPTX_CI_FIXTURE);
      assert.equal(await button('Tải lên để review').isEnabled(),true);
      // A second client stages a different file before this browser uploads.
      assert.equal((await clientUpload(owner,process.env.PF_PPTX_CI_WORKSHOP)).status(),201);
      await button('Kiểm tra bản import trên máy chủ').click();
      await p.getByTestId('pptx-preview').getByText('Product Workshop',{exact:true}).waitFor();
      await p.getByRole('radio',{name:'Thay toàn bộ slide hiện tại'}).check();
      await check.check();await cancel();
      assert.equal(await choose.evaluate(input=>input.files.length),0);
      assert.equal(await button('Tải lên để review').isDisabled(),true);
      assert.deepEqual(await get(),d);
      await upload(process.env.PF_PPTX_CI_WORKSHOP);
      assert.equal(await p.getByRole('radio',{name:'Thêm vào cuối bản nháp'}).isChecked(),true);
      assert.equal(await check.isChecked(),false);assert.equal(await apply.isDisabled(),true);
      const changed=await backend('PUT',dp,{title:'Concurrent import edit',expectedDraftVersion:d.draftVersion,slides:d.slides.map(({ordinal,...s})=>s)});
      await button('Kiểm tra bản import trên máy chủ').click();
      await p.getByText('Bản import không còn khớp phiên bản.',{exact:false}).waitFor();
      assert.equal(await apply.isDisabled(),true);assert.equal(await check.isDisabled(),true);
      await capture(p,'03-stale');
      await cancel();assert.equal((await candidate()).candidate,null);assert.deepEqual(await get(),changed);
      d=changed;
    });
    await run('WI-04',async()=>{
      await upload(process.env.PF_PPTX_CI_WORKSHOP);
      await p.setViewportSize({width:375,height:812});
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
      await p.getByRole('radio',{name:'Thay toàn bộ slide hiện tại'}).check();
      await verifyChoices();
      await capture(p,'04-mobile-replace');
      const previous=d;
      await check.check();await apply.click();await heading('Slide Editor').waitFor();
      d=await get();assert.equal(d.draftVersion,previous.draftVersion+1);assert.equal(d.approvedAt,null);
      assert.deepEqual(d.slides.map(s=>s.title),['Product Workshop','Thảo luận giải pháp']);
      assert.ok(d.slides.every(s=>!previous.slides.some(x=>x.slideId===s.slideId)));
      assert.equal((await candidate()).candidate,null);
      await capture(p,'05-workshop-applied');
    });
    await run('WI-05',async()=>{
      await open();await select({name:'invalid.pptx',mimeType:'application/vnd.openxmlformats-officedocument.presentationml.presentation',buffer:Buffer.from('not pptx')});
      await button('Tải lên để review').click();await p.getByText('PPTX_INVALID_ZIP',{exact:false}).waitFor();
      assert.equal((await candidate()).candidate,null);assert.deepEqual(await get(),d);
      await capture(p,'06-rejected');
      await button('‹ Về editor').click();await heading('Slide Editor').waitFor();
    });
    await run('WI-06',async()=>{
      for(const [method,suffix,body] of [['GET','',undefined],['POST','/apply',{importId:d.revisionId,expectedDraftVersion:d.draftVersion,mode:'append'}],['DELETE','',{importId:d.revisionId}]]){
        const r=await ctx.request.fetch(origin+'/api/pf'+ip+suffix,{method,headers:{Authorization:'Bearer '+fixture.foreign,...(body?{'Content-Type':'application/json'}:{})},data:body});
        assert.equal(r.status(),404);assert.equal(r.headers()['cache-control'],'no-store');
      }
      const raw=await clientUpload(fixture.foreign,process.env.PF_PPTX_CI_FIXTURE);
      assert.equal(raw.status(),404);
      await button('Đăng xuất').click();await p.getByLabel('Access token').waitFor();
      assert.equal(await p.evaluate(()=>localStorage.length+sessionStorage.length),0);
      assert.equal((await p.locator('body').textContent()).includes('SYNTHETIC_PRIVATE_NOTE'),false);
      assert.deepEqual(errors,[]);
    });
    assert.deepEqual(cases.map(x=>x.id),Array.from({length:6},(_,i)=>'WI-0'+(i+1)));
    assert.equal(screenshots.length,6);assert.equal(new Set(screenshots.map(s=>s.sha256)).size,6);
    fs.writeFileSync(path.join(evidence,'web-pptx-acceptance.json'),JSON.stringify({status:'PASS',feature:'F002-07',checkout,cases,screenshots,realBackend:true,realParser:true,viewportWidths:[375,1440],sourceNotPersisted:true},null,2)+'\n');
    console.log('PF_WEB_PPTX_PASS: 6 cases, 6 PNGs');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
