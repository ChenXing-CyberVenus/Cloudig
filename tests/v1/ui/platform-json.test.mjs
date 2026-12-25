import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { mountPlatformJsonIndex } from '../../../src/ui/shell/pages/archiver/platform-json.js';
import { platformJsonDefinitions, platformJsonImportGuides, platformJsonQuotes } from '../../../src/ui/shell/pages/archiver/platform-json-presentation.js';

const html = await readFile('src/ui/shell/index.html', 'utf8');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('every available platform card reaches the real shell import callback', async () => {
  const shell = await readFile('src/ui/shell/shell.js', 'utf8');
  const callback = shell.match(/^\s*onJsonImport: (.+),\r?$/mu)?.[1];
  assert(callback, 'The actual mounted Archiver callback must be tested');
  const calls = [];
  const importSource = new Function('platformJsonDefinitions', 'performSourceImport', `return (${callback});`)(
    platformJsonDefinitions, async (kind, platform) => { calls.push({ kind, platform }); return true; });
  for (const { id } of platformJsonDefinitions.filter(item => item.available)) {
    assert.equal(await importSource(id), true, `${id} must reach the native picker, not silently return false`);
    assert.deepEqual(calls.at(-1), { kind: 'platform_json', platform: id });
  }
  const count = calls.length;
  assert.equal(await importSource('unknown'), false);
  assert.equal(calls.length, count);
});
test('file index routes official and Agent Tool sources through the native picker', async () => {
  const dom = new JSDOM(html, { url: 'https://cloudig.local' });
  const saved = { document: globalThis.document, window: globalThis.window, AbortController: globalThis.AbortController };
  Object.assign(globalThis, { document: dom.window.document, window: dom.window, AbortController: dom.window.AbortController });
  const root = dom.window.document.importNode(dom.window.document.querySelector('#archiver-template').content.firstElementChild, true);
  dom.window.document.body.append(root);
  const imports = [], originals = [...root.querySelectorAll('.archiver-claude-quote')].map(n => n.innerHTML);
  let view;
  try {
    view = mountPlatformJsonIndex({ root, state: { language: 'zh-CN', theme: 'dawn' }, onImport: platform => imports.push(platform), onClose: () => view.cleanup() });
    assert.equal(root.querySelectorAll('[data-json-platform]').length, 15);
    assert.equal(root.querySelector('.archiver-json-heading h1').textContent, '导入平台文件');
    assert.deepEqual(platformJsonDefinitions.filter(d => d.available).map(d => d.id), ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'qwen', 'mistral', 'muse', 'cline', 'sillytavern', 'kimi-code', 'claude-code', 'antigravity', 'dsh', 'codex']);
    assert.match(root.querySelector('.archiver-json-heading p').textContent, /Qwen.*JSON.*完整 ZIP.*Claude.*DeepSeek.*JSON/u);
    assert.equal(root.querySelectorAll('[data-json-input="json"]').length, 2);
    assert.deepEqual([...root.querySelectorAll('[data-json-input="zip-json"]')].map(n=>n.dataset.jsonPlatform),['chatgpt','claude','deepseek']);
    assert.match(root.querySelector('[data-json-platform="gemini"]').textContent,/Takeout.*JSON/u);
    assert.equal(root.querySelectorAll('[data-json-input="jsonl"]').length, 4);
    assert.equal(root.querySelectorAll('[data-json-input="zip"]').length, 4);
    assert.equal(root.querySelectorAll('.archiver-json-desk').length, 1);
    assert.equal(root.querySelector('.archiver-json-desk').getAttribute('aria-hidden'), 'true');
    assert.equal(root.querySelector('.archiver-json-desk text'), null, 'Hero contains no user-facing copy');
    assert.equal(root.querySelectorAll('[data-json-group="agent"] [data-json-platform]').length, 7);
    for (const [platform, guide] of Object.entries(platformJsonImportGuides)) {
      const card = root.querySelector(`[data-json-platform="${platform}"]`);
      assert.equal(card.querySelector('code').textContent, guide.file);
      assert.equal(card.querySelector('.archiver-json-import-hint').textContent, guide.zh);
      assert.match(card.querySelector('small').textContent, platformJsonDefinitions.find(d=>d.id===platform).group === 'agent' ? /选择本机对话或文件/u : /选择(JSON|ZIP).*可多选/u);
      assert.equal(card.querySelector('.archiver-json-file-art').getAttribute('aria-hidden'), 'true');
      assert.equal(card.querySelector('button'), null, 'File art must not turn the card into nested controls');
    }
    assert.match(root.querySelector('[data-json-platform="grok"]').textContent, /完整ZIP.*无需解压/u);
    assert.match(root.querySelector('[data-json-platform="mistral"]').textContent, /完整ZIP.*包内多篇对话/u);
    assert.match(root.querySelector('[data-json-platform="codex"]').textContent, /JSONL/u);
    assert.equal(root.querySelector('[data-json-platform="chatgpt"] code').textContent, '*.zip / conversations*.json');
    assert.match(root.querySelector('[data-json-platform="chatgpt"]').textContent, /官方 ZIP.*隐私总包.*JSON 分片.*对话包.*附件/u);
    root.querySelector('[data-json-platform="muse"]').click(); await tick();
    assert.deepEqual(imports, ['muse']);
    view = mountPlatformJsonIndex({ root, state: { language: 'zh-CN', theme: 'dawn' }, onImport: platform => imports.push(platform), onClose: () => view.cleanup() });
    view.updateState({ language: 'en', theme: 'star-night' }); await tick();
    assert.equal(root.querySelector('.archiver-json-heading h1').textContent, 'Import Platform Files');
    assert.match(root.querySelector('.archiver-json-heading p').textContent, /Qwen.*JSON.*complete ZIP.*ChatGPT.*Claude.*DeepSeek.*JSON/u);
    assert.match(root.querySelector('[data-json-platform="chatgpt"]').textContent, /official ZIP.*conversation JSON.*privacy bundle.*omits bundled files/u);
    for (const [platform, guide] of Object.entries(platformJsonImportGuides)) assert.equal(root.querySelector(`[data-json-platform="${platform}"] .archiver-json-import-hint`).textContent, guide.en);
    for (const platform of ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'qwen', 'mistral', 'muse', 'cline', 'sillytavern', 'kimi-code', 'claude-code', 'antigravity', 'dsh', 'codex']) {
      root.querySelector(`[data-json-platform="${platform}"]`).click(); await tick();
      if(platformJsonDefinitions.find(d=>d.id===platform).group === 'agent') {
        const manual = [...root.querySelectorAll(".local-session-footer button")].find(n=>n.textContent==="手动选择文件");
        assert.ok(manual); manual.click(); await tick();
      }
      assert.equal(imports.at(-1), platform); assert.equal(root.querySelector('[data-json-index]'), null);
      view = mountPlatformJsonIndex({ root, state: { language: 'zh-CN', theme: 'dawn' }, onImport: platform => imports.push(platform), onClose: () => view.cleanup() });
    }
    assert.deepEqual(imports, ['muse', 'chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'qwen', 'mistral', 'muse', 'cline', 'sillytavern', 'kimi-code', 'claude-code', 'antigravity', 'dsh', 'codex']);
  } finally { view?.cleanup(); Object.assign(globalThis, saved); dom.window.close(); }
});

