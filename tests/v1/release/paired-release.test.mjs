import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pair,deliver} from '../../../scripts/publish-windows-release.mjs';

const v='1.0.16',tag='v'+v;
const manifest={version:v,internal_signature_count:4,payload_file_count:1233,
  asset:{file:'Cloudig-'+v+'-Full.exe',bytes:340000000,sha256:'a'.repeat(64)},
  update:{file:'Cloudig-'+v+'-Setup.exe',bytes:9100000,sha256:'b'.repeat(64),changed:46,reused:1187}};
const good={exit_code:0,signatures:Array.from({length:4},()=>({status:'Valid'}))};
const result={status:'passed',outer_signature:'Valid',unsigned_content_unchanged:true,installed_files:1233,
  installer_sha256:manifest.asset.sha256,update_sha256:manifest.update.sha256,installation:good,update_installation:good};

test('released attachment names preserve both signed binaries and the legacy update address',()=>{
  const [full,update]=pair(v,manifest,result);
  assert.equal(full.local,'Cloudig-1.0.16-Setup.exe');assert.equal(full.public.file,'Cloudig-1.0.16-Full.exe');
  assert.equal(update.local,'Cloudig-1.0.16-Update.exe');assert.equal(update.public.file,'Cloudig-1.0.16-Setup.exe');
  for(const key of ['unsigned_content_unchanged','update_installation','installation','installer_sha256','update_sha256','outer_signature'])
    assert.throws(()=>pair(v,manifest,{...result,[key]:null}));
  assert.throws(()=>pair(v,{...manifest,asset:manifest.update,update:manifest.asset},result));
});

function harness(){
  const files=pair(v,manifest,result).map(({public:f})=>({name:f.file,size:f.bytes,digest:'sha256:'+f.sha256}));
  for(const name of ['source.zip','manifest.json','SHA256SUMS.txt'])files.push({name,size:1,digest:'sha256:'+'e'.repeat(64)});
  const p={version:v,tag,files,title:'Approved title',body:'定稿\n\nEnglish',source:'1'.repeat(40)};
  let state, writes=0;
  const io={
    checkRefs:(t,sha)=>{assert.equal(t,tag);assert.equal(sha,p.source);},
    checkSite:()=>{},create:data=>(state={...data,id:9,assets:[]}),remember:id=>{io.draftId=id},
    get:id=>{assert.equal(id,state.id);return state;},
    upload:(_id,f)=>{writes++;state.assets.push({...f,state:'uploaded',browser_download_url:'https://github.com/ChenXing-CyberVenus/Cloudig/releases/download/'+tag+'/'+f.name});},
    publish:()=>{assert.equal(state.assets.length,5);state.draft=false;return state;},latest:()=>state
  };
  return {io,p,state:()=>state,writes:()=>writes};
}

test('interrupted draft resumes without overwriting files; only explicit promotion makes it latest',async()=>{
  const {io,p,state,writes}=harness();
  const upload=io.upload;
  io.upload=(id,f)=>{if(writes()===2) throw Error('offline');upload(id,f);};
  await assert.rejects(deliver(p,'upload',io),/offline/);
  assert(state().draft);assert.equal(writes(),2);io.upload=upload;
  await deliver(p,'upload',io);await deliver(p,'upload',io);
  assert.equal(writes(),5);assert(state().draft);
  await deliver(p,'publish',io);
  assert.equal(state().draft,false);
  await deliver(p,'verify',io);
  assert.equal(writes(),5);
});

test('changed text, missing assets, wrong refs, stale website and mismatched digests stop promotion',async()=>{
  for (const change of [
    s=>s.body+='!',s=>s.assets.pop(),s=>s.assets.push(s.assets[0]),s=>s.assets[0].digest='wrong',
    s=>s.assets[1].state='starter',(_s,io)=>io.checkRefs=()=>{throw Error('ref')},
    (_s,io)=>io.checkSite=()=>{throw Error('website')}
  ]){
    const {io,p,state}=harness();await deliver(p,'upload',io);change(state(),io);
    await assert.rejects(deliver(p,'publish',io));assert(state().draft);
  }
});
