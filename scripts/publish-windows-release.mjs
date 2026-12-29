// Official Windows distribution only. A plan is entirely local. Credentials
// are used only for a reviewed draft, or the separate publish operation.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {runV1ReleasePreflight} from './v1-release-preflight.mjs';

const repo='ChenXing-CyberVenus/Cloudig';
const publicRepo='https://github.com/'+repo;
const hash=buf=>createHash('sha256').update(buf).digest('hex');
const root=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
const json=val=>Buffer.from(JSON.stringify(val,null,2)+'\n');
function local(file) {
  const p=path.resolve(root,file);
  assert(p.startsWith(root+path.sep));
  for(let t=p;t!==root;t=path.dirname(t)) assert(!fs.lstatSync(t,{throwIfNoEntry:false})?.isSymbolicLink(),'Linked publication path');
  return p;
}
const read=file=>JSON.parse(fs.readFileSync(local(file),'utf8'));
function receipt(file,record) {
  const p=local(file);
  if(fs.existsSync(p))assert.deepEqual(read(p),record,'Immutable publication record differs');
  else fs.writeFileSync(p,json(record),{flag:'wx'});
}
function asset(file,name,bytes,sha256){
  const p=local(file);
  assert.equal(fs.statSync(p).size,bytes,name);
  assert.equal(hash(fs.readFileSync(p)),sha256,name);
  return {name,size:bytes,digest:'sha256:'+sha256,path:p};
}
const metadata=({name,size,digest})=>({name,size,digest});
const onlyHash=entry=>entry.digest.slice(7);

export function pair(version,manifest,final){
  assert.match(version,/^\d+\.\d+\.\d+$/u);
  assert.equal(manifest.version,version);
  assert.equal(final.status,'passed');
  assert.equal(final.outer_signature,'Valid');
  assert.equal(final.unsigned_content_unchanged,true);
  assert.equal(manifest.internal_signature_count,4);
  assert.equal(manifest.asset.file,'Cloudig-'+version+'-Full.exe');
  assert.equal(manifest.update.file,'Cloudig-'+version+'-Setup.exe');
  for(const a of [manifest.asset,manifest.update]){
    assert.match(a.sha256,/^[a-f0-9]{64}$/u);
    assert(Number.isSafeInteger(a.bytes)&&a.bytes>0);
  }
  assert.equal(manifest.asset.sha256,final.installer_sha256);
  assert.equal(manifest.update.sha256,final.update_sha256);
  assert(manifest.update.bytes>0 && manifest.update.bytes<manifest.asset.bytes,'Unexpected delta size');
  assert.equal(manifest.update.changed+manifest.update.reused,final.installed_files);
  assert.equal(manifest.payload_file_count,final.installed_files);
  for(const r of [final.installation,final.update_installation]){
    assert.equal(r.exit_code,0);
    assert.equal(r.signatures.length,4);
    assert(r.signatures.every(s=>s.status==='Valid'));
  }
  return [{local:'Cloudig-'+version+'-Setup.exe',public:manifest.asset},
    {local:'Cloudig-'+version+'-Update.exe',public:manifest.update}];
}