test('new platform decorations and controls reuse Claude layout; author epigraphs are exact', async () => {
  const specification = await readFile('../采云界面原型标准-2026-08-28.md', 'utf8');
  for (const line of Object.values(platformJsonQuotes).flat()) assert(specification.includes(line));
  const css = await readFile('src/ui/shell/pages/archiver/platform-json.css', 'utf8');
  assert.match(css, /data-scroll-region|overflow-y: auto/u);
  assert.doesNotMatch(css, /::-webkit-scrollbar/u, 'Use the established shared scrollbar, not a new skin');
  assert.match(css, /prefers-reduced-motion/u);
  assert.match(css, /height: fit-content; max-height: calc\(100% - 46px\)/u, 'Chooser fits its content up to the viewport cap');
  assert.match(css, /\[data-showing-guide\] \{ height: calc\(100% - 46px\); display: grid;/u, 'Guide keeps a bounded reading body independently of card height');
  assert.match(css, /archiver-json-desk \{[^}]*pointer-events: none;/u, 'Decoration never intercepts import/help clicks');
  assert.match(css, /archiver-json-heading h1 \{[^}]*width: fit-content;[^}]*background: transparent;/u, 'Title copy must not carry a hard-ended background');
  assert.match(css, /archiver-json-heading h1 \{[^}]*padding: 8px var\(--import-heading-inset\);[^}]*border-radius: 0;/u, 'Title strip is a straight rectangle with symmetric copy padding, not an arbitrary rounded tail');
  assert.match(css, /archiver-json-heading \{[^}]*#e2b6a3 58%[^}]*#c7e6e9 100%/u, 'The lighter header bridges warm paper and cool illustration colors');
  assert.match(css, /\[data-theme="star-night"\] \.archiver-json-heading \{[^}]*#463556 58%[^}]*#716399 100%/u);
  assert.match(css, /archiver-json-heading h1 \{[^}]*color: #fff;/u);
  assert.match(css, /archiver-json-heading \{[^}]*container-type: inline-size; isolation: isolate;/u);
  assert.match(css, /archiver-json-heading h1::before \{[^}]*top: 0; bottom: 0;[^}]*width: calc\(100cqw \+ 2 \* var\(--import-heading-inset\)\);[^}]*pointer-events: none;/u, 'Ribbon follows title height and header width without obstructing controls');
  assert.match(css, /#bd635700 60%/u, 'Dawn ribbon ends around the description area, before the illustration');
  assert.match(css, /\[data-theme="star-night"\] \.archiver-json-heading h1 \{ color: var\(--cloudig-orange\);/u);
  assert.match(css, /\[data-theme="star-night"\] \.archiver-json-heading h1::before \{[^}]*#7e5eff00 60%/u);
  assert.match(css, /footer button \{[^}]*flex: none; width: auto;/u, 'English return copy sizes the button, not the reverse');
  assert.match(css, /:not\(\.archiver-parser-workspace\):not\(\.archiver-archive-workspace\)/u, 'Preserve the real backdrop planes behind the entry');
  assert.doesNotMatch(css, /\[data-json-group="agent"\][^}]*grid-template-rows: 42px auto/u, 'Agent cards keep room for filename, hint and action rows');
  assert.match(css, /platform-kimi-code\.svg[^}]*background: #000/u, 'Kimi Code white mark receives its black source field');
});

test('agent session picker scopes select-all to main conversations and reports progress, cancellation and retry',async()=>{
  const {showLocalAgentSessions}=await import("../../../src/ui/shell/pages/archiver/antigravity-sessions.js");
  for(const language of ["zh-CN","en"]){
    const dom=new JSDOM("<main></main>"),host=dom.window.document.querySelector("main"),ctrl=new AbortController();
    const all=[null,"subagent","review","archived"].map((kind,i)=>({kind,key:String(i),title:"Entry "+i,complete:true,status:"new"}));
    const calls=[];
    showLocalAgentSessions({host,language,platform:{id:"codex",name:"Codex"},signal:ctrl.signal,
      sessions:async()=>({items:all,total:4}),back(){},manual(){},refreshAgents:async()=>{},
      importSession:async(key,signal,refresh,report)=>{
        calls.push(key);report({phase:"save",completed:50,total:100});
        if(calls.length===1)return new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(signal.reason)));
        if(calls.length===2)throw new Error("test import failed");
        return {filename:"draft.jsonl"};
      }
    });
    const find=q=>host.querySelector(q),click=q=>find(q).click(),scope=find(".local-session-tools select");
    await tick();
    assert.equal(scope.value,"main");assert.equal(host.querySelectorAll("[data-ag-session]").length,1);
    click(".local-session-tools label input");
    scope.value="review";scope.dispatchEvent(new dom.window.Event("change"));
    assert(!find("[data-ag-session] input").checked);
    assert.equal(find("[data-ag-session]").dataset.agSession,"2");
    scope.value="main";scope.dispatchEvent(new dom.window.Event("change"));
    click(".local-session-tools label input");click(".local-session-footer .cloudig-button");
    assert.equal(find("progress").position,.5);assert.equal(find("progress").hidden,false);
    click(".local-session-footer button");await tick();assert(find("progress").hidden);
    click(".local-session-footer .cloudig-button");await tick();
    assert.match(find('[role=status]').textContent,/test import failed/);
    click(".local-session-footer .cloudig-button");await tick();
    assert(find(".local-session-badge[data-status=imported]"));
    assert.deepEqual(calls,["0","0","0"]);
    ctrl.abort();dom.window.close();
  }
});

