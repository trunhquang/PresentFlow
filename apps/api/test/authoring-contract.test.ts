import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {AuthError} from '../src/auth/errors.js';
import {DRAFT_LIMITS,SLIDE_TEMPLATES,parseCreateDeck,parseExpectedVersion,parseDraftSave} from '../src/authoring/contract.js';
const invalid=(e:unknown)=>e instanceof AuthError&&e.status===422&&e.code==='INVALID_INPUT';
const slide=(slideId:string|null=null)=>({slideId,title:'Tiêu đề',body:'Dòng 1\r\nDòng 2',speakerNotes:'Riêng tư',template:'content'});
const save=(slides:unknown[]=[slide()])=>({expectedDraftVersion:1,title:'Workshop',slides});
test('authoring contract accepts Unicode, canonical IDs, exact ordering and all templates',()=>{
  const id=randomUUID().toUpperCase();
  const parsed=parseDraftSave(save(SLIDE_TEMPLATES.map((template,i)=>({...slide(i===0?id:null),template}))));
  assert.equal(parsed.slides[0]?.slideId,id.toLowerCase());assert.equal(parsed.slides[0]?.body,'Dòng 1\nDòng 2');
  assert.deepEqual(parsed.slides.map(x=>x.template),SLIDE_TEMPLATES);assert.equal(parseCreateDeck({title:'🧪'.repeat(200)}).title.length,400);
  assert.equal(parseExpectedVersion({expectedDraftVersion:2147483647}).expectedDraftVersion,2147483647);
});
test('authoring contract fails closed on injected fields, invalid versions and duplicate IDs',()=>{
  for(const v of [null,[],{...save(),role:'host'},{...save(),approvedAt:null},{...save(),expectedDraftVersion:0},{...save(),expectedDraftVersion:1.5},{...save(),expectedDraftVersion:'1'},{...save(),expectedDraftVersion:2147483648}])assert.throws(()=>parseDraftSave(v),invalid);
  const id=randomUUID();
  for(const s of [[slide(id),slide(id.toUpperCase())],[{...slide(),slideId:'bad'}],[{...slide(),ordinal:1}],[{...slide(),correctAnswer:'private'}],[{...slide(),template:'unknown'}]])assert.throws(()=>parseDraftSave(save(s)),invalid);
  assert.throws(()=>parseCreateDeck({title:'x',ownerUserId:id}),invalid);
  assert.throws(()=>parseExpectedVersion({expectedDraftVersion:1,approvedAt:'now'}),invalid);
});
test('authoring contract rejects oversize, blank or unsafe scalar input without truncating',()=>{
  for(const s of [[],Array.from({length:61},()=>slide()),[{...slide(),title:'  '}],[{...slide(),title:'😀'.repeat(201)}],[{...slide(),body:'😀'.repeat(8001)}],[{...slide(),speakerNotes:'x'.repeat(8001)}],[{...slide(),body:'\ud800'}],[{...slide(),body:'a\u0000b'}],[{...slide(),title:'a\nb'}]])assert.throws(()=>parseDraftSave(save(s)),invalid);
  const full=Array.from({length:60},()=>({...slide(),body:'😀'.repeat(8000),speakerNotes:'x'.repeat(8000)}));
  const result=parseDraftSave(save(full));assert.equal(result.slides.length,60);assert.equal(Array.from(result.slides[59]!.body).length,8000);
  const allEscaped=JSON.stringify(save(Array.from({length:60},()=>({...slide(),title:'😀'.repeat(200),body:'😀'.repeat(8000),speakerNotes:'😀'.repeat(8000)})))).replace(/😀/gu,'\\ud83d\\ude00');
  assert.ok(Buffer.byteLength(allEscaped)>8*1024*1024);assert.ok(Buffer.byteLength(allEscaped)<=DRAFT_LIMITS.requestBytes);
});
test('shared authoring schema records the same version, size, enum and strict keys',async()=>{
  const schema=JSON.parse(await readFile(new URL('../../../../contracts/authoring.schema.json',import.meta.url),'utf8'));
  const d=schema.$defs;
  assert.equal(d.version.maximum,DRAFT_LIMITS.version);assert.equal(d.title.maxLength,DRAFT_LIMITS.title);assert.equal(d.body.maxLength,DRAFT_LIMITS.body);assert.equal(DRAFT_LIMITS.body,DRAFT_LIMITS.notes);
  assert.deepEqual(d.template.enum,SLIDE_TEMPLATES);assert.equal(d.saveDraft.properties.slides.maxItems,DRAFT_LIMITS.slides);
  for(const k of ['createDeck','expectedVersion','editableSlide','saveDraft','draftSlide','draftView','draftSummary','draftPage','error'])assert.equal(d[k].additionalProperties,false);
  assert.deepEqual(d.editableSlide.required,Object.keys(slide()));assert.deepEqual(d.saveDraft.required,['title','expectedDraftVersion','slides']);
});