function plan(version,candidate){
  assert.match(version,/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u);
  assert.match(candidate,/^[a-z0-9][a-z0-9-]{0,63}$/u);
  const tag='v'+version,folder='releases/'+version+'/'+candidate;
  const evidence='artifacts/v1-release/evidence/'+version;
  const work='artifacts/release-publication-'+version+'/with-signing';
  const gate=runV1ReleasePreflight({root});
  assert.equal(gate.product.version,version);
  assert(gate.release_ready && gate.preflight_valid && !gate.errors.length && !gate.blockers.length,'Release preflight not ready');
  const c=read(evidence+'/candidate-manifest.json');
  const frozen=read(folder+'/SHA256-before-signing.json');
  const signed=read(folder+'/SHA256-signed-payload.json');
  assert.equal(frozen.source_build.commit,c.source_commit);
  assert.equal(c.sha256,frozen.unsigned_backup.sha256);
  assert.equal(signed.source_build.commit,c.source_commit);
  assert.equal(signed.file_count,c.entries);
  assert.equal(signed.files.length,c.entries);
  for(const f of signed.files){
    const name=local(folder+'/Cloudig/'+f.path);
    assert(name.startsWith(local(folder+'/Cloudig')+path.sep));
    assert.equal(hash(fs.readFileSync(name)),f.sha256,f.path);
  }
  const mname='Cloudig-'+version+'-release-manifest.json';
  const m=read(folder+'/'+mname),final=read(folder+'/installer-test/signed-final.json');
  const source=read(work+'/source-verified.json'),zip=read(work+'/source-zip-verified.json');
  const trials=read(folder+'/installer-test/evsign-tested.json');
  assert.equal(c.directory,folder+'/Cloudig');assert.equal(c.product_version,version);
  assert.equal(c.source_commit,m.source_build);assert.equal(c.source_was_clean,true);
  assert.equal(final.installed_files,c.entries);
  assert.equal(read(work+'/verified.json').status,'passed');
  assert.equal(read(work+'/verified.json').sha256,zip.sha256);
  assert.equal(source.status,'passed');assert.equal(source.all_git_bytes_match_manifest,true);
  assert.equal(source.public_source_commit,zip.commit);assert.match(zip.commit,/^[a-f0-9]{40}$/u);
  assert.equal(source.source_build,m.source_build);assert.equal(zip.source_build,m.source_build);
  assert.equal(zip.files,source.files);assert.equal(zip.repository_ref,'source-'+tag);
  assert.equal(zip.file,'Cloudig-'+version+'-source.zip');
  assert.equal(trials.status,'passed');assert(m.update.from.includes(trials.previous));
  for(const n of ['install','after-removal','upgrade'])
    assert.equal(hash(fs.readFileSync(local(folder+'/installer-test/'+n+'.json'))),trials.results[n]);
  const notes=fs.readFileSync(local('release/public/'+tag+'.md'));
  assert.equal(hash(notes),c.release_notes.sha256);
  const body=notes.toString('utf8').trimEnd();
  assert(body.startsWith('# V'+version+' ') && body.includes('\n## English'));
  const title=body.split('\n')[0].slice(2).trim();
  const files=pair(version,m,final).map(x=>asset(folder+'/'+x.local,x.public.file,x.public.bytes,x.public.sha256));
  files.push(asset(work+'/'+zip.file,zip.file,zip.bytes,zip.sha256));
  // Keep the frozen local receipts immutable. Publish a portable copy that
  // contains no build path, local username, authorization or test directory.
  const stage=local(folder+'/distribution');fs.mkdirSync(stage,{recursive:true});
  const manifest={product:'Cloudig',version,platform:'windows-x64',codename:m.codename,
    source_build:m.source_build,asset:m.asset,update:m.update,authenticode:m.authenticode,
    internal_signature_count:4,payload_file_count:m.payload_file_count,portable:true,uninstaller:false,
    prerequisite:m.prerequisite,source_archive:{file:zip.file,bytes:zip.bytes,sha256:zip.sha256,files:zip.files,source_build:zip.source_build,repository_ref:zip.repository_ref,commit:zip.commit}};
  assert(!/(?:[A-Z]:[\\/]|\/Users\/|tests\/private|BEGIN (?:EC |RSA )?PRIVATE KEY)/iu.test(JSON.stringify(manifest)));
  receipt(stage+'/'+mname,manifest);
  const attach=name=>{
    const p=stage+'/'+name,b=fs.readFileSync(p);
    files.push(asset(p,name,b.length,hash(b)));
  };
  attach(mname);
  const sums=files.map(f=>onlyHash(f)+'  '+f.name+'\n').join('');
  const checksums=stage+'/SHA256SUMS.txt';
  if(fs.existsSync(local(checksums)))assert.equal(fs.readFileSync(checksums,'utf8'),sums);
  else fs.writeFileSync(checksums,sums,{flag:'wx'});
  attach('SHA256SUMS.txt');
  const review=hash(json({tag,title,body,source:zip.commit,files:files.map(metadata)}));
  return {version,tag,title,body,source:zip.commit,files,review,stage,folder};
}

// The client sees releases/latest immediately after publishing. Duplicate,
// stale, partial or unexpected assets must stop the transaction before PATCH.
export async function deliver(p,mode,io) {
  assert(['upload','publish','verify'].includes(mode));
  const {tag,title,body,source,files}=p;
  const check=(r,complete)=>{
    assert.equal(r.tag_name,tag);assert.equal(r.name,title);assert.equal(r.prerelease,false);
    assert.equal(r.body.replaceAll('\r\n','\n').trimEnd(),body);
    const present=new Set();
    for(const a of r.assets){
      assert(!present.has(a.name),'Duplicate asset');
      const expected=files.find(f=>f.name===a.name);assert(expected,'Unapproved asset');
      assert.equal(a.state,'uploaded');assert.deepEqual(metadata(a),metadata(expected));
      if(!r.draft)assert.equal(a.browser_download_url,publicRepo+'/releases/download/'+tag+'/'+a.name);
      present.add(a.name);
    }
    if(complete)assert.equal(present.size,files.length);
    return present;
  };
  await io.checkRefs(tag,source);
  let id=io.draftId;
  if(!id) {
    assert.equal(mode,'upload','Upload a reviewed draft first');
    const draft=await io.create({tag_name:tag,target_commitish:source,name:title,body,draft:true,prerelease:false});
    assert(draft.draft);id=draft.id;io.remember(id);
  }
  assert(Number.isSafeInteger(id)&&id>0);
  let r=await io.get(id);assert.equal(r.id,id);
  if(mode==='upload'){
    assert(r.draft);
    for(const file of files){
      const have=check(r,false);
      if(have.has(file.name))continue;
      await io.upload(id,file);
      r=await io.get(id);assert(r.draft && r.id===id);
    }
    check(r,true);return r;
  }
  check(r,true);
  if(mode==='publish'&&r.draft){
    await io.checkSite();
    await io.checkRefs(tag,source);
    const last=await io.get(id);
    assert(last.id===id && last.draft);check(last,true);
    r=await io.publish(id);
  }
  assert.equal(r.draft,false);assert.equal(r.id,id);
  check(r,true);
  const current=await io.latest();
  assert.equal(current.id,id);assert.equal(current.draft,false);
  check(current,true);
  return current;
}

