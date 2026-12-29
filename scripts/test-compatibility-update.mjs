// Reproducible local test data. A private key exists only for this process.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { assemble, writeFeed, seal, slots } from './build-compatibility-update.mjs';
import assert from 'node:assert/strict';

const root=resolve(process.argv[2]), current=resolve('artifacts/v1-desktop/app');
assert(dirname(root)===resolve('tests/private') && /^compatibility-[a-z0-9-]+$/.test(root.split(/[\\/]/).at(-1)));
assert(!existsSync(root));
const rehearsal=process.argv[3]==='--rehearsal';
const { privateKey,publicKey } = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const base=join(root,'base'), next=join(root,'next');
const manifest='bookmarks/bookmark-package.json';
const read=(path)=>JSON.parse(readFileSync(path,'utf8'));
// Keep only the bytes exercised by the rehearsal. Verify against the original
// signed inventory even when using a restored full release.
function historicalFiles(version, names) {
  const release=join('releases',version);
  const compact=join('artifacts/v1-release/evidence/compatibility-baselines',version);
  const dir=existsSync(compact) ? compact : join(release,'Cloudig');
  const receipt=read(join(release,'SHA256-signed-payload.json'));
  assert.equal(receipt.product_version,version);
  const hashes=new Map(receipt.files.map(f=>[f.path,f.sha256]));
  for(const name of names) {
    const bytes=readFileSync(join(dir,name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), hashes.get(name), version+' '+name);
  }
  return dir;
}
const old=historicalFiles('1.0.14',slots);
const older=historicalFiles('1.0.13',slots.filter(n=>n===manifest||/^bookmarks\/artifacts\/(chatgpt|claude)\//u.test(n)));
const previous=read(join(older,manifest)), original=read(join(current,manifest));
const copy=(src,dest,name)=>{
  mkdirSync(dirname(join(dest,name)),{recursive:true});
  copyFileSync(join(src,name),join(dest,name));
};
for(const name of slots) copy(name.startsWith('app/')?old:current,base,name);
const data=structuredClone(original);
function replacePlatform(p) {
  const item=previous.platforms.find(it=>it.id===p);
  assert(item);
  for(const variant of item.variants) copy(older,base,'bookmarks/artifacts/'+variant.artifact);
  data.platforms[data.platforms.findIndex(it=>it.id===p)]=item;
}
replacePlatform('chatgpt');replacePlatform('claude');
data.bookmark_set_version='2026.12.07.2';
writeFileSync(join(base,manifest),JSON.stringify(data));
for(const name of slots)copy(base,next,name);
const changes={base,next,host:'1.0.15',sequence:1,source:read(join(current,'app/build-provenance.json')).source.commit,
  expires:Math.floor(Date.now()/1000)+86400*(rehearsal?30:7),zh:'更新 ChatGPT 对话导出书签',en:'Update ChatGPT conversation exports'};
data.platforms[data.platforms.findIndex(it=>it.id==='chatgpt')]=original.platforms.find(it=>it.id==='chatgpt');
for(const name of slots.filter(s=>s.startsWith('bookmarks/artifacts/chatgpt/'))) copy(current,next,name);
data.bookmark_set_version='2026.12.24.3';
writeFileSync(join(next,manifest),JSON.stringify(data));
writeFeed(assemble({...changes,next:base,bootstrap:true}),privateKey,join(root,'baseline'));
const one=assemble(changes);
assert.equal(one.changed.length,4);
writeFeed(one,privateKey,join(root,'one'));
for(const name of slots) copy(current,next,name);
const two=assemble({...changes,sequence:2,zh:'更新 Claude 书签、解析和阅读组件',en:'Update Claude exports, parsing and reading'});
writeFeed(two,privateKey,join(root,'two'));
writeFileSync(join(root,'pin.pem'),publicKey.export({type:'spki',format:'pem'}));
if(rehearsal) {
  // Restart must use the same library to finish the second batch.
  writeFileSync(join(root,'一键演练采云更新.cmd'),String.raw`@echo off
setlocal
set "LAB=%~dp0host"
if not exist "%LAB%\Cloudig.exe" exit /b 1
if not exist "%LAB%\feed\one\latest.json" exit /b 1
if not exist "%LAB%\feed\two\latest.json" exit /b 1
start "" /D "%LAB%" "%LAB%\Cloudig.exe" --data-root "%LAB%\Rehearsal"
endlocal
`.replace(/\r?\n/g,'\r\n'),{encoding:'ascii',flag:'wx'});
  console.log('Rehearsal feeds created. Expires '+new Date(changes.expires*1000).toISOString());
  process.exit(0);
}
const wrong=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
writeFileSync(join(root,'other.pem'),wrong.publicKey.export({type:'spki',format:'pem'}));
function write(name,modify) {
  const m=structuredClone(two.manifest); modify(m);
  writeFileSync(join(root,name+'.json'),seal({payload:Buffer.from(JSON.stringify(m))},privateKey));
}
write('equivocation',m=>{m.sequence=1;m.zh+='测试';});
write('expired',m=>{m.expires=1;});
write('wrong-host',m=>{m.host='1.0.16';});
write('traversal',m=>{m.files[0].name='../escape';});
write('incomplete',m=>{m.files.pop();});
write('bad-result',m=>{m.files[0].hash='a'.repeat(64);});
const tamper=JSON.parse(seal(one,privateKey));tamper.signature=(tamper.signature[0]==='A'?'B':'A')+tamper.signature.slice(1);
writeFileSync(join(root,'tampered.json'),JSON.stringify(tamper));
for (const group of ['parser','reader']) {
  const dir=join(root,'only-'+group);
  for (const name of slots) {
    const parser=name.startsWith('app/engine/')||name.endsWith('/parser-history.json');
    copy((group==='parser'?parser:!parser && name.startsWith('app/web/'))?current:base,dir,name);
  }
  const selected=assemble({...changes,next:dir,sequence:3,zh:'独立升级 '+group,en:'Update '+group});
  writeFeed(selected,privateKey,join(root,group));
}
const bentoRelease=join('releases','1.0.14','rc2');
const bentoRoot=existsSync(join(bentoRelease,'Cloudig')) ? join(bentoRelease,'Cloudig') : join(bentoRelease,'signed-core');
const bentoHashes=new Map(read(join(bentoRelease,'SHA256-signed-payload.json')).files.map(f=>[f.path,f.sha256]));
for(const name of slots)assert.equal(createHash('sha256').update(readFileSync(join(bentoRoot,name))).digest('hex'),bentoHashes.get(name),name);
const bento=assemble({...changes,base:old,next:bentoRoot,host:'1.0.14'});
assert.equal(bento.changed.length,3);
const size=batch=>batch.manifest.files.filter(f=>batch.changed.includes(f.name)).flatMap(f=>f.parts).reduce((n,p)=>n+p.size,0);
assert.equal(size(bento),784049);
console.log({single:size(one),joint:size(two),bento:size(bento),changed:two.changed});
