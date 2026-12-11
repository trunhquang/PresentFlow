// Production browser smoke against Next build + real Fastify + PostgreSQL.
// No API response mocking, except explicit transport-loss injection AFTER commit.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {chromium}=require('playwright');
const fixture=JSON.parse(fs.readFileSync(process.env.PF_E2E_FIXTURE,'utf8'));
const origin='http://127.0.0.1:3100';
const evidence=process.env.PF_E2E_EVIDENCE||'evidence';
fs.mkdirSync(evidence,{recursive:true});
const waitText=(page,locator,text)=>page.waitForFunction(({locator,text})=>document.querySelector(locator)?.textContent.includes(text),{locator,text});
const screenshot=(page,name)=>page.screenshot({path:evidence+'/'+name+'.png',fullPage:true});
const seq=async(page,n)=>page.waitForFunction(n=>document.querySelector('.presenter .heading')?.textContent.includes('Sequence '+n),n);
async function backend(method,path,token,body){
  const r=await fetch(fixture.origin+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:r.status,data:await r.json()};
}
(async()=>{
  const browser=await chromium.launch({headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:960}});
    const page=await context.newPage();const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);
    await page.getByRole('heading',{name:'Bắt đầu buổi học.'}).waitFor();
    await screenshot(page,'01-login-1440');
    const unentitled=await backend('GET','/v1/auth/me',fixture.unentitled);
    assert.equal(unentitled.status,200);assert.equal(unentitled.data.teacherEntitled,false);
    const proxyMe=await context.request.get(origin+'/api/pf/v1/auth/me',{headers:{Authorization:'Bearer '+fixture.unentitled}});
    assert.equal(proxyMe.status(),200);assert.equal((await proxyMe.json()).teacherEntitled,false);
    await page.getByLabel('Access token').fill(fixture.unentitled);
    await page.getByRole('button',{name:'Kết nối người trình bày'}).click();
    const loginError=page.locator('.login-card [role="alert"]');
    await loginError.waitFor();
    const denial=await loginError.textContent();
    assert.ok(denial.includes('không được cấp quyền'), 'Unexpected login message: '+denial);
    await page.getByLabel('Access token').fill(fixture.host);
    await page.getByRole('button',{name:'Kết nối người trình bày'}).click();
    await page.getByRole('button',{name:'Lớp SE01'}).waitFor();
    await page.getByLabel('Chọn bản bài trình chiếu').waitFor();
    assert.ok(!(await page.locator('body').textContent()).includes('FOREIGN_ROOM'));
    assert.ok(!(await page.locator('body').textContent()).includes('DRAFT_NOT_VISIBLE'));
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    await screenshot(page,'02-dashboard-1440');
    await page.getByLabel('Tên phòng mới').fill('Phòng mới kiểm thử');
    await page.getByRole('button',{name:'Tạo phòng',exact:true}).click();
    await page.getByRole('button',{name:'Phòng mới kiểm thử'}).waitFor();
    await page.getByText('Chưa có bản bài trình chiếu đã duyệt trong phòng.',{exact:false}).waitFor();
    await page.getByRole('button',{name:'Lớp SE01'}).click();
    await page.getByLabel('Chọn bản bài trình chiếu').selectOption(fixture.deck.revision);
    await page.getByRole('button',{name:'Bắt đầu trình chiếu'}).click();
    await page.getByTestId('current-stage').waitFor();
    await waitText(page,'[data-testid="current-stage"]','Slide 1');
    await waitText(page,'[data-testid="speaker-notes"]','PRIVATE_NOTES_1');
    await waitText(page,'[data-testid="next-preview"]','Slide 2');
    assert.equal(await page.getByRole('button',{name:'‹ Trước'}).isDisabled(),true);
    await page.waitForFunction(()=>document.querySelector('.slide-image')?.naturalWidth>0);
    await page.getByRole('button',{name:'Mời tham gia'}).click();
    const code=await page.getByTestId('join-code').textContent();assert.match(code,/^[A-HJ-NP-Z2-9]{12}$/);
    await screenshot(page,'03-invite-1440');
    const joined=await backend('POST','/v1/join',undefined,{code,displayName:'Synthetic student'});
    assert.equal(joined.status,201);const student=joined.data.token,id=joined.data.sessionId;
    const endpoint='/v1/sessions/'+id;
    assert.equal((await backend('GET',endpoint+'/presenter',student)).status,403);
    assert.equal((await backend('GET',endpoint+'/slides/'+fixture.deck.slides[1],student)).status,404);
    const studentProxy=await context.request.get(origin+'/api/pf'+endpoint+'/presenter',{headers:{Authorization:'Bearer '+student}});
    assert.equal(studentProxy.status(),403);
    const foreignProxy=await context.request.get(origin+'/api/pf'+endpoint+'/presenter',{headers:{Authorization:'Bearer '+fixture.foreign}});
    assert.equal(foreignProxy.status(),404);
    assert.equal((await context.request.get(origin+'/api/pf/v1/teacher/workspace?ownerId=x',{headers:{Authorization:'Bearer '+fixture.host}})).status(),404);
    assert.equal((await context.request.get(origin+'/api/pf/v1/unknown',{headers:{Authorization:'Bearer '+fixture.host}})).status(),404);
    await page.getByRole('button',{name:'Mời tham gia'}).click();
    for(const width of [1440,1024,768,375]){
      await page.setViewportSize({width,height:width<800?844:960});
      const dims=await page.evaluate(()=>({actual:document.documentElement.scrollWidth,viewport:innerWidth}));
      assert.ok(dims.actual<=dims.viewport+2,'horizontal overflow '+width+': '+JSON.stringify(dims));
      await screenshot(page,'04-presenter-'+width);
    }
    await page.setViewportSize({width:1440,height:960});
    await page.getByRole('button',{name:'Tiếp ›'}).click();
    await waitText(page,'[data-testid="current-stage"]','Slide 2');await seq(page,1);
    await page.getByRole('button',{name:/7 Slide 7/}).click();
    await waitText(page,'[data-testid="current-stage"]','Slide 7');await seq(page,2);
    assert.equal(await page.getByRole('button',{name:'Tiếp ›'}).isDisabled(),true);
    const snap=await backend('GET',endpoint+'/snapshot',student);assert.deepEqual(snap.data.releasedSlides.map(s=>s.ordinal),[1,2,7]);
    assert.equal((await backend('GET',endpoint+'/slides/'+fixture.deck.slides[2],student)).status,404);
    // Another host client commits immediately before this browser command.
    const commandUrl='**/api/pf'+endpoint+'/commands';
    let staleInjected=false;
    await page.route(commandUrl,async route=>{
      if(staleInjected)return route.continue();
      staleInjected=true;const body=route.request().postDataJSON();
      const r=await backend('POST',endpoint+'/commands',fixture.host,{commandId:crypto.randomUUID(),expectedSequence:body.expectedSequence,action:'jump',slideId:fixture.deck.slides[0]});
      assert.equal(r.status,200);await route.continue();
    });
    await page.getByRole('button',{name:'‹ Trước'}).click();
    await page.getByText('Phiên vừa thay đổi.',{exact:false}).waitFor();
    await waitText(page,'[data-testid="current-stage"]','Slide 1');await seq(page,3);
    await page.unroute(commandUrl);
    // Lose only the response, after the real upstream command commits.
    let first,second,drop=true;
    await page.route(commandUrl,async route=>{
      const payload=route.request().postDataJSON();
      if(drop){drop=false;first=payload;const r=await route.fetch();assert.equal(r.status(),200);await route.abort('failed');}
      else{second=payload;await route.continue();}
    });
    await page.getByRole('button',{name:'Tiếp ›'}).click();
    await page.getByRole('button',{name:'Thử lại lệnh'}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Tiếp ›'}).isDisabled(),true);
    await screenshot(page,'05-retry');
    await page.getByRole('button',{name:'Thử lại lệnh'}).click();
    await waitText(page,'[data-testid="current-stage"]','Slide 2');await seq(page,4);
    assert.deepEqual(second,first);
    assert.equal((await backend('GET',endpoint+'/snapshot',student)).data.sequence,4);
    await page.unroute(commandUrl);
    await page.getByRole('button',{name:'‹ Quay lại phòng'}).click();
    await page.getByRole('button',{name:'Tiếp tục phiên'}).waitFor();
    await page.getByRole('button',{name:'Tiếp tục phiên'}).click();
    await waitText(page,'[data-testid="current-stage"]','Slide 2');
    await page.getByRole('button',{name:'Kết thúc phiên'}).click();
    await page.getByRole('alertdialog').waitFor();
    await page.getByRole('button',{name:'Hủy',exact:true}).click();
    assert.equal(await page.getByRole('alertdialog').count(),0);
    await page.getByRole('button',{name:'Kết thúc phiên'}).click();
    await page.getByRole('button',{name:'Xác nhận kết thúc'}).click();
    await page.getByRole('heading',{name:'Phiên đã kết thúc'}).waitFor();
    assert.equal(await page.getByTestId('speaker-notes').count(),0);
    assert.equal(await page.getByTestId('current-stage').count(),0);
    assert.deepEqual((await backend('GET',endpoint+'/snapshot',student)).data,{sessionId:id,state:'ended',sequence:5});
    await screenshot(page,'06-ended');
    await page.getByRole('button',{name:'Đăng xuất'}).click();
    await page.getByLabel('Access token').waitFor();
    assert.ok(!(await page.locator('body').textContent()).includes('PRIVATE_NOTES'));
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: production Presenter login, scoped dashboard/create/start, invite, assets, next/jump, locked content, stale/duplicate recovery, responsive widths, resume/end/logout');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