function github(p,mode) {
  const draftFile=local(p.stage+'/draft.json');
  const draft=fs.existsSync(draftFile)?read(draftFile):null;
  if(draft)assert.equal(draft.review,p.review);
  // Use the release owner's existing Git credential helper only on explicit
  // upload/publish. Do not pass credentials in process arguments or URLs.
  const headers={'User-Agent':'Cloudig-Release','Accept':'application/vnd.github+json'};
  if(mode!=='verify'){
    const provider=spawnSync('git',['credential','fill'],{input:'protocol=https\nhost=github.com\n\n',
      stdio:['pipe','pipe','ignore'],encoding:'utf8',windowsHide:true,env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}});
    if(provider.status!==0)throw Error('GitHub credential helper unavailable');
    const secret=provider.stdout.split(/\r?\n/u).find(l=>l.startsWith('password='))?.slice(9);
    assert(secret,'GitHub credential missing');
    headers.Authorization='Bearer '+secret;
  }
  const api=async (path,method='GET',value)=>{
    const upload=Boolean(value?.path);
    const url='https://'+(upload?'uploads':'api')+'.github.com/repos/'+repo+path;
    const opts={method,redirect:'error',headers:{...headers},signal:AbortSignal.timeout(upload?1800000:45000)};
    if(upload){
      const bytes=fs.readFileSync(value.path);
      assert.equal('sha256:'+hash(bytes),value.digest);
      opts.headers['Content-Type']='application/octet-stream';opts.body=bytes;
    }else if(value){opts.headers['Content-Type']='application/json';opts.body=JSON.stringify(value);}
    const response=await fetch(url,opts);
    if(!response.ok)throw Error('GitHub '+method+' '+path+' failed: HTTP '+response.status);
    return response.json();
  };
  return {draftId:draft?.id,remember:id=>receipt(draftFile,{id,review:p.review}),
    checkRefs:async(tag,source)=>{
      for(const ref of ['heads/source-'+tag,'tags/'+tag]) assert.equal((await api('/git/ref/'+ref)).object.sha,source,'Publish the verified public source ref first');
    },
    checkSite:async()=>{
      const response=await fetch('https://chenxing-cybervenus.github.io/Cloudig/installer.js',{redirect:'error',signal:AbortSignal.timeout(30000)});
      assert(response.ok && hash(Buffer.from(await response.arrayBuffer()))===hash(fs.readFileSync(local('src/ui/document-site/installer.js'))),'Deploy and verify dual download routing before making the release live');
    },
    create:body=>api('/releases','POST',body),
    get:id=>api('/releases/'+id),
    upload:(id,file)=>api('/releases/'+id+'/assets?name='+encodeURIComponent(file.name),'POST',file),
    publish:id=>api('/releases/'+id,'PATCH',{draft:false,prerelease:false,make_latest:'true'}),
    latest:async()=>{
      const r=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{redirect:'error',signal:AbortSignal.timeout(30000)});
      assert(r.ok);return r.json();
    }};
}

if(process.argv[1] && fileURLToPath(import.meta.url)===path.resolve(process.argv[1])){
  const [mode,v,rc,review]=process.argv.slice(2);
  assert(['plan','upload','publish','verify'].includes(mode),'Expected plan|upload|publish|verify version rc [review]');
  const p=plan(v,rc);
  console.log({version:v,review:p.review,source:p.source,files:p.files.map(metadata)});
  if(mode!=='plan'){
    assert.equal(review,p.review,'Recheck the exact files and release notes before distribution');
    const r=await deliver(p,mode,github(p,mode));
    if(!r.draft){
      const out=local(p.folder+'/github-publication.json');
      if(!fs.existsSync(out))receipt(out,{id:r.id,tag:p.tag,url:r.html_url,published_at:r.published_at,
        source_commit:p.source,status:'published-and-verified',review,checked_at:new Date().toISOString(),assets:r.assets.map(metadata)});
      else assert.equal(read(out).review,review);
    }
    console.log({id:r.id,draft:r.draft,url:r.html_url});
  }
}
