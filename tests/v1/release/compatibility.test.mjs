import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, verify} from 'node:crypto';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {stage} from '../../../scripts/stage-compatibility-feed.mjs';
import {assemble,seal,slots,checkHost,writeFeed} from '../../../scripts/build-compatibility-update.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
test('publisher requires a frozen host and complete signed component inventory',()=>{
  const root=mkdtempSync('tmp/compatibility-test-');
  try{
    const base=join(root,'base'),next=join(root,'next');
    const put=(root,name,text)=>{ const file=join(root,name);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,text); };
    const payload='component-test';
    const variants=slots.filter(n=>n.startsWith('bookmarks/artifacts/')).map(n=>({artifact:n.slice('bookmarks/artifacts/'.length),bytes:payload.length,sha256:sha(payload)}));
    for(const source of [base,next]) {
      for(const name of slots) put(source,name,payload);
      put(source,'bookmarks/bookmark-package.json',JSON.stringify({platforms:[{variants}]}));
      put(source,'app/runtime-lock.json',JSON.stringify({node:'24',bookmarks:{set:source===base?'old':'new'}}));
      put(source,'app/Cloudig.dll','unchanged');
    }
    const initial={base,next:base,host:'1.0.15',sequence:1,expires:Math.floor(Date.now()/1000)+60,zh:'随包组件',en:'Bundled',source:'a'.repeat(40)};
    assert.throws(()=>assemble(initial),/No changed/);
    assert.deepEqual(assemble({...initial,bootstrap:true}).changed,[]);
    assert.throws(()=>assemble({...initial,bootstrap:true,sequence:2}),/Bootstrap/);
    assert.throws(()=>assemble({...initial,bootstrap:true,next}),/Bootstrap/);
    const name='app/web/pages/reader/reader-conversation.js';
    put(next,name,'Reader correction');
    checkHost(base,next);
    const dated={...initial,next,sequence:2,componentVersion:'2026.12.30.1',zh:'更新',en:'Update'};
    const reviewed=assemble(dated);
    assert.equal(reviewed.manifest.sequence,2);
    assert.equal(reviewed.manifest.zh,'2026.12.30.1 · 更新');
    assert.equal(reviewed.manifest.en,'2026.12.30.1 · Update');
    assert.deepEqual(reviewed.payload,assemble({...dated,componentVersion:undefined,zh:reviewed.manifest.zh,en:reviewed.manifest.en}).payload);
    for(const version of ['2026.02.29.1','2026.12.30.0','2026.12.30.01','2026.12.30','2026.1.1.1'])
      assert.throws(()=>assemble({...dated,componentVersion:version}),/componentVersion/);
    assert.throws(()=>assemble({...dated,zh:'长'.repeat(170)}));
    assert.throws(()=>assemble({...dated,en:reviewed.manifest.en}));
    assert.notEqual(assemble({...dated,sequence:3,componentVersion:'2026.12.30.2'}).review,reviewed.review);
    const b=assemble({base,next,host:'1.0.15',sequence:5,expires:Math.floor(Date.now()/1000)+60,zh:'更新',en:'Update',source:'d'.repeat(40)});
    assert.deepEqual(b.changed,[name]);assert.equal(b.manifest.files.length,45);
    for(const file of b.manifest.files){
      const raw=gunzipSync(Buffer.concat(file.parts.map(p=>b.chunks.get(p.hash))));
      assert.deepEqual(raw,readFileSync(join(next,file.name)));
    }
    const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const signed=JSON.parse(seal(b,privateKey));
    assert(verify('sha256',Buffer.concat([Buffer.from('Cloudig/compat/1\n'),Buffer.from(signed.payload,'base64')]),
      {key:publicKey,dsaEncoding:'ieee-p1363'},Buffer.from(signed.signature,'base64')));
    const feed=join(root,'signed'),recipe=join(root,'recipe.json');
    const settings={...initial,next,sequence:2,zh:'实际更新'};
    const batch=assemble(settings);
    writeFileSync(recipe,JSON.stringify(settings));
    writeFeed(batch,privateKey,feed);
    put(feed,'private.txt','never publish');
    const input=[[recipe,feed]],output=join(root,'staged');
    assert.throws(()=>stage(output,input,generateKeyPairSync('ec',{namedCurve:'prime256v1'}).publicKey),/Wrong signer/);
    const result=stage(output,input,publicKey);
    assert.equal(result.blocks,batch.chunks.size);
    assert.equal(result.manifests,1);
    assert.deepEqual(readFileSync(join(output,settings.host,batch.manifest.baseline,'latest.json')),readFileSync(join(feed,'latest.json')));
    assert.throws(()=>readFileSync(join(output,'private.txt')),/ENOENT/);
    put(feed,'blocks/'+batch.manifest.files[0].parts[0].hash,'broken');
    assert.throws(()=>stage(join(root,'broken'),input,publicKey),/Bad compressed block/);
    put(next,'app/Cloudig.dll','changed');
    assert.throws(()=>checkHost(base,next),/Full release/);
    put(next,'app/Cloudig.dll','unchanged'); put(next,'app/web/runtime/extra.js','new');
    assert.throws(()=>checkHost(base,next),/full release/);
  }finally{rmSync(root,{recursive:true});}
});
