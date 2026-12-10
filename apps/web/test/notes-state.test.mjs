import test from 'node:test';
import assert from 'node:assert/strict';
import {fresh,dirty,edit,parseNote,readResult,beginSave,saved,resolve,validBody,MAX_NOTE_VERSION} from '../app/join/notes-state.ts';
const note=(body,version)=>({body,version});
const initial=()=>readResult(fresh(),note('',0),0);
test('virtual version zero; exact save capture preserves typing during in-flight request',()=>{
  let e=initial();assert.equal(dirty(e),false);
  e=edit(e,'first',100);assert.equal(e.due,900);assert.equal(dirty(e),true);
  e=beginSave(e);assert.deepEqual(e.pending,{body:'first',expectedVersion:0});
  e=edit(e,'newer typing',200);
  e=saved(e,note('first',1),300);
  assert.equal(e.draft,'newer typing');assert.deepEqual(e.ack,note('first',1));assert.equal(dirty(e),true);
  e=beginSave(e);assert.deepEqual(e.pending,{body:'newer typing',expectedVersion:1});
  e=saved(e,note('newer typing',2),400);assert.equal(dirty(e),false);
});
test('lost response acknowledges exact commit or retries identical pending payload',()=>{
  const e=beginSave(edit(initial(),'pending',0));
  const typed=edit(e,'new draft',50);
  const recovered=readResult(typed,note('pending',1),100);
  assert.equal(recovered.pending,null);assert.equal(recovered.draft,'new draft');assert.equal(recovered.ack.version,1);
  const notCommitted=readResult(typed,note('',0),100);
  assert.deepEqual(beginSave(notCommitted).pending,{body:'pending',expectedVersion:0});
  assert.throws(()=>saved(typed,note('wrong',1),100));
  assert.throws(()=>saved(typed,note('pending',2),100));
});
test('conflicts require explicit choice and preserve the draft',()=>{
  const base=readResult(fresh(),note('base',4),0);
  const e=beginSave(edit(base,'local',100));
  const conflict=readResult(e,note('server',5),200);
  assert.equal(conflict.draft,'local');assert.deepEqual(conflict.conflict,note('server',5));
  assert.equal(beginSave(conflict).pending,null);
  const keep=resolve(conflict,'draft',300);
  assert.deepEqual(beginSave(keep).pending,{body:'local',expectedVersion:5});
  const server=resolve(conflict,'server',300);
  assert.equal(server.draft,'server');assert.equal(dirty(server),false);
  assert.throws(()=>readResult(base,note('old',3),0));
  assert.throws(()=>readResult(base,note('different',4),0));
});
test('strict response shape, Unicode scalar bounds, exhausted version and empty clear',()=>{
  for(const bad of [null,{},note('not empty',0),note('x',-1),note('x',1.5),note('x',MAX_NOTE_VERSION+1),note('\u0000',1),note('\uD800',1),{...note('x',1),membershipId:'private'}])assert.throws(()=>parseNote(bad));
  assert.equal(validBody('🐎'.repeat(50000)),true);assert.equal(validBody('🐎'.repeat(50001)),false);
  const exhausted=beginSave(edit(readResult(fresh(),note('old',MAX_NOTE_VERSION),0),'new',0));
  assert.equal(exhausted.blocked,true);assert.equal(exhausted.pending,null);
  const clear=beginSave(edit(readResult(fresh(),note('old',3),0),'',0));
  assert.deepEqual(clear.pending,{body:'',expectedVersion:3});assert.equal(dirty(saved(clear,note('',4),0)),false);
});