test("one Inbox choice follows the user through local sessions and file selection; receipts use the returned name",async()=>{
  const dom=new JSDOM(html,{url:"https://cloudig.local/"});
  const previous={document:globalThis.document,window:globalThis.window,AbortController:globalThis.AbortController};
  Object.assign(globalThis,{document:dom.window.document,window:dom.window,AbortController:dom.window.AbortController});
  const root=document.querySelector("#archiver-template").content.firstElementChild.cloneNode(true);
  document.body.append(root);
  const calls=[],target="Inbox/My files/Agent",savedPath=target+"/log (2).jsonl";
  let view;
  const launch=()=>mountPlatformJsonIndex({root,state:{language:"zh-CN",theme:"dawn"},getFolders:()=>[
    {path:"Inbox",trust:"standard"},{path:target,trust:"trusted"},{path:"Conversations/Other",trust:"trusted"}],
    onImport:(p,d)=>calls.push([p,d]),onClose:()=>view.cleanup(),revealInbox:f=>calls.push(f),showImported:files=>calls.push(files),
    sessions:async()=>({total:1,items:[{key:"s",title:"My bot",status:"new",complete:true}]}),
    importSession:async(...args)=>{calls.push(args[4]);return {savedPath,filename:"log (2).jsonl"}}});
  const find=q=>root.querySelector(q),click=q=>find(q).click();
  try{
    view=launch();
    const select=find("[data-inbox-target]");
    assert.equal(select.options.length,2);
    assert.equal(select.value,"Inbox");
    select.value=target;select.dispatchEvent(new window.Event("change"));
    assert.equal(find(".import-destination>span").hidden,false);
    click("[data-json-platform=codex]");await tick();
    assert.equal(find("[data-inbox-target]").value,target);
    click(".session-back");assert.equal(find("[data-inbox-target]").value,target);
    click("[data-json-platform=codex]");await tick();
    click("[data-ag-session] input");click(".local-session-footer .cloudig-button");await tick();
    assert.equal(find(".session-path").textContent,savedPath);
    click(".session-locate");assert.equal(find("[data-ag-session] input").checked,false);
    click(".session-show-import");assert.deepEqual(calls,[target,savedPath,[savedPath]]);
    view=launch();find("[data-inbox-target]").value=target;find("[data-inbox-target]").dispatchEvent(new window.Event("change"));
    click("[data-json-platform=chatgpt]");await tick();assert.deepEqual(calls.at(-1),["chatgpt",target]);
  }finally{view?.cleanup();Object.assign(globalThis,previous);dom.window.close()}
});
