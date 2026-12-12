const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const root=process.env.PF_WEB_PPTX_EVIDENCE;
const m=JSON.parse(fs.readFileSync(path.join(root,'web-pptx-acceptance.json'),'utf8'));
assert.equal(m.status,'PASS');assert.equal(m.feature,'F002-07');assert.equal(m.checkout,process.env.PF_WEB_AUTHORING_CHECKOUT);
assert.deepEqual(m.cases.map(c=>[c.id,c.status]),Array.from({length:6},(_,i)=>['WI-0'+(i+1),'PASS']));
assert.equal(m.realParser,true);assert.equal(m.realBackend,true);assert.equal(m.sourceNotPersisted,true);
assert.deepEqual(m.viewportWidths,[375,1440]);
assert.deepEqual(m.screenshots.map(s=>s.file),['01-education-review.png','02-applied.png','03-stale.png','04-mobile-replace.png','05-workshop-applied.png','06-rejected.png']);
for(const s of m.screenshots){
  const b=fs.readFileSync(path.join(root,s.file));
  assert.ok(b.length>1024&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a');
  assert.equal(b.readUInt32BE(16),s.width);assert.equal(b.readUInt32BE(20),s.height);
  assert.equal(b.length,s.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),s.sha256);
}
assert.equal(new Set(m.screenshots.map(s=>s.sha256)).size,6);
console.log('PF_WEB_PPTX_EVIDENCE_VERIFIED: 6 cases, 6 PNGs, exact checkout');
