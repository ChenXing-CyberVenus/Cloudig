import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { ensureDocumentSite } from '../../../scripts/build-document-site.mjs';
const siteRoot = await ensureDocumentSite();
import { documentFeed } from '../../../scripts/build-document-feed.mjs';

test('one Page edition includes all declared assets, without program code or license updates',async()=>{
  const built=JSON.parse(await readFile(siteRoot+'/document-feed.json','utf8'));
  const source=await documentFeed('src/ui/shell/pages/document'),published=await documentFeed(siteRoot+'/pages/document');
  assert.deepEqual(Object.keys(built.topics).sort(),['bookmark','features','history','platforms','standard']);
  for(const [k,v] of Object.entries(published.topics)){
    assert.equal(built.topics[k].source,source.topics[k].id);
    assert.equal(built.topics[k].id,v.id);assert.deepEqual(built.topics[k].files,v.files);
    for(const f of v.files)assert.match(f.path,/\.(json|webp|png|jpg)$/);
    for(const lang of ['zh-CN','en'])assert(v.files.some(f=>f.path==='content/'+k+'-'+lang+'.json'));
  }
});

test('downloaded guides mount in both languages; dangerous markup and bad replacements do not enter the desktop',async()=>{
  const dom=new JSDOM('<html><body><main></main></body></html>',{url:'https://cloudig.local/',pretendToBeVisual:true});
  const web=path.resolve('artifacts/v1-desktop/app/app/web/pages/document');
  const globals=new Map();
  function provide(k,v){globals.set(k,Object.getOwnPropertyDescriptor(globalThis,k));Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true})}
  try{
    for(const k of ['window','document','location','Node','Element','HTMLElement','NodeFilter','MutationObserver','DOMParser','HTMLTemplateElement','CustomEvent','requestAnimationFrame','cancelAnimationFrame','getComputedStyle'])provide(k,dom.window[k]);
    provide('chrome',{webview:{}});
    let invalid=false, changeStandard, activations=0;
    provide('fetch',async url=>{
      if(url.endsWith('/stage'))return {ok:true,json:async()=>({id:'b'.repeat(64)})};
      if(url.includes('/use/')){activations++;return {ok:true,json:async()=>({})}}
      if(url.endsWith('/local'))return {ok:true,json:async()=>({id:'d'.repeat(64)})};
      const key=url.split('/').at(-1);
      const data=JSON.parse(await readFile(siteRoot+'/pages/document/content/'+key,'utf8'));
      if(key==='standard-en.json'){
        data.html+='<p data-unknown-command="1" data-scroll-region="1">fixture</p><button>not a document control</button>';
        data.html+='<span class="katex"><span class="metric-test" style="top:-3.1em;position:fixed;height:400em;background-image:url(https://example.invalid/)">x</span></span><span class="ordinary-test" style="height:1em">y</span>';
        changeStandard?.(data.annotations.marks[0]);
      }
      if(key==='bookmark-zh-CN.json')data.sections[0].html+='<script>throw 1</script><a href="javascript:alert(1)" onclick="alert(2)">keep</a>';
      if(key==='examples.json'&&invalid)data.examples.pop();
      return {ok:true,json:async()=>data};
    });
    const load=file=>import(pathToFileURL(path.join(web,file+'.js')).href);
    const {localEdition,checkDocumentMount,isolateDocument,watchEdition}=await load('editions');
    const page=document.querySelector('main');
    assert.equal(await localEdition('license'),null);
    for(const [topic,module,fn] of [['archive','features','mountFeatureDocument'],['bookmark','bookmarks','mountBookmarkDocument'],['platforms','bookmarks','mountBookmarkDocument'],['json','document','mountStandardDocument'],['roadmap','history','mountHistoryDocument']]){
      const edition=await localEdition(topic);assert(edition,topic);
      await checkDocumentMount((await load(module))[fn],topic,edition);
      page.innerHTML='<div class="reader-main"></div>';
      const view=await (await load(module))[fn]({page,topic,edition,language:'zh-CN',onClose:()=>{},onError:e=>{throw e}});
      isolateDocument(view.element);
      let parentClicks=0;
      page.onclick=()=>parentClicks++;
      view.element.querySelector('.standard-scroll').click();
      assert.equal(parentClicks,0);
      for(const language of ['zh-CN','en']){
        await view.updateLanguage(language);
        assert(!view.element.querySelector('script,[onclick],[href^="javascript:"]'));
        assert(view.element.querySelector('.standard-scroll').textContent.trim().length>100);
        if(topic==='json'){
          assert(!view.element.querySelector('[data-unknown-command]'));
          assert(![...view.element.querySelectorAll('button')].some(n=>n.textContent==='not a document control'));
          const selected=view.element.querySelector('.standard-meaning .standard-selection');
          assert(selected);
          selected.click();
          const mark=JSON.parse(view.element.querySelector('.standard-annotation-panel .annotation-data pre').textContent);
          assert.equal(mark.target.quote,selected.textContent);
          assert.equal(mark.target.section,language==='en'?'1.1 Core standards':'1.1 核心标准');
          assert(view.element.querySelector('.standard-annotation-panel').textContent.includes('Osis.ScrollborneDawn'));
          if(language==='en'){
            const reply=view.element.querySelector('.standard-exchange .standard-speech:last-child .standard-selection');
            reply.click();
            assert.match(view.element.querySelector('.annotation-value p').textContent,/"Stop wasting my time\."/);
          }
        }
        if(topic==='platforms')assert.equal(view.element.querySelectorAll('[data-example-file]').length,edition.get('examples').examples.length);
        if(topic==='bookmark')assert.equal(view.element.querySelectorAll('img[src^="/document-editions/"]').length,6);
      }
      if(topic==='roadmap'){
        const geometry=record=>{
          const result=[];
          JSON.stringify(record,(key,v)=>{
            if(key==="html")for(const [,style]of v.matchAll(/style="([^"]+)"/g))if(style!=="false")result.push(style);
            return v;
          });
          return result;
        };
        const original=JSON.parse(await readFile(siteRoot+"/pages/document/content/history-dialogues.json","utf8"));
        assert.deepEqual(geometry(edition.get("history-dialogues")),geometry(original));
        const lines=JSON.stringify(edition.get('history-dialogues'));
        assert.match(lines,/vertical-align:-?0\.\d+em/);
        assert.match(lines,/top:-3\.\d+em/);
      }
      if(topic==='json'){
        const sample=document.createElement("template");
        sample.innerHTML=edition.get("standard-en").html;
        assert.equal(sample.content.querySelector(".metric-test").getAttribute("style"),"top:-3.1em;");
        assert(!sample.content.querySelector(".ordinary-test").hasAttribute("style"));
        const visits=[];
        const validate=content=>checkDocumentMount(async args=>{
          visits.push(args.language);
          if(args.language==='en')throw new Error('Second language did not mount');
          return (await load(module))[fn](args);
        },topic,content);
        const before=view.element.querySelector('.standard-scroll').textContent;
        watchEdition(topic,view,edition,()=>'en',()=>{throw new Error('Unexpected reload')},false,validate);
        const update=view.element.querySelector('.document-refresh');
        await update.onclick();
        assert.deepEqual(visits,['zh-CN','en']);
        assert.equal(update.dataset.state,'offline');
        assert.equal(activations,0);
        assert.equal(view.element.querySelector('.standard-scroll').textContent,before);
      }
      view.close();
    }
    invalid=true;assert.equal(await localEdition('platforms'),null);
    changeStandard=mark=>{mark.note='Read "this".';mark.target.quote='A "quote"';};
    assert(await localEdition('json'));
    changeStandard=mark=>{mark.note='<strong>markup</strong>';};
    assert.equal(await localEdition('json'),null);
    changeStandard=mark=>{mark.identity='unexpected"quote';};
    assert.equal(await localEdition('json'),null);
  }finally{
    dom.window.close();
    for(const [k,d]of globals)if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k];
  }
});
