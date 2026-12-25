import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, verify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { assemble, slots } from '../../../scripts/build-compatibility-update.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const put = (root, name, data) => {
  mkdirSync(dirname(join(root,name)),{recursive:true});
  writeFileSync(join(root,name),data);
};
const script = 'scripts/compatibility-key.ps1', pin = 'release/compatibility-public.pem';
const secret = '.cloudig-signing/update.pem', lock = '.cloudig-signing/unlock.dpapi';

test('Windows component publisher needs no typed password and restores only the pinned identity',
  {skip:process.platform!=='win32'},t=>{
  mkdirSync('tmp',{recursive:true});
  const tmp=mkdtempSync(resolve('tmp','compatibility-key-'));
  t.after(()=>rmSync(tmp,{recursive:true}));
  function workspace(name) {
    const dir=join(tmp,name);
    for (const file of [script,'scripts/build-compatibility-update.mjs','release/compatibility-slots.json'])
      put(dir,file,readFileSync(file));
    return dir;
  }
  const first=workspace('first host'),second=workspace('restored host');
  const run=(cwd,args,ok=true)=>{
    const result=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive',...args],{cwd,encoding:'utf8',timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status===0,ok,'publisher status '+result.status+' for '+args[0]+(ok ? ' '+result.stderr.slice(0,350) : ''));
    assert.doesNotMatch(result.stdout+result.stderr,/PRIVATE KEY-----/);
  };
  const invoke=(dir,action,extra=[],ok=true)=>run(dir,['-File',script,'-Action',action,...extra],ok);
  invoke(first,'Status',[],false);
  assert(!existsSync(join(first,secret)));
  invoke(first,'Initialize');
  const key=readFileSync(join(first,pin));
  const fingerprint=dir=>[secret,lock,pin].map(file=>sha(readFileSync(join(dir,file))));
  const original=fingerprint(first);
  run(first,['-Command',String.raw`
    $ErrorActionPreference='Stop'
    . ./scripts/compatibility-key.ps1 -Action Status
    $folder=(Join-Path (Get-Location) '私人资料.v1')
    $expected=Join-Path $folder 'Cloudig-ABC.cloudig-recovery.pem'
    foreach ($tail in @('', '.pem', '.cloudig-recovery', '.cloudig-recovery.pem',
        '.cloudig-recovery.pem.cloudig-recovery.pem.cloudig-recovery.pem')) {
      if ((Get-BackupPath (Join-Path $folder ('Cloudig-ABC'+$tail))) -cne $expected) {throw 'repeated backup extension'}
    }`]);
  invoke(first,'Initialize');
  assert.deepEqual(fingerprint(first),original);
  assert.match(readFileSync(join(first,secret),'ascii'),/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);
  assert.match(key.toString(),/^-----BEGIN PUBLIC KEY-----/);
  // Use a synthetic backup only. Simulate recovery-code entry in-process, with no real vault access.
  put(second,pin,key);
  invoke(second,'Initialize',[],false);
  assert(!existsSync(join(second,secret)));
  copyFileSync(join(first,secret),join(second,'test-backup.pem'));
  const recover=String.raw`
    $ErrorActionPreference='Stop'
    function Read-Host {
      param($Prompt,[switch]$AsSecureString)
      if (!$AsSecureString) {throw 'unexpected input'}
      $bytes=[Security.Cryptography.ProtectedData]::Unprotect(
        [IO.File]::ReadAllBytes((Resolve-Path '../first host/.cloudig-signing/unlock.dpapi')),
        [Text.Encoding]::ASCII.GetBytes('Cloudig/compatibility-publisher/v1'),'CurrentUser')
      try { ConvertTo-SecureString ([Text.Encoding]::ASCII.GetString($bytes)) -AsPlainText }
      finally { [Array]::Clear($bytes) }
    }
    & ./scripts/compatibility-key.ps1 -Action Restore -RecoveryFile test-backup.pem`;
  run(second,['-Command',recover.replace('GetString($bytes)','GetString($bytes) + "wrong"')],false);
  assert(!existsSync(join(second,secret)));
  run(second,['-Command',recover]);
  const restored=fingerprint(second);
  assert.equal(restored[2],original[2]);
  assert.notEqual(restored[0],original[0]);
  assert.notEqual(restored[1],original[1]);
  const base=join(tmp,'base'),next=join(tmp,'next');
  const recipe={host:'1.0.15',sequence:1,source:'d'.repeat(40),base,next,
    zh:'组件',en:'Components',expires:Math.floor(Date.now()/1000)+1800};
  const variants=slots.filter(name=>name.startsWith('bookmarks/artifacts/')).map(name=>
    ({artifact:name.slice('bookmarks/artifacts/'.length),sha256:sha('a'),bytes:1}));
  for(const dir of [base,next]){
    for(const name of slots) put(dir,name,'a');
    put(dir,'bookmarks/bookmark-package.json',JSON.stringify({platforms:[{variants}]}));
    put(dir,'app/build-provenance.json',JSON.stringify({product:recipe.host,compatibility_pin_sha256:sha(key),
      source:{working_tree_clean:true,commit:recipe.source}}));
  }
  put(next,'app/web/pages/reader/reader-conversation.js','b');
  put(second,'recipe.json',JSON.stringify(recipe));
  const {review,payload}=assemble(recipe);
  const args=digest=>['-Recipe','recipe.json','-Review',digest,'-OutputDirectory','new batch'];
  invoke(second,'Sign',args('0'.repeat(64)),false);
  assert(!existsSync(join(second,'new batch')));
  invoke(second,'Sign',args(review));
  const batch=JSON.parse(readFileSync(join(second,'new batch/latest.json')));
  assert.deepEqual(Buffer.from(batch.payload,'base64'),payload);
  assert(verify('sha256',Buffer.concat([Buffer.from('Cloudig/compat/1\n'),payload]),
      {key,dsaEncoding:'ieee-p1363'},Buffer.from(batch.signature,'base64')));
  put(second,pin,'bad public key');
  invoke(second,'Initialize',[],false);
  assert.equal(readFileSync(join(second,pin),'utf8'),'bad public key');
  put(first,lock,'broken');
  invoke(first,'Initialize',[],false);
  assert.equal(fingerprint(first)[0],original[0]);
});
