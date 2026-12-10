import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptSnapshot,parseHint,parseJoin,parseSlide,parseSnapshot,viewSelection} from '../app/join/state.ts';
const sid='10000000-0000-0000-0000-000000000001',other='10000000-0000-0000-0000-000000000002';
const ids=[1,2,3,7].map(n=>'20000000-0000-0000-0000-00000000000'+n);
const slide=id=>({slideId:id,title:'Authorized',body:'Text',authorizedAssetIds:[]});
const released=(i,ordinal)=>({slideId:ids[i],ordinal});
const first=released(0,1),second=released(1,2),last=released(3,7);
const live=(sequence,entries,current)=>({sessionId:sid,state:'live',sequence,currentSlideId:current,currentSlide:slide(current),releasedSlides:entries});
test('only exact released list; jump leaves skipped IDs absent and review remains independent',()=>{
  const one=parseSnapshot(live(0,[first],ids[0]),sid);
  const jumped=parseSnapshot(live(2,[first,last],ids[3]),sid);
  assert.deepEqual(acceptSnapshot(one,jumped,2),jumped);
  assert.deepEqual(viewSelection(jumped,ids[0]),{mode:'review',slideId:ids[0]});
  assert.deepEqual(viewSelection(jumped,ids[2]),{mode:'follow',slideId:ids[3]});
  assert.deepEqual(viewSelection(jumped,null),{mode:'follow',slideId:ids[3]});
  const back=parseSnapshot(live(3,[first,last],ids[0]),sid);
  assert.deepEqual(viewSelection(back,ids[3]),{mode:'review',slideId:ids[3]});
  assert.equal(acceptSnapshot(jumped,live(4,[first],ids[0]),4),null);
});
test('watermark, duplicate/older hints and stale HTTP responses cannot regress state',()=>{
  const current=parseSnapshot(live(2,[first,second,last],ids[3]),sid);
  assert.equal(acceptSnapshot(current,live(1,[first,second],ids[1]),2),null);
  assert.equal(acceptSnapshot(current,live(2,[first,second,last],ids[3]),4),null);
  assert.equal(acceptSnapshot(current,live(3,[first,second,last],ids[0]),4),null);
  assert.equal(acceptSnapshot(current,live(2,[first,second,last],ids[0]),2),null);
  assert.ok(acceptSnapshot(current,live(4,[first,second,last],ids[0]),4));
  assert.equal(acceptSnapshot(current,{sessionId:other,state:'ended',sequence:9},4),null);
  assert.equal(acceptSnapshot(current,{sessionId:sid,state:'ended',sequence:2},2),null);
  assert.deepEqual(acceptSnapshot(current,{sessionId:sid,state:'ended',sequence:5},4),{sessionId:sid,state:'ended',sequence:5});
  const hint={sessionId:sid,sequence:4,kind:'session.changed'};
  assert.deepEqual(parseHint(hint,sid,'session.changed'),hint);
  for(const bad of [{...hint,sessionId:other},{...hint,sequence:-1},{...hint,sequence:1.5},{...hint,body:'hidden'},{...hint,kind:'session.ended'}])assert.equal(parseHint(bad,sid,'session.changed'),null);
});
test('reject private fields, malformed scope, unreleased current and unsorted or duplicate releases',()=>{
  for(const bad of [
    {...live(0,[first],ids[0]),speakerNotes:'private'},
    {...live(0,[first],ids[0]),sessionId:other},
    live(0,[first],ids[1]),
    live(0,[last,first],ids[0]),
    live(0,[first,{slideId:ids[0],ordinal:2}],ids[0]),
    {...live(0,[first],ids[0]),currentSlide:{...slide(ids[0]),speakerNotes:'private'}}
  ])assert.throws(()=>parseSnapshot(bad,sid));
  assert.throws(()=>parseSlide({...slide(ids[0]),nextSlide:'secret'}));
  assert.throws(()=>parseSnapshot({sessionId:sid,state:'ended',sequence:1,currentSlide:slide(ids[0])},sid));
  const response={sessionId:sid,membershipId:other,role:'participant',token:'pfg1_'+'A'.repeat(43),expiresAt:new Date(Date.now()+60000).toISOString(),snapshot:live(0,[first],ids[0])};
  assert.equal(parseJoin(response).role,'participant');
  assert.throws(()=>parseJoin({...response,role:'host'}));
  assert.throws(()=>parseJoin({...response,expiresAt:new Date(0).toISOString()}));
});
