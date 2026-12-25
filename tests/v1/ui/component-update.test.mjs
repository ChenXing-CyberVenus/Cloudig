import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openUpdateCheck, checkStartupUpdate } from '../../../src/ui/shell/update-check.js';
import { chromeSyncChanged } from '../../../src/ui/shell/component-update.js';

const offer={status:'current',components:{status:'available',active:0,sequence:3,groups:['bookmarks','reader'],bytes:42000,
  zh:'修复图集 <b>标记</b>',en:'Gallery update',ticket:'ticket',chrome:'installed'}};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function setup(run){
  const dom=new JSDOM('<main><input value="未保存"></main><aside></aside>');
  const before=globalThis.document;
  globalThis.document=dom.window.document;
  const doc=dom.window.document,host=doc.querySelector('aside'),background=doc.querySelector('main');
  const q=s=>doc.querySelector(s);
  let active;
  try{
    await run({q,host,background,open:(components,initial=offer)=>{
      active=openUpdateCheck({host,background,initial,language:'zh-CN',components});
      return active;
    }});
  }finally{active?.close();globalThis.document=before;dom.window.close();}
}

test('Manual fallback offers a batch without a full release and the download continues after closing',async()=>{
  await setup(async({q,host,background,open})=>{
    let clicked=false,progress,finish,complete=false;
    await checkStartupUpdate({host,language:'zh-CN',check:async()=>offer,open:()=>{clicked=true;}});
    assert(!clicked); assert(!q('.cloudig-update-notice b'));
    q('.cloudig-update-notice button').click(); assert(clicked);
    const update=open({
      install(ticket,sync,signal,report){
        assert.equal(ticket,'ticket');assert(sync);progress=report;
        return new Promise(resolve=>{finish=()=>{assert(!signal.aborted);resolve({status:'ready',active:0,sequence:3});};});
      },
      done(result,line,background){complete=background&&result.status==='ready'&&line.includes('新版本重启后生效');}
    });
    q('[data-component-install]').click();progress({bytes:200,total:400});
    assert.equal(q('.component-update progress').value,200);
    update.close();
    assert(!background.inert);assert.equal(q('input').value,'未保存');
    finish();await tick();assert(complete);
  });
});

test('Cloudig only, cancel, error code, and no implicit Chrome authorization',async()=>{
  await setup(async({q,open})=>{
    let allowed;
    open({install(ticket,sync,signal){
      allowed=sync;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('sensitive details'))));
    }});
    q('.component-actions button').click();assert.equal(allowed,false);
    q('.component-stop').click();await tick();
    assert(q('.component-update').textContent.includes('COMPAT_CANCEL'));
    assert(!q('.component-update').textContent.includes('sensitive'));
  });
});

test('An approved Chrome update reports waiting and confirmed readback separately',async()=>{
  await setup(async({q,open})=>{
    open({install:async()=>({status:'installed',sequence:3,active:3,chrome:'pending'})});
    q('[data-component-install]').click();await tick();
    chromeSyncChanged('waiting');assert.match(q('.component-update').textContent,/等待退出/);
    chromeSyncChanged('current');assert(q('[data-component-synced]'));
  });
});

test('Full installer takes priority. A locally staged restart is always explicit',async()=>{
  await setup(async({q,open})=>{
    open({}, {...offer,status:'available'}).close();
    let restarted=0;
    open({restart:async()=>{restarted++;return {busy:true};}}, {...offer,components:{status:'ready',sequence:3,active:1}});
    assert.equal(restarted,0);
    q('.component-actions button').click();await tick();
    assert.equal(restarted,1);assert.match(q('.component-update').textContent,/请先完成/);
  });
});
