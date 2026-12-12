const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const root=process.env.PF_WEB_AUTHORING_EVIDENCE;
assert.ok(root);
const manifest=JSON.parse(fs.readFileSync(path.join(root,'web-authoring-acceptance.json'),'utf8'));
assert.equal(manifest.status,'PASS');assert.equal(manifest.feature,'F002-04');
assert.equal(manifest.checkout,process.env.PF_WEB_AUTHORING_CHECKOUT);assert.match(manifest.checkout,/^[0-9a-f]{40}$/);
assert.equal(manifest.caseCount,10);
assert.deepEqual(manifest.cases,Array.from({length:10},(_,i)=>({id:'WE-'+String(i+1).padStart(2,'0'),status:'PASS'})));
assert.deepEqual(manifest.viewportWidths,[375,390,768,1024,1440]);
for(const k of ['inFlightPreserved','lostAckVerified','offlineVerified','pinnedVerified'])assert.equal(manifest[k],true);
assert.equal(manifest.realBrowserContexts,2);assert.ok(manifest.bridgeAllowed>=4&&manifest.bridgeDenied>=9);
const required=['01-catalog','02-empty','03-manual-saved',...[375,390,768,1024,1440].map(n=>'04-editor-'+n),'05-conflict','06-offline','07-approved','08-clone','09-education'].map(s=>s+'.png');
assert.deepEqual(manifest.screenshots.map(r=>r.file),required);
for(const row of manifest.screenshots){
  const bytes=fs.readFileSync(path.join(root,row.file));
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.readUInt32BE(16),row.width);assert.equal(bytes.readUInt32BE(20),row.height);
  assert.equal(bytes.length,row.bytes);assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256);assert.ok(row.width>=375&&row.height>100);
}
console.log('PF_WEB_AUTHORING_EVIDENCE_VERIFIED: 10 cases, 13 screenshots, exact checkout');
