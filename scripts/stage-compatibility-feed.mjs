// Prepare a clean, public-only tree. No working tree, recipe, credentials or Git history is copied.
import assert from 'node:assert/strict';
import {createHash, verify} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {join, resolve, dirname} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {assemble, checkHost} from './build-compatibility-update.mjs';

const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
export function stage(out,inputs,publicKey) {
  assert(inputs.length && !existsSync(out),'Use a new output folder');
  const contents=new Map(), indexes=new Map();
  for (const [recipeFile,batchRoot] of inputs) {
    const recipe=JSON.parse(readFileSync(recipeFile,'utf8'));
    checkHost(recipe.base,recipe.next);
    const {payload,manifest,review}=assemble(recipe);
    const raw=readFileSync(join(batchRoot,'latest.json'));
    const envelope=JSON.parse(raw);
    assert.deepEqual(Object.keys(envelope),['payload','signature']);
    assert.equal(envelope.payload,payload.toString('base64'),'Stale recipe or files');
    const signature=Buffer.from(envelope.signature,'base64');
    assert.equal(signature.toString('base64'),envelope.signature);
    assert(verify('sha256',Buffer.concat([Buffer.from('Cloudig/compat/1\n'),payload]),
      {key:publicKey,dsaEncoding:'ieee-p1363'},signature),'Wrong signer');
    const {host,baseline,sequence,files}=manifest;
    const path=host+'/'+baseline+'/latest.json';
    assert(!indexes.has(path),'Conflicting baselines');
    for (const file of files) {
      const parts=file.parts.map(({hash,size})=>{
        const bytes=readFileSync(join(batchRoot,'blocks',hash));
        assert(bytes.length===size && sha(bytes)===hash,'Bad compressed block');
        contents.set(host+'/blocks/'+hash,bytes);
        return bytes;
      });
      const data=gunzipSync(Buffer.concat(parts),{maxOutputLength:file.size});
      assert(data.length===file.size && sha(data)===file.hash && data.equals(readFileSync(join(recipe.next,file.name))),
        'Rebuilt file differs from the reviewed target: '+file.name);
    }
    indexes.set(path,Buffer.from(JSON.stringify(envelope)));
    console.log({host,baseline,sequence,review,files:files.length});
  }
  for(const [name,data] of [...contents,...indexes]) {
    const path=join(out,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,data,{flag:'wx'});
  }
  return {blocks:contents.size,bytes:[...contents.values()].reduce((n,b)=>n+b.length,0),manifests:indexes.size};
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [out,...args]=process.argv.slice(2);
  assert(out && args.length && args.length%2===0,'Usage: new-folder recipe signed-folder [recipe signed-folder ...]');
  const inputs=[];
  for(let i=0;i<args.length;i+=2)inputs.push([args[i],args[i+1]]);
  console.log(stage(out,inputs,readFileSync(new URL('../release/compatibility-public.pem',import.meta.url))));
}
