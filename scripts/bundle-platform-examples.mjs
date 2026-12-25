// Browser-friendly local review of the compressed static files. The ZIP only
// transports stored shards. The viewer pins the index and byte ranges at build
// time and never parses ZIP paths or uploads, opens, or runs example HTML.
import {zipSync} from 'fflate';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {unpackExample} from './unpack-platform-examples.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
export function bundle(input,output){
  const dir=path.dirname(fileURLToPath(import.meta.url));
  const data=readFileSync(path.join(input,'index.json'));
  const index=JSON.parse(data);
  const files={'index.json':data};
  for (const {sha256,bytes} of index.packs){
    assert.match(sha256,/^[a-f0-9]{64}$/);
    const key=sha256+'.bin';
    const b=readFileSync(path.join(input,key));
    assert.equal(hash(b),sha256);assert.equal(b.length,bytes);
    files[key]=b;
  }
  const bytes=Buffer.from(zipSync(files,{level:0,mtime:new Date(2000,0,1)}).buffer);
  let cursor=0;
  const offsets=Object.entries(files).map(([name,b])=>{
    assert.equal(bytes.readUInt32LE(cursor),0x04034b50);
    assert.equal(bytes.readUInt16LE(cursor+8),0);
    const nameEnd=cursor+30+bytes.readUInt16LE(cursor+26);
    assert.equal(bytes.subarray(cursor+30,nameEnd).toString(),name);
    const start=nameEnd+bytes.readUInt16LE(cursor+28);
    cursor=start+b.length;
    assert(bytes.subarray(start,cursor).equals(b));
    return start;
  });
  assert.equal(bytes.readUInt32LE(cursor),0x02014b50);
  const meta={offsets,bytes:bytes.length,indexBytes:data.length,digest:hash(data),files:index.files.length};
  const page=readFileSync(path.join(dir,'example-review.html'),'utf8')
    .replace('/*DECODER*/',()=>unpackExample.toString())
    .replace('/*BUNDLE*/null',()=>JSON.stringify(meta));
  mkdirSync(output);
  writeFileSync(path.join(output,'Cloudig-Examples.zip'),bytes,{flag:'wx'});
  writeFileSync(path.join(output,'打开范例.html'),page,{flag:'wx'});
  return {sha256:hash(bytes),bytes:bytes.length,entries:offsets.length,viewer:Buffer.byteLength(page)};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(JSON.stringify(bundle(process.argv[2],process.argv[3])));
}
