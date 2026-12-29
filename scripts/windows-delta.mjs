// One target inventory, two signed Windows distributions. Never use a reader's
// working directory, mutable component overlays or a release tag as proof of bytes.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, constants, readFileSync, existsSync, lstatSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=f=>JSON.parse(readFileSync(f,'utf8'));
const sha=f=>createHash('sha256').update(readFileSync(f)).digest('hex');
const version=v=>typeof v==='string' && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.test(v);
const compare=(a,b)=>a.split('.').map((n,i)=>Number(n)-Number(b.split('.')[i])).find(Boolean)??0;
const put=(file,body)=>writeFileSync(file,body+'\n',{flag:'wx'});
function plain(p) {
  const rel=path.relative(root,p);
  assert(rel && !rel.startsWith('..') && !path.isAbsolute(rel),'outside project');
  for(let at=path.resolve(p);at!==path.resolve(root);at=path.dirname(at))
    assert(!lstatSync(at,{throwIfNoEntry:false})?.isSymbolicLink(),'linked release path');
  return p;
}
function index(receipt){
  const out=new Map();
  assert(version(receipt.product_version) && receipt.file_count===receipt.files.length);
  for(const file of receipt.files){
    const p=file.path;
    assert(typeof p==='string' && /^(?:Cloudig\.exe|LICENSE|NOTICE\.md|(?:app|docs|bookmarks)\/.+)$/u.test(p)
      && !p.startsWith('app/optional-components/') && !/[\\:*?"<>|{};\x00-\x1f]/u.test(p)
      && p.split('/').every(part=>part && !/[. ]$/u.test(part) && !/^(?:aux|con|nul|prn|lpt\d|com\d)(?:\.|$)/iu.test(part))
      && Number.isSafeInteger(file.bytes) && file.bytes>=0 && /^[a-f0-9]{64}$/u.test(file.sha256),'bad distribution member '+p);
    const key=p.toLowerCase();
    assert(!out.has(key),'duplicate Windows path '+p);out.set(key,file);
  }
  for(const p of ['cloudig.exe','app/cloudig.dll','app/cloudig.desktop.core.dll','app/cloudig.bookmarks.dll'])assert(out.has(p),p);
  return out;
}

// One cumulative update works from all included versions. A file may be
// omitted ONLY if the same target bytes shipped in every supported base.
export function deltaPlan(target,bases){
  const files=index(target), updates=[], keep=[], versions=new Set();
  assert(bases.length,'missing published baseline');
  const prior=bases.map(r=>{
    assert(compare(r.product_version,target.product_version)<0 && !versions.has(r.product_version),'invalid upgrade route');
    versions.add(r.product_version);
    return index(r);
  });
  for(const [p,file] of files){
    const same=prior.every(old=>old.get(p)?.sha256===file.sha256 && old.get(p).bytes===file.bytes);
    (same?keep:updates).push(file);
  }
  assert(keep.length && updates.some(f=>f.path==='Cloudig.exe'),'no usable delta');
  // Never delete unknown user files. If a later release retires a path,
  // require an explicit migration decision rather than silently shipping it.
  for(const base of prior)for(const [key,f] of base)assert(files.has(key),'retired path needs review: '+f.path);
  return {from:[...versions].sort(compare),to:target.product_version,updates,keep};
}

export function publishedBases(target){
  const dir=path.join(root,'releases'), list=[];
  for(const v of readdirSync(dir)){
    if(!version(v)||compare(v,'1.0.14')<0||compare(v,target)>=0)continue;
    const parent=plain(path.join(dir,v));
    for(const item of ['',...readdirSync(parent,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^[a-z0-9][a-z0-9-]{0,63}$/u.test(d.name)).map(d=>d.name)]){
      const candidate=path.join(parent,item);
      const proof=plain(path.join(candidate,'github-publication.json'));
      if(!existsSync(proof))continue;
      const pub=read(proof);
      if(pub.status!=='published-and-verified')continue;
      assert.equal(pub.tag,'v'+v);
      const signed=read(plain(path.join(candidate,'SHA256-signed-payload.json')));
      assert.equal(signed.product_version,v);
      list.push(signed);
    }
  }
  for(const v of ['1.0.14','1.0.15'])assert(list.some(r=>r.product_version===v),'Missing transition base '+v);
  return list;
}

export function compileInstaller({source,output,target,plan,compiler}) {
  const v=target.product_version;index(target);
  const name='Cloudig-'+v+(plan?'-Update':'-Setup')+'.exe';
  const exe=plain(path.join(output,name));
  const folder=plain(path.join(output,plan?'update-build':'full-build'));
  assert(!existsSync(exe)&&!existsSync(folder),'New installer staging slot required');
  assert(!/["{}\n\r;]/u.test(source+output));
  plain(source);
  const checks=["function CheckPayloadFiles: String;","begin","  Result := '';"];
  const files=[], reuse=["function CheckReusedFiles: String;","begin","  Result := '';"];
  const unchanged=new Set(plan?.keep.map(f=>f.path));
  for(const file of target.files){
    const filePath=plain(path.join(source,file.path));
    assert.equal(sha(filePath),file.sha256,file.path);
    const win=file.path.replaceAll('/','\\'),literal=win.replaceAll("'","''");
    const dest=path.win32.dirname(win);
    checks.push("  Result := CheckFile('"+literal+"'); if Result <> '' then Exit;");
    if(unchanged.has(file.path)){
      reuse.push("  Result := CheckReuse('"+literal+"', '"+file.sha256+"'); if Result <> '' then Exit;");
    } else files.push('Source: "'+filePath+'"; DestDir: "{app}'+(dest==='.'?'':'\\'+dest)+'"; Flags: ignoreversion');
  }
  checks.push('end;');reuse.push('end;');
  if(plan)checks.push(...reuse);
  mkdirSync(folder,{recursive:true});
  const entries=path.join(folder,'files.iss'), guard=path.join(folder,'checks.iss');
  put(entries,files.join('\n'));put(guard,checks.join('\n'));
  const [a,b,c]=v.split('.').map(Number);
  const args=['--quiet','--no-ide-signtools','--output-dir='+output,'--define=ProductVersion='+v,
    '--define=ProjectRoot='+path.resolve(root),'--define=PayloadRoot='+source,'--define=PayloadFiles='+entries,
    '--define=PayloadChecks='+guard,'--define=VersionMS='+(a*65536+b),'--define=VersionLS='+(c*65536)];
  if(plan)args.push('--define=UpdateOnly=1');
  const template=path.join(root,'release/windows/Cloudig.iss');
  assert.equal(sha(compiler),'d06ebd38f38e3cee60a3c50cc45bd449d77e0bc6a5cabc607ea9886808e4de1a');
  execFileSync(compiler,[...args,template],{windowsHide:true,stdio:'inherit'});
  return {file:name,bytes:lstatSync(exe).size,sha256:sha(exe),template_sha256:sha(template)};
}

export function inventory(source,product_version){
  const files=[];
  function visit(folder){
    for(const ent of readdirSync(folder,{withFileTypes:true})){
      const p=path.join(folder,ent.name);
      assert(!ent.isSymbolicLink(),'linked trial file');
      if(ent.isDirectory())visit(p);
      else {
        assert(ent.isFile());
        files.push({path:path.relative(source,p).replaceAll('\\','/'),bytes:lstatSync(p).size,sha256:sha(p)});
      }
    }
  }
  visit(plain(source));
  return {product_version,file_count:files.length,files};
}

function build(dir,trial) {
  dir=plain(path.resolve(dir));
  const rel=path.relative(root,dir).replaceAll('\\','/');
  assert(trial ? /^tests\/private\/[a-z0-9-]+\/[a-z0-9-]+$/u.test(rel)
    : /^releases\/\d+\.\d+\.\d+(?:\/[a-z0-9-]+)?$/u.test(rel),'invalid output location');
  const source=trial?path.join(root,'artifacts/v1-desktop/payload'):path.join(dir,'Cloudig');
  const v=read(path.join(source,'app/build-provenance.json')).product;
  const manifest=path.join(dir,trial?'trial.json':'SHA256-signed-payload.json');
  const target=trial?inventory(source,v):read(plain(manifest));
  if(!trial){
    assert.equal(v,rel.split('/')[1]);assert.equal(v,target.product_version);
    assert.equal(target.signatures.length,4);
    assert(target.signatures.every(s=>s.status==='Valid'&&s.timestamp&&s.original_code_unchanged));
    assert.equal(read(path.join(dir,'installer-before-signing.json')).payload_manifest_sha256,sha(manifest));
  }
  const plan=deltaPlan(target,publishedBases(v));
  const compiler=plain(path.join(root,'manager/.cache/inno-setup-7.1.0/compiler/ISCC.exe'));
  if(trial){mkdirSync(dir,{recursive:true});put(manifest,JSON.stringify(target));}
  const spec={source,output:dir,target,compiler};
  const update=compileInstaller({...spec,plan});
  if(!trial)copyFileSync(path.join(dir,update.file),path.join(dir,'update-build','unsigned.exe'),constants.COPYFILE_EXCL);
  const receipt={version:v,from:plan.from,trial,installer:update,manifest:sha(manifest),
    included:plan.updates.map(f=>f.path),reused:plan.keep.length};
  put(path.join(dir,'update-before-signing.json'),JSON.stringify(receipt,null,2));
  console.log(JSON.stringify(receipt));
  if(trial)console.log(compileInstaller(spec));
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  assert(process.argv.length===4 && ['--trial','--frozen'].includes(process.argv[2]));
  build(process.argv[3],process.argv[2]==='--trial');
}
