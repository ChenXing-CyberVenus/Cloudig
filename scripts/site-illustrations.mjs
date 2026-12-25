import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {unzipSync} from 'fflate';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const hash=b=>createHash('sha256').update(b).digest('hex');
// A WebP replacement is valid only for its exact original. New illustrations
// not covered by the reviewed set pass through without conversion.
export async function illustrations(root){
  const file=path.join(root,'artifacts/v1-public-edition/Cloudig-DocumentImages.zip');
  const bytes=await readFile(file).catch(e=>{if(e.code!=='ENOENT')throw e});
  const changes=new Map();
  if(bytes){
    assert.equal(hash(bytes),'d7caa2439c1ddbe16cb16fb3dc3e4e36b6ece61ff1338d828622e3a83ed733ae');
    const zip=unzipSync(bytes);
    for(const row of JSON.parse(Buffer.from(zip['images.json'])).images){
      if(!/^pages\/document\/assets\/(?:bookmark-guide\/|history-articles\/|function-guide\/)/u.test(row.from)
        &&row.from!=='pages/document/assets/anthropic-mail.png')continue;
      const original=await readFile(path.join(root,'src/ui/shell',row.from)).catch(e=>{if(e.code!=='ENOENT')throw e});
      if(!original||hash(original)!==row.source)continue;
      assert.equal(hash(zip[row.to]),row.sha);
      assert.equal(row.to,row.from.replace(/\.\w+$/u,'.webp'));
      changes.set(row.from,{path:row.to,bytes:zip[row.to]});
    }
  }
  return (name,data)=>{
    if(changes.has(name))return changes.get(name);
    if(!name.startsWith('pages/document/content/'))return {path:name,bytes:data};
    let json=data.toString('utf8');
    for(const [from,row] of changes){
      if(from===row.path)continue;
      json=json.replaceAll('/'+from,'/'+row.path);
      const prefix='pages/document/assets/function-guide/';
      if(name.includes('features-')&&from.startsWith(prefix))json=json.replaceAll('"'+from.slice(prefix.length)+'"','"'+row.path.slice(prefix.length)+'"');
    }
    return {path:name,bytes:Buffer.from(json)};
  };
}
