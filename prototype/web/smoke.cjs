// UI smoke only. No production security or cross-device claim.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const routes=['login','dashboard','rooms','create','editor','aiquiz','lobby','presenter','projector','join','live','review','materials','quiz','questions','feedback','reports','settings'];
const origin='http://localhost:8080/';
// Fail immediately on inline script syntax errors rather than waiting for DOM timeout.
const source=fs.readFileSync('index.html','utf8');
const inline=source.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(inline,'missing prototype script');
new Function(inline[1]);
console.log('PASS: inline JavaScript syntax');
const url=(view,actor='A',room='A1B2C3')=>origin+'?view='+view+'&actor='+actor+'&room='+room;
(async()=>{
  fs.mkdirSync('evidence',{recursive:true});
  const browser=await chromium.launch({headless:true});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:960}});
    const page=await context.newPage();const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error('Browser error:',e.message);});
    for(const width of [1440,390,375,768,1024]){
      await page.setViewportSize({width,height:width<800?844:960});
      for(const view of routes){
        console.log('Checking '+width+'px / '+view);
        const response=await page.goto(url(view));
        assert.ok(response&&response.ok(),'HTTP error: '+view);
        try { await page.locator('#main').waitFor({timeout:10000}); } catch(e) { throw new Error('Route '+view+' at '+width+'px failed: '+errors.join('; '), {cause:e}); }
        const dims=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth}));
        assert.ok(dims.scroll<=dims.width+2,view+' horizontal overflow at '+width+': '+JSON.stringify(dims));
        if(width===1440||width===390)await page.screenshot({path:'evidence/'+width+'-'+view+'.png',fullPage:true});
      }
    }
    assert.deepEqual(errors,[],'page errors');
    await page.setViewportSize({width:1440,height:960});
    await page.goto(url('aiquiz'));await page.locator('[data-act="approve"]').click();
    await page.goto(url('presenter'));
    const viewer=await context.newPage(), other=await context.newPage(), projection=await context.newPage();
    await viewer.goto(url('review'));await viewer.locator('[data-act="view:1"]').click();
    await other.goto(url('live','B'));await projection.goto(url('projector'));
    await page.locator('[data-act="jump:5"]').click();
    await viewer.waitForFunction(()=>document.querySelector('#mini-slide')?.textContent.includes('Tổng kết'));
    assert.ok((await viewer.locator('.review-layout .slide').first().textContent()).includes('Nhìn thấy ghế trống'));
    assert.equal(await viewer.locator('[data-act="view:4"]').isDisabled(),true);
    await other.waitForFunction(()=>document.querySelector('.slide')?.textContent.includes('Tổng kết'));
    await projection.waitForFunction(()=>document.querySelector('.slide')?.textContent.includes('Tổng kết'));
    await page.locator('[data-act="prev"]').click();
    await viewer.waitForFunction(()=>!document.querySelector('[data-act="view:4"]').disabled);
    await viewer.locator('[data-act="togglemini"]').click();
    assert.equal(await viewer.locator('#mini-slide').isHidden(),true);
    assert.equal(await viewer.locator('#mini-status').isVisible(),true);
    await viewer.locator('[data-act="togglemini"]').click();
    assert.equal(await viewer.locator('#mini-slide').isVisible(),true);
    await page.locator('[data-act="openquiz"]').click();
    await viewer.goto(url('quiz'));await other.goto(url('quiz','B'));
    await viewer.locator('[data-act="answer:1"]').click();await viewer.locator('[data-act="submit"]').click();
    await other.locator('[data-act="answer:0"]').click();await other.locator('[data-act="submit"]').click();
    await page.waitForFunction(()=>document.body.textContent.includes('2 lượt nộp'));
    assert.equal(await viewer.locator('[data-act="submit"]').count(),0);
    page.on('dialog',d=>d.accept());
    await page.locator('[data-act="closequiz"]').click();
    await viewer.waitForFunction(()=>document.body.textContent.includes('Chờ giảng viên công bố kết quả'));
    assert.equal(await projection.locator('.public-result').count(),0);
    await page.locator('[data-act="publish"]').click();
    await projection.locator('.public-result').waitFor();
    await viewer.locator('.public-result').waitFor();
    await viewer.screenshot({path:'evidence/quiz-published.png',fullPage:true});
    await viewer.goto(url('questions'));await viewer.locator('#question').fill('Câu hỏi kiểm thử riêng');await viewer.locator('[data-act="ask"]').click();
    assert.ok(!(await viewer.locator('#main').textContent()).includes('Câu hỏi kiểm thử riêng'));
    await page.goto(url('feedback'));await page.locator('[data-act="moderate:0"]').click();
    await viewer.waitForFunction(()=>document.querySelector('#main').textContent.includes('Câu hỏi kiểm thử riêng'));
    await page.goto(url('presenter','A','LAB002'));assert.ok((await page.locator('.slide').first().textContent()).includes('Một ghế, hai người mua'));
    assert.deepEqual(errors,[]);
    console.log('PASS: route rendering, viewport overflow, review/jump/follow, quiz lifecycle, moderation and room demo state.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
