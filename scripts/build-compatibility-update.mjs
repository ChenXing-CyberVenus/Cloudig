/** Offline publisher for a Cloudig compatibility batch. Nothing in this module uploads files. */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync, lstatSync } from 'node:fs';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

export const slots = JSON.parse(readFileSync(new URL('../release/compatibility-slots.json',import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const preamble = Buffer.from('Cloudig/compat/1\n');
const cap = 1048576;
export const baselineId = root => sha(slots.map(name => sha(readFileSync(join(root,name)))).join('\n'));

function inventory(root, parent = '') {
  const paths = [];
  for (const entry of readdirSync(join(root,parent),{withFileTypes:true})) {
    const file = parent + entry.name;
    assert(!entry.isSymbolicLink(), 'Link in release tree: ' + file);
    if (entry.isDirectory()) paths.push(...inventory(root, file + '/'));
    else if (!slots.includes(file) && file !== 'app/build-provenance.json') paths.push(file);
  }
  return paths.sort();
}

export function checkHost(base,next) {
  const before = inventory(base), after = inventory(next);
  assert.deepEqual(before,after,'Added or removed host files require a full release');
  for (const file of before) {
    if (file==='app/runtime-lock.json') {
      const locks=[base,next].map(root=>JSON.parse(readFileSync(join(root,file),'utf8')));
      for(const lock of locks) delete lock.bookmarks.set;
      assert.deepEqual(locks[0],locks[1],'Runtime changes require a full release');
      continue;
    }
    if (sha(readFileSync(join(base,file))) !== sha(readFileSync(join(next,file))))
      throw Error('Full release required: ' + file);
  }
}
// The date belongs to the publication, not the build clock or replay counter.
// Existing signed recipes must still reproduce the same manifest byte for byte.
export function assemble({base,next,host,sequence,expires,zh,en,source,bootstrap=false,componentVersion}) {
  assert.match(host,/^\d+\.\d+\.\d+$/);
  assert.match(source,/^[a-f0-9]{40}$/);
  assert(Number.isSafeInteger(sequence) && sequence > 0 && sequence <= 2147483647);
  if (componentVersion !== undefined) {
    assert(!bootstrap && typeof componentVersion==='string' && /^\d{4}\.\d{2}\.\d{2}\.[1-9]\d*$/u.test(componentVersion),'Expected YYYY.MM.DD.N for componentVersion');
    const date=componentVersion.slice(0,10).replaceAll('.','-');
    assert(Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date,'Invalid componentVersion date');
    for(const title of [zh,en]) assert(typeof title==='string' && title.trim() && !title.startsWith(componentVersion),'Supply unprefixed component notes');
    zh=componentVersion+' · '+zh;
    en=componentVersion+' · '+en;
  }
  for (const title of [zh,en]) assert(typeof title==='string' && title.trim() && title.length<=180 && !/[\x00-\x1f]/.test(title));
  assert(Number.isSafeInteger(expires) && expires > Date.now()/1000);
  const chunks = new Map(), changed = [];
  const files = slots.map(name=>{
    const data=readFileSync(join(next,name)), digest=sha(data);
    assert(data.length>0 && data.length<=32*cap);
    if (sha(readFileSync(join(base,name)))!==digest) changed.push(name);
    const compressed=gzipSync(data,{level:6}), parts=[];
    for(let start=0;start<compressed.length;start+=cap) {
      const bytes=compressed.subarray(start,start+cap), hash=sha(bytes);
      chunks.set(hash,bytes);parts.push({hash,size:bytes.length});
    }
    return {name,hash:digest,size:data.length,parts};
  });
  if(bootstrap) assert(bootstrap===true && sequence===1 && !changed.length && resolve(base)===resolve(next),
    'Bootstrap requires a single, unchanged initial build');
  else assert(changed.length,'No changed components');
  const pack=JSON.parse(readFileSync(join(next,'bookmarks/bookmark-package.json')));
  const bookmarks=pack.platforms.flatMap(p=>p.variants.map(v=>{
    const f=files.find(item=>item.name==='bookmarks/artifacts/'+v.artifact);
    assert(f && f.hash===v.sha256 && f.size===v.bytes,'Bookmark mismatch: '+v.id);
    return f.name;
  }));
  assert.deepEqual(bookmarks.sort(),slots.filter(n=>n.startsWith('bookmarks/artifacts/')));
  const manifest={format:1,host,baseline:baselineId(base),sequence,expires,source,zh,en,files};
  const payload=Buffer.from(JSON.stringify(manifest));
  return {payload,chunks,changed,manifest,review:sha(payload)};
}
export function seal(batch,key) {
  assert.equal(key.asymmetricKeyDetails?.namedCurve,'prime256v1');
  const data=Buffer.concat([preamble,batch.payload]);
  const signature=sign('sha256',data,{key,dsaEncoding:'ieee-p1363'});
  assert(verify('sha256',data,{key:createPublicKey(key),dsaEncoding:'ieee-p1363'},signature));
  return JSON.stringify({payload:batch.payload.toString('base64'),signature:signature.toString('base64')});
}
export function writeFeed(batch,key,output) {
  const envelope=seal(batch,key);
  assert(!existsSync(output),'Choose a new empty output location');
  mkdirSync(join(output,'blocks'),{recursive:true});
  // Include every block. A client several batches behind can jump directly to this one.
  for(const [hash,bytes] of batch.chunks) writeFileSync(join(output,'blocks',hash),bytes,{flag:'wx'});
  writeFileSync(join(output,'latest.json'),envelope,{flag:'wx'});
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [config,review,keyPath,output]=process.argv.slice(2);
  assert(config,'Supply a local JSON recipe with base, next, host, sequence, expires, source, zh and en');
  const recipe=JSON.parse(readFileSync(config,'utf8'));
  const [before,after]=[recipe.base,recipe.next].map(root=>JSON.parse(readFileSync(join(root,'app/build-provenance.json'),'utf8')));
  assert(before.source.working_tree_clean && after.source.working_tree_clean && before.product===recipe.host &&
    after.product===recipe.host && after.source.commit===recipe.source && before.compatibility_pin_sha256===after.compatibility_pin_sha256 &&
    before.compatibility_pin_sha256===sha(readFileSync(new URL('../release/compatibility-public.pem',import.meta.url))),
    'Requires clean frozen unsigned payloads for the same pinned host');
  checkHost(recipe.base,recipe.next);
  const batch=assemble(recipe);
  const bytes=batch.manifest.files.filter(f=>batch.changed.includes(f.name)).flatMap(f=>f.parts).reduce((n,p)=>n+p.size,0);
  console.log({review:batch.review,baseline:batch.manifest.baseline,host:recipe.host,sequence:recipe.sequence,zh:batch.manifest.zh,en:batch.manifest.en,source:recipe.source,changed:batch.changed,fromBaseline:bytes});
  if(review) {
    assert.equal(review,batch.review,'Review changed, refusing to sign');
    assert(keyPath && output && lstatSync(keyPath).isFile());
    const pem=readFileSync(keyPath,'utf8');
    assert(pem.startsWith('-----BEGIN ENCRYPTED PRIVATE KEY-----'),'Encrypted PKCS#8 required');
    // One-shot passphrase supplied on stdin by the local key owner, never via argv or environment.
    const key=createPrivateKey({key:pem,passphrase:readFileSync(0,'utf8').replace(/[\r\n]+$/,'')});
    const pin=createPublicKey(readFileSync(new URL('../release/compatibility-public.pem',import.meta.url)));
    assert(createPublicKey(key).equals(pin),'Unexpected publisher');
    writeFeed(batch,key,output);
  }
}
