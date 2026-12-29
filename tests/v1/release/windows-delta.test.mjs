import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deltaPlan} from '../../../scripts/windows-delta.mjs';

const file=(path,h)=>({path,bytes:10,sha256:h.repeat(64)});
function receipt(v,versionKey,other,extra=[]){
  const files=[
    file('Cloudig.exe',versionKey),
    file('app/Cloudig.dll',versionKey),
    file('app/Cloudig.Desktop.Core.dll','e'),
    file('app/Cloudig.Bookmarks.dll','b'),
    file('app/doc.js',other),file('docs/guide.md','9'),...extra
  ];
  return {product_version:v,file_count:files.length,files};
}
const a=receipt('1.0.15','1','a'), b=receipt('1.0.16','2','f');
const c=receipt('1.0.19','3','f',[file('docs/addition.md','d')]);
test('one update covers skipped releases, including reverted and newly added files',()=>{
  const plan=deltaPlan(c,[b,a]);
  assert.deepEqual(plan.from,['1.0.15','1.0.16']);
  assert(plan.updates.some(f=>f.path==='app/doc.js'));
  for(const base of [a,b]){
    const disk=new Map(base.files.map(f=>[f.path,f.sha256]));
    for(const f of plan.keep)assert.equal(disk.get(f.path),f.sha256);
    for(const f of plan.updates)disk.set(f.path,f.sha256);
    assert.deepEqual(disk,new Map(c.files.map(f=>[f.path,f.sha256])));
  }
  const again=deltaPlan(receipt('1.0.22','5','a'),[a,b]);
  assert(again.updates.some(f=>f.path==='app/doc.js'));
});
test('rejects ambiguous, untrusted or backwards installer paths and silent removal',()=>{
  for(const key of ['app/../user','Inbox/private.txt','app/optional-components/personal/x','app//x',
    'app/PRN.txt','app/doc.JS','app/sub\\x','docs/{app}','app/movie:secret']){
    assert.throws(()=>deltaPlan(receipt('1.0.16','2','b',[file(key,'d')]),[a]),/member|duplicate/);
  }
  for(const inputs of [[],[a,a],[c],[b]])assert.throws(()=>deltaPlan(b,inputs));
  assert.throws(()=>deltaPlan(receipt('1.0.20','4','b'),[c]),/retired path/);
  const wrong=structuredClone(b);wrong.file_count--;
  assert.throws(()=>deltaPlan(wrong,[a]));
});
