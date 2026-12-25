// Only reviewed public bytes are accepted. The desktop build needs only the
// small catalog committed with its document text. The website needs the ZIP.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { unpackExample } from './unpack-platform-examples.mjs';
import { messageDefinitions } from '../src/core/records/sequence.mts';
import { validateRecord } from '../src/core/records/index.mts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalogFile = path.join(root,'src/ui/shell/pages/document/content/examples.json');
const input = () => process.env.CLOUDIG_EXAMPLE_EDITION || path.join(root,'artifacts/v1-public-edition/Cloudig-Examples.zip');
const readJson = bytes => JSON.parse(Buffer.from(bytes).toString('utf8'));
export async function desktopCatalog(){
  const bytes=await readFile(catalogFile), data=readJson(bytes);
  assert.equal(data.format,'cloudig/public-examples/1');
  assert.equal(data.transport?.format,'cloudig/example-packs/2');
  assert(data.examples.length && new Set(data.examples.map(e=>e.id)).size===data.examples.length);
  for(const language of ['zh-CN','en']){
    const text=await readFile(path.join(root,'src/ui/documents/examples/'+language+'.md'),'utf8');
    const names=[...text.matchAll(/href="examples\/([^"/]+\.html)"/gu)].map(m=>decodeURIComponent(m[1]));
    assert.deepEqual(names.sort(),data.examples.map(e=>e.html.file).sort(),language+' sample links differ from the reviewed edition');
  }
  return data;
}
export async function readEdition(file=input(), approved){
  const bytes=await readFile(file), digest=sha(bytes);
  if(approved) assert.equal(digest,approved.transport.archive_sha256,'Use the reviewed public ZIP for this catalog');
  const files=unzipSync(bytes), table=files['index.json'], index=readJson(table);
  assert.equal(index.format,'cloudig/example-packs/2');
  assert.equal(Object.keys(files).length,index.packs.length+1);
  assert.equal(new Set(index.files.map(f=>f.path)).size,index.files.length);
  const used=new Set(index.files.flatMap(f=>f.parts.map(p=>p[0])));
  for(const [n,p] of index.packs.entries()){
    assert(used.has(n)&&/^[0-9a-f]{64}$/.test(p.sha256)&&p.raw<=33554432);
    const b=files[p.sha256+'.bin'];assert.equal(b?.length,p.bytes);assert.equal(sha(b),p.sha256);
  }
  // Retain just the ZIP framing (local headers and directory). The online
  // full download reuses the same bytes as individual examples.
  const framing=[];let offset=0;
  for(const name of ['index.json',...index.packs.map(p=>p.sha256+'.bin')]){
    assert.equal(bytes.readUInt32LE(offset),0x04034b50);
    assert.equal(bytes.readUInt16LE(offset+8),0,'The independent blocks must be stored verbatim');
    const end=offset+30+bytes.readUInt16LE(offset+26);
    assert.equal(bytes.subarray(offset+30,end).toString(),name);
    const start=end+bytes.readUInt16LE(offset+28);
    framing.push(bytes.subarray(offset,start));
    offset=start+files[name].length;
    assert(bytes.subarray(start,offset).equals(files[name]));
  }
  assert.equal(bytes.readUInt32LE(offset),0x02014b50);
  const envelope=Buffer.concat([...framing,bytes.subarray(offset)]);
  const transport={format:index.format,archive_sha256:digest,archive_bytes:bytes.length,
    framing_sha256:sha(envelope),framing_bytes:envelope.length,sha256:sha(table),bytes:table.length};
  if(approved) {
    assert.deepEqual(transport,approved.transport);
    assert.equal(index.files.length,approved.examples.length*2);
    const lookup=new Map(index.files.map(f=>[f.path,f]));
    for(const e of approved.examples)for(const key of ['html','record']){
      const f=lookup.get(e[key].path);assert.equal(f?.sha256,e[key].sha256);assert.equal(f?.bytes,e[key].bytes);
    }
  }
  const unpack=f=>unpackExample(index,f,hash=>files[hash+'.bin'],(buf,n)=>brotliDecompressSync(buf,{maxOutputLength:n}));
  return {files,index,transport,unpack,envelope};
}
// The source of the bilingual scene labels is the reviewed markdown table.
async function labels(language){
  const md=await readFile(path.join(root,'src/ui/documents/examples/'+language+'.md'),'utf8');
  const map=new Map();
  for(const row of md.split(/\r?\n/)){
    const label=row.match(/^\|\s*([^|]+?)\s*\|/u)?.[1]?.replaceAll('**','');
    if(!label)continue;
    for(const [,file] of row.matchAll(/href="examples\/([^"/]+\.html)"/gu))map.set(decodeURIComponent(file),label);
  }
  return map;
}
export async function prepareEdition(file,expected){
  assert.match(expected,/^[a-f0-9]{64}$/);
  const {transport,unpack,index}=await readEdition(file);
  assert.equal(transport.archive_sha256,expected);
  const zh=await labels('zh-CN'),en=await labels('en'),examples=[];
  const facts=f=>({path:f.path,sha256:f.sha256,bytes:f.bytes});
  for(const f of index.files.filter(f=>f.path.startsWith('html/'))){
    const file=f.path.slice(5),id='example-'+sha(file).slice(0,20);
    const match=/^([^/\\]+?)-(轻装|全量|整树)(?:-([^/\\]+))?\.html$/u.exec(file);
    assert(match&&zh.has(file)&&en.has(file),'Unlisted file '+file);
    const rec=index.files.find(i=>i.path==='records/'+id+'.json'); assert(rec);
    await unpack(f);
    const doc=readJson(await unpack(rec));
    assert(validateRecord('conversation',doc).ok,'Invalid record '+file);
    examples.push({id,platform:doc.platform,platform_name:match[1],scenario:match[3]||'Chat',
      labels:{'zh-CN':zh.get(file),en:en.get(file)},profile:({'轻装':'light','全量':'full','整树':'tree'})[match[2]],
      html:{...facts(f),file},record:{...facts(rec),conversation_id:doc.conversation_id},parser:doc.parser,
      exporter:doc.source.exporter??null,messages:messageDefinitions(doc).length,resources:(doc.resources??[]).filter(r=>r.data_base64).length,limitations:doc.limitations?.length??0});
  }
  assert.equal(index.files.length,examples.length*2);
  assert.equal(zh.size,examples.length);assert.equal(en.size,examples.length);
  examples.sort((a,b)=>[...zh.keys()].indexOf(a.html.file)-[...zh.keys()].indexOf(b.html.file));
  const data={format:'cloudig/public-examples/1',transport,examples};
  await writeFile(catalogFile,JSON.stringify(data)+'\n');
  await desktopCatalog();
  console.log('Reviewed examples:',examples.length,transport.sha256);
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
  if(process.argv[2]==='--prepare')await prepareEdition(input(),process.argv[3]);
  else await readEdition(input(),await desktopCatalog());
}
