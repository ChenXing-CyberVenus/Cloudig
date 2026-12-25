import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {unzipSync} from 'fflate';
import {packExamples} from '../../../scripts/pack-platform-examples.mjs';
import {unpackExample} from '../../../scripts/unpack-platform-examples.mjs';
import {bundle} from '../../../scripts/bundle-platform-examples.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('distribution restores exact files, requests shared data once, and rejects corrupt packs',async t=>{
  const work=mkdtempSync(path.join(tmpdir(),'cloudig-pack-test-'));
  t.after(()=>rmSync(work,{recursive:true}));
  const out=path.join(work,'published'),archive=path.join(work,'bundle');
  const approval=path.join(work,'approval.json');
  const examples=[],entries=[],expected=new Map();
  const b64=Buffer.alloc(196608*2+13,119).toString('base64');
  const unique=Buffer.alloc(19000,177).toString('base64');
  for(const profile of ['light','full']){
    const id='example-'+sha(profile).slice(0,20);
    const file='范例-'+profile+'.html';
    function save(rel,text){
      const bytes=Buffer.from(text);
      const full=path.join(work,rel);
      mkdirSync(path.dirname(full),{recursive:true});
      writeFileSync(full,bytes);
      expected.set(rel,bytes);
      return {path:rel,sha256:sha(bytes),bytes:bytes.length};
    }
    const html=save('html/'+file,'\uFEFF<!doctype html>\r\n汉字\r\n"'+b64+'"\n"'+b64+'"\n'+(profile==='full'?unique:'')+'!');
    const record=save('records/'+id+'.json',JSON.stringify({profile,payload:b64,attachment:profile==='full'?unique:null}));
    entries.push({profile,platform:'sample',scenario:'variant',outputFile:file,outputBytes:html.bytes,outputSha256:html.sha256});
    examples.push({id,profile,platform:'sample',record,html:{...html,file}});
  }
  writeFileSync(approval,JSON.stringify({entries}));
  writeFileSync(path.join(work,'examples.json'),JSON.stringify({format:'cloudig/public-examples/1',examples}));
  const receipt=packExamples(work,approval,out);
  assert.ok(receipt.stored<receipt.raw/3);
  bundle(out,archive);
  const zipped=unzipSync(readFileSync(path.join(archive,'Cloudig-Examples.zip')));
  const index=JSON.parse(new TextDecoder().decode(zipped['index.json']));
  const reads=[];
  for(const file of index.files){
    const used=new Set();
    const result=await unpackExample(index,file,async hash=>{
      assert(!used.has(hash));used.add(hash);return zipped[hash+'.bin'];
    });
    assert.ok(expected.get(file.path).equals(result));
    reads.push(used);
  }
  assert(reads[0].intersection(reads[3]).size>0);
  assert(reads[3].intersection(reads[2]).difference(reads[0].union(reads[1])).size>0);
  const first=index.files[0],get=h=>zipped[h+'.bin'];
  await assert.rejects(()=>unpackExample(index,first,h=>get(h).slice(1)));
  await assert.rejects(()=>unpackExample(index,first,h=>{const b=get(h).slice();b[0]^=1;return b;}));
  first.sha256='0'.repeat(64);
  await assert.rejects(()=>unpackExample(index,first,get));
  first.parts[0][1]=-1;
  await assert.rejects(()=>unpackExample(index,first,()=>assert.fail('invalid range read')),/damaged/);
  entries[0].outputSha256='0'.repeat(64);
  writeFileSync(approval,JSON.stringify({entries}));
  assert.throws(()=>packExamples(work,approval,path.join(work,'rejected')),/strictly equal/);
});
