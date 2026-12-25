import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {checkStartupUpdate} from '../../../src/ui/shell/update-check.js';

const view={status:'available',active:0,sequence:1,ticket:'signed',bytes:12345,groups:['bookmarks'],chrome:'installed',zh:'新版书签',en:'Bookmark update'};
const data=(components=view,status='current')=>({components,status});

async function run(task) {
  const dom=new JSDOM('<main><input value="未保存"></main><div class="overlay-root"></div>');
  const before=globalThis.document;
  globalThis.document=dom.window.document;
  const host=document.querySelector('.overlay-root');
  const q=s=>host.querySelector(s);
  const input=document.querySelector('input');input.focus();
  const calls=[];
  const settings={
    host, language:'zh-CN', check:async()=>data(),open:()=>assert.fail('unexpected modal'),
    components:{
      install:async(ticket,sync,signal,report)=>{
        assert.equal(input.value,'未保存');
        calls.push([ticket,sync]);
        for(const phase of ['downloading','verifying','installing']){
          report({phase,bytes:500,total:1000});
          assert(q('[data-auto-update="'+phase+'"]'));
        }
        return {status:'ready',sequence:1,active:0};
      },
      restart:async()=>{calls.push('restart');return {busy:false};}
    }
  };
  try{await task({q,settings,calls,host,input});}
  finally{globalThis.document=before;dom.window.close();}
}

const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('launch waits for explicit consent and never grants Chrome consent or restarts implicitly',()=>run(async({q,settings,calls})=>{
  await checkStartupUpdate(settings);
  assert.match(q('.auto-update-title').textContent,/发现更新/);
  assert.match(q('.auto-update-detail').textContent,/13 KiB/);
  assert.equal(q('.auto-update-action').textContent,'立即更新');
  assert.equal(document.activeElement,q('.auto-update-later'));
  assert.deepEqual(calls,[]);
  q('.auto-update-action').click();await tick();
  assert.deepEqual(calls,[['signed',false]]);
  assert.match(q('.auto-update-detail').textContent,/新版本重启后生效/);
  assert.equal(q('.auto-update-action').textContent,'立刻重启');
  q('.auto-update-action').click();
  assert.equal(calls[1],'restart');
}));

test('later, closing and Escape never download even with Chrome automatic sync enabled',()=>run(async({q,settings,calls,host})=>{
  settings.check=async()=>data({...view,chrome:'automatic'});
  for (const button of ['.auto-update-later','.auto-update-close',null]) {
    await checkStartupUpdate(settings);
    const stale=q('.auto-update-action');
    if(button)q(button).click();
    else q('dialog').dispatchEvent(new document.defaultView.Event('cancel',{cancelable:true}));
    assert.equal(host.children.length,0);
    stale.click();await tick();
    assert.equal(calls.length,0);
  }
}));

test('cancel aborts an accepted download without advancing to another offer',()=>run(async({settings,q,calls})=>{
  settings.components.install=async(t,s,signal)=>new Promise((resolve,reject)=>{
    calls.push(t);
    signal.addEventListener('abort',()=>reject(new Error('aborted')));
  });
  await checkStartupUpdate(settings);
  q('.auto-update-action').click();
  assert(q('[data-auto-update=downloading]'));
  q('.auto-update-action').click();await tick();
  assert(q('[data-auto-update=failed]'));
  assert.deepEqual(calls,['signed']);
}));

test('each signed batch needs its own approval, including in the rehearsal',()=>run(async({settings,q,calls,host})=>{
  settings.check=async()=>data(view,'rehearsal');
  settings.checkAgain=async()=>data({...view,sequence:2,ticket:'joint'},'rehearsal');
  settings.components.install=async(t,s)=>{
    calls.push([t,s]);
    return {status:t==='joint'?'ready':'installed',sequence:t==='joint'?2:1};
  };
  await checkStartupUpdate(settings);
  assert.deepEqual(calls,[]);
  q('.auto-update-action').click();await tick();
  assert.deepEqual(calls,[['signed',true]]);
  assert(q('[data-auto-update=found]'));
  q('.auto-update-choice input').checked=false;
  q('.auto-update-action').click();await tick();
  assert.deepEqual(calls,[['signed',true],['joint',false]]);
  assert(q('[data-auto-update=ready]'));
  host.replaceChildren();
  settings.check=async()=>data({...view,status:'activated',sequence:2},'activated');
  await checkStartupUpdate(settings);
  assert(q('[data-auto-update=activated]'));assert.equal(calls.length,2);
}));

test('a full Windows release stays user initiated even if a component batch exists',()=>run(async({settings,q,calls})=>{
  settings.check=async()=>({...data(view,'available'),latest_version:'v1.0.16'});
  await checkStartupUpdate(settings);
  assert.equal(calls.length,0);
  assert(q('.cloudig-update-notice button'));
}));
