// Design-only: no real backend, AI, import, Flutter or product QA claims.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 const p=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const root='http://localhost:8080/authoring/';
 const out='evidence/authoring';fs.mkdirSync(out,{recursive:true});
 const shot=async n=>p.screenshot({path:out+'/'+n+'.png',fullPage:true});
 const text=async(id,value)=>assert.ok((await p.locator('#'+id).textContent()).includes(value),id+' expected '+value);
 const click=async id=>p.locator('#'+id).click();
 const assertDisabled=async id=>assert.equal(await p.locator('#'+id).isDisabled(),true,id);
 try{
  await p.goto(root);await shot('01-source');
  const initial=await p.locator('#paste').inputValue();await p.locator('#paste').fill('x'.repeat(201));await click('create-manual');assert.equal(await p.locator('#author').isVisible(),false);assert.equal(await p.locator('#paste').inputValue(),'x'.repeat(201));await p.locator('#paste').fill(initial);
  await click('create-manual');await text('slide-count','3 slide');await shot('02-editor-desktop');
  await p.locator('#title').fill('Demo bản nháp');await click('add');await text('slide-count','4 slide');
  await click('up');await click('down');await click('remove');await text('slide-count','3 slide');
  await click('suggest');await shot('03-ai-compare');
  await p.locator('#body').fill('Nội dung thay đổi');await assertDisabled('apply');await text('ai-status','đã cũ');await click('reject');
  await click('rewrite');await click('apply');await text('state','Chưa lưu');
  await click('offline');await assertDisabled('save');await assertDisabled('approve');await shot('04-offline');
  await click('offline');await click('conflict');await assertDisabled('save');await click('resolve');await click('save');await text('state','Đã lưu');
  await click('approve');await assertDisabled('confirm-approval');await p.locator('#ack').check();await shot('05-approval');await click('confirm-approval');await text('state','Đã duyệt');await assertDisabled('title');await shot('06-approved');
  await click('clone');await text('state','Chưa lưu');assert.equal(await p.locator('#title').isEditable(),true);
  await p.goto(root);await p.locator('[data-source="topic"]').click();await click('topic-error');await text('topic-status','không khả dụng');await click('generate');await shot('07-ai-generate');await click('apply-topic');await text('slide-count','6 slide');
  await p.goto(root);await p.locator('[data-source="pptx"]').click();await click('import-error');await text('import-status','từ chối');await click('sample-import');await assertDisabled('apply-import');await p.locator('#import-ack').check();await shot('08-import-review');await click('apply-import');await text('slide-count','3 slide');
  for(const width of [1440,1024,768,390,375]){
    await p.setViewportSize({width,height:width<700?844:1000});
    if(width<651){await p.locator('.phone-nav [data-phone="outline"]').click();await shot('09-mobile-outline-'+width);await p.locator('.phone-nav [data-phone="edit"]').click();}
    const dim=await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(dim.scroll<=dim.width+2,'overflow '+width);await shot('10-editor-'+width);
    if(width<651){await p.locator('.phone-nav [data-phone="assist"]').click();await click('suggest');await shot('11-mobile-ai-'+width);await click('reject')}
  }
  assert.deepEqual(errors,[]);console.log('PF_F002_DESIGN_PASS: responsive browser mock only, manual/topic/import/review/stale/approval/clone; no real AI/PPTX/Flutter');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
