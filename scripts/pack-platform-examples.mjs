// Static, lossless distribution only. Never parse or run the example contents here.
// Build from the approved public files, not from a user's Library or raw samples.
import {createHash} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const digest = b => createHash('sha256').update(b).digest('hex');
const json = p => JSON.parse(readFileSync(p,'utf8'));
const piece = 196608; // multiple of three; matches the resource segment size
const limit = 8*1024*1024;

function split(bytes, take) {
  // Only decode canonical Base64, with no whitespace or line ending changes.
  // Latin-1 gives byte offsets even when the surrounding text is UTF-8.
  let cursor=0;
  const source=bytes.toString('latin1');
  for (const match of source.matchAll(/[A-Za-z0-9+/]+={0,2}/g)) {
    const s=match[0];
    if(s.length<4096 || s.length%4) continue;
    const raw=Buffer.from(s,'base64');
    if(raw.toString('base64')!==s) continue;
    if(cursor<match.index) take(bytes.subarray(cursor,match.index),false);
    take(raw,true);
    cursor=match.index+s.length;
  }
  if(cursor<bytes.length) take(bytes.subarray(cursor),false);
}

export function packExamples(input,selection,output,{scope='all',htmlOnly=false}={}) {
  const cat=json(path.join(input,'examples.json'));
  const approved=json(selection).entries;
  assert.equal(cat.format,'cloudig/public-examples/1');
  assert.ok(['scene','platform','all'].includes(scope));
  const byName=new Map(approved.map(a=>[a.outputFile,a]));
  assert.equal(byName.size,approved.length);
  assert.deepEqual(cat.examples.map(e=>e.html.file).sort(),[...byName.keys()].sort());
  const targets=[], objects=new Map(), known=new Set();
  function add(entry,format,info,scenario) {
    const rel=info.path;
    assert(/^(?:html|records)\/[^\\/:*?"<>|\x00-\x1f]+\.(?:html|json)$/.test(rel));
    assert(!known.has(rel));known.add(rel);
    const bytes=readFileSync(path.join(input,rel));
    assert.equal(bytes.length,info.bytes);
    assert.equal(digest(bytes),info.sha256);
    const owner=targets.length;
    const file={path:rel,bytes:bytes.length,sha256:info.sha256,parts:[]};
    const bucket=scope==='scene'?scenario:scope==='platform'?entry.platform:'';
    let literalLength=0;
    const literals=[];
    function remember(data) {
      const key=bucket+':'+digest(data);
      let part=objects.get(key);
      if(!part){
        part={data:Buffer.from(data),owners:[]};
        objects.set(key,part);
      } else assert(part.data.equals(data));
      if(part.owners.at(-1)!==owner)part.owners.push(owner);
      return part;
    }
    split(bytes,(buf,isBase64)=>{
      if(!isBase64) {
        file.parts.push({start:literalLength,size:buf.length});
        literals.push(buf); literalLength+=buf.length;
      } else {
        for(let i=0;i<buf.length;i+=piece) file.parts.push({binary:remember(buf.subarray(i,i+piece))});
      }
    });
    const text=Buffer.concat(literals);
    const fragments=[];
    for(let i=0;i<text.length;i+=limit) fragments.push(remember(text.subarray(i,i+limit)));
    targets.push({file,fragments,scenario,platform:entry.platform,format});
  }
  for(const entry of cat.examples) {
    const a=byName.get(entry.html.file);
    assert.equal(entry.html.sha256,a.outputSha256);
    assert.equal(entry.html.bytes,a.outputBytes);
    assert.equal(entry.html.path,'html/'+entry.html.file);
    assert.match(entry.id,/^example-[0-9a-f]{20}$/);
    assert.equal(entry.record.path,'records/'+entry.id+'.json');
    assert.equal(a.profile,entry.profile);
    const scenario=JSON.stringify([a.platform,a.scenario]);
    add(entry,'html',entry.html,scenario);
    if(!htmlOnly)add(entry,'json',entry.record,scenario);
  }
  // An object is combined only with others used by exactly the same files.
  // No Light download brings along a Full-only attachment.
  const groups=new Map();
  for(const obj of objects.values()){
    const key=obj.owners.join(',');
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(obj);
  }
  mkdirSync(output);
  const packs=[], unique=new Map(), stats={all:0,scene:0,platform:0,html:0,json:0};
  for(const group of groups.values()){
    let at=0;
    while(at<group.length){
      let n=0,first=at;
      while(at<group.length && n+group[at].data.length<=limit)n+=group[at++].data.length;
      const members=group.slice(first,at);
      const raw=Buffer.concat(members.map(m=>m.data),n);
      const gz=gzipSync(raw,{level:9});
      const stored=gz.length<raw.length?gz:raw;
      const sha256=digest(stored);
      let index=unique.get(sha256);
      if(index===undefined){
        index=packs.length;unique.set(sha256,index);
        packs.push({sha256,bytes:stored.length,raw:n});
        writeFileSync(path.join(output,sha256+'.bin'),stored,{flag:'wx'});
      }
      const use=members[0].owners.map(i=>targets[i]);
      stats.all+=stored.length;
      for(const k of ['scene','platform'])stats[k]+=stored.length*new Set(use.map(t=>k==='scene'?t.scenario:t.platform)).size;
      for(const k of ['html','json'])if(use.some(t=>t.format===k))stats[k]+=stored.length;
      let offset=0;
      for(const obj of members){
        obj.pack=index;obj.offset=offset;offset+=obj.data.length;
      }
    }
  }
  const files=targets.map(({file,fragments})=>{
    const steps=[];
    // Four fields per slice: pack, raw offset, raw length, Base64 flag.
    for(const part of file.parts){
      if(part.binary){
        const {pack,offset,data}=part.binary;
        const last=steps.at(-1);
        if(last && last[3]===1 && last[0]===pack && last[1]+last[2]===offset && last[2]%3===0)last[2]+=data.length;
        else steps.push([pack,offset,data.length,1]);
      }else{
        let pos=part.start,end=pos+part.size;
        while(pos<end){
          const f=fragments[Math.floor(pos/limit)], k=pos%limit,len=Math.min(end-pos,limit-k);
          steps.push([f.pack,f.offset+k,len,0]);pos+=len;
        }
      }
    }
    return {...file,parts:steps};
  });
  const index={format:'cloudig/example-packs/1',packs,files};
  const data=Buffer.from(JSON.stringify(index));
  writeFileSync(path.join(output,'index.json'),data,{flag:'wx'});
  const costs=files.map(file=>[...new Set(file.parts.map(s=>s[0]))]);
  const fetches=costs.map(a=>a.length).sort((a,b)=>a-b);
  return {files:files.length,packs:packs.length,raw:files.reduce((n,f)=>n+f.bytes,0),index:data.length,
    sha256:digest(data),stored:packs.reduce((n,p)=>n+p.bytes,0)+data.length,largest:Math.max(...packs.map(p=>p.bytes)),
    requests:[.5,.95,1].map(n=>fetches[Math.ceil(n*fetches.length)-1]),stats};
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,selection,output,scope]=process.argv.slice(2);
  assert(output,'Usage: node scripts/pack-platform-examples.mjs preview curation-manifest.json new-output [all|scene|platform]');
  console.log(JSON.stringify(packExamples(input,selection,output,{scope})));
}
