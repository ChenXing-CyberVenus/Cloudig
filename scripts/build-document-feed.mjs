import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const digest = b => createHash('sha256').update(b).digest('hex');
export async function documentFeed(root) {
  const topics = {};
  for (const name of ['platforms','bookmark','features','standard','history']) {
    const contents = [name+'-zh-CN', name+'-en'];
    if (name==='history') contents.push('history-dialogues');
    if (name==='platforms') contents.push('examples');
    const paths=new Set();
    for (const key of contents) {
      const file='content/'+key+'.json', text=await readFile(path.join(root,file),'utf8');
      paths.add(file);
      for(const [,asset] of text.matchAll(/\/pages\/document\/(assets\/(?:bookmark-guide\/|history-articles\/)?[A-Za-z0-9_-]+\.(?:webp|png|jpg))/gu)) paths.add(asset);
      const doc=JSON.parse(text);
      if(name==='features')for(const pair of Object.values(doc.images))for(const image of Object.values(pair)){
        if(!/^[\w/-]+\.(?:webp|png|jpg)$/u.test(image.file))throw Error('Invalid guide image');
        paths.add('assets/function-guide/'+image.file);
      }
    }
    const files=await Promise.all([...paths].sort().map(async p=>{
      const bytes=await readFile(path.join(root,p));return {path:p,bytes:bytes.length,sha256:digest(bytes)};
    }));
    const id=digest(files.map(f=>f.path+' '+f.bytes+' '+f.sha256+'\n').join(''));
    topics[name]={id,minimum:'1.0.14',files};
  }
  return {format:'cloudig/document-feed/1',topics};
}
export async function packageDocumentFeed(root){
  await writeFile(path.join(root,'document-feed.json'),JSON.stringify(await documentFeed(root))+'\n');
}
