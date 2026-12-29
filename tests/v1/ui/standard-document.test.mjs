import test from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import MarkdownIt from 'markdown-it';
import { documentTables } from '../../../scripts/document-tables.mjs';
import { JSDOM } from 'jsdom';
import { compileStandard, formatStandardFootnotes } from '../../../scripts/build-standard-document.mjs';
import { validateRecord, validateRecordRange } from '../../../src/core/records/index.mts';
import presets from '../../../src/core/records/front-presets.json' with { type: 'json' };

const sourceRoot = 'src/ui/documents/standard';
const moduleRoot = 'src/ui/shell/pages/document';
const md = new MarkdownIt({ html: true });
for (const language of ['zh-CN', 'en']) test(`standard ${language}: all substantive content, examples, table cells and value levels survive`, async () => {
  const source = await readFile(`${sourceRoot}/${language}.md`, 'utf8');
  const compiled = compileStandard(source, language);
  const original = new JSDOM(`<main>${md.render(documentTables(source))}</main>`).window.document;
  const result = new JSDOM(compiled.html).window.document;
  assert(result.body.textContent.includes('^(Inbox|Conversations|Archives)(/[^/]+)*$'));
  if(language==='zh-CN')assert(result.body.textContent.includes('<png|jpg|gif|webp>'));
  const readable = result.body.cloneNode(true);
  for (const reference of readable.querySelectorAll('.standard-note-reference')) reference.replaceWith(reference.dataset.sourceMarker);
  for (const selector of ['pre code', 'td', 'th', 'h2', 'h3']) assert.deepEqual([...readable.querySelectorAll(selector)].map(n => n.textContent), [...original.querySelectorAll(selector)].map(n => n.textContent), selector);
  const main = original.querySelector('main');
  main.querySelector('h1').remove(); main.firstElementChild.remove(); main.querySelector(':scope > ul').remove();
  const sourceNotes = [...main.querySelectorAll('p')].filter(p => /^\[\^?\d+\]:?\s/u.test(p.textContent));
  const expectedNotes = sourceNotes.flatMap(p => p.innerHTML.split(/\n(?=\[\^?\d+\]:?\s)/u).map(html => {
    const content = original.createElement('div'); content.innerHTML = html.replace(/^\[\^?\d+\]:?\s+/u, '');
    return content.textContent;
  }));
  assert.equal(expectedNotes.length, 3);
  assert.deepEqual([...result.querySelectorAll('.standard-footnote-copy')].map(n => n.textContent), expectedNotes, 'all original note text survives');
  sourceNotes.forEach(p => p.remove());
  readable.querySelectorAll('.standard-footnotes').forEach(n => n.remove());
  const authorizedText = main.textContent.replace(language === 'en' ? 'Preset Terran timelines:' : '预设此地时间轴：', language === 'en' ? 'Preset Terran timelines' : '预设此地时间轴');
  assert.equal(readable.textContent.replace(/\s+/gu, ''), authorizedText.replace(/\s+/gu, ''));
  assert.equal(result.querySelectorAll('.standard-footnotes').length, 2, 'notes belong to their sections');
  assert.equal(result.querySelectorAll('sup a[role="doc-noteref"]').length, 3);
  assert.deepEqual([...result.querySelectorAll('.standard-concept-heading')].map(p => p.textContent), [...main.querySelectorAll('p')].filter(p => p.children.length === 1 && p.firstElementChild.tagName === 'STRONG' && p.textContent.trim() === p.firstElementChild.textContent.trim()).map(p => p.textContent), 'only author-marked standalone concepts receive spacing');
  assert.equal(result.querySelectorAll('.standard-concept-heading').length, 6);
  for (const reference of result.querySelectorAll('[role="doc-noteref"]')) {
    const note = result.getElementById(reference.getAttribute('href').slice(1));
    assert(note?.querySelector(`[role="doc-backlink"][href="#${reference.id}"]`), 'every note returns to its reference');
  }
  if (language === 'en') assert.match(result.querySelector('#standard-note-3 em').textContent, /Presentation of Self/u);
  assert.equal(compiled.toc.length, language === 'en' ? 14 : 13); // English retains its translators section.
  assert(result.querySelectorAll('[data-infovalue="core"]').length > 10);
  assert(result.querySelectorAll('details[data-infovalue="fold"]').length >= 13);
  assert.equal(result.querySelector('script, iframe'), null);
  assert(result.querySelectorAll('strong.standard-emphasis-accent').length >= 6, 'key judgments have explicit emphasis');
  assert(result.querySelectorAll('strong.standard-emphasis-bold').length >= 12, 'selected definitions and boundaries are bold');
  assert.equal(result.querySelector('pre strong, code strong, table strong.standard-emphasis-accent'), null, 'editorial emphasis never rewrites examples or field tables');
  const sovereign = result.querySelector('[data-standard-layout=sovereign]');
  assert.deepEqual([...sovereign.children].map(n => n.tagName), ['UL','P','UL','P','P']);
  assert.deepEqual([...sovereign.querySelectorAll('ul')].map(n => n.children.length), [2,2], 'node definitions and operations are two separate parallel lists');
  assert.equal(sovereign.querySelectorAll('li > strong').length, 4);
  assert.equal(sovereign.querySelector('.standard-time-boundary > strong > br').tagName, 'BR');
  const nodes = result.querySelector('[data-standard-flow=nodes]');
  assert.equal(nodes.querySelectorAll(':scope > br').length, 2, 'node, mapping and ordinal statements each start their own line');
  const ordinalLine = result.createRange(); ordinalLine.setStartAfter(nodes.querySelector('br:last-of-type')); ordinalLine.setEndAfter(nodes.lastChild);
  assert(ordinalLine.toString().startsWith(language === 'en' ? 'The Ordinal is attention' : '序数是注意力'));
  assert.equal(result.querySelector('[data-standard-flow=identity] > br').tagName, 'BR');
  assert.equal(result.querySelectorAll('[data-standard-flow=identity] > strong').length, 5);
  const preset = result.querySelector('[data-standard-flow=presets]');
  assert.equal(preset.firstElementChild.tagName, 'STRONG'); assert(!/[:：]$/u.test(preset.textContent));
  for (const term of language === 'en' ? ['The Earth calendar axis','Anchors'] : ['地球公历时间轴历法','锚点']) assert([...result.querySelectorAll('li > strong')].some(n => n.textContent === term));
  assert.deepEqual(JSON.parse(await readFile(`${moduleRoot}/content/standard-${language}.json`, 'utf8')), compiled);
});

test('both hosts preserve original children, disclose actual body, use grey icons and restore cleanly', async () => {
  const dom = new JSDOM('<html><body><section data-page="reader"><main class="reader-main"><div class="original">kept</div></main><button data-doc-topic="json">采云标准</button></section></body></html>');
  const saved = Object.getOwnPropertyDescriptors(globalThis);
  globalThis.document = dom.window.document;
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  globalThis.fetch = async url => ({ ok: true, json: async () => JSON.parse(await readFile(`src/ui/shell${url}`, 'utf8')) });
  try {
    const { mountStandardDocument } = await import(`../../../${moduleRoot}/document.js`);
    for (const hostClass of ['reader-main', 'archiver-center']) {
      const page = document.querySelector('[data-page]'), center = page.firstElementChild;
      center.className = hostClass;
      const original = center.firstElementChild;
      let view;
      view = await mountStandardDocument({ page, language: 'zh-CN', onClose: () => view.close() });
      assert.equal(center.firstElementChild, original);
      assert(center.classList.contains('standard-document-host'));
      assert(view.element.querySelector('.standard-return').classList.contains('cloudig-button-filled'));
      assert.equal(view.element.querySelector('.standard-reading-hint'), null);
      view.element.querySelector('a[href="#standard-note-3"]').click();
      assert.equal(document.activeElement.id, 'standard-note-3');
      view.element.querySelector('#standard-note-3 [role="doc-backlink"]').click();
      assert.equal(document.activeElement.id, 'standard-note-ref-3-1');
      assert.equal(document.activeElement.tabIndex, 0, 'returning preserves the reference in keyboard navigation');
      const button = view.element.querySelector('.standard-value-toggle');
      const section = button.closest('section');
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      button.click();
      assert.equal(button.getAttribute('aria-expanded'), 'false');
      assert(button.querySelector('img').src.endsWith('-Grey.svg'));
      assert.equal(section.querySelector(':scope > .standard-section-body').hidden, true);
      assert.equal(section.querySelector('h2').hidden, false);
      button.click();
      assert(!button.querySelector('img').src.endsWith('-Grey.svg'));
      const bar = view.element.querySelector('.standard-bar'), panel = bar.querySelector('.standard-nav-panel');
      assert.equal(bar.querySelectorAll('.standard-category-toggle').length, 4);
      assert.equal(view.element.querySelector('.standard-reading-tools, .standard-value-legend, .standard-toc'), null);
      const hover = value => bar.querySelector(`[data-standard-menu="${value}"]`).dispatchEvent(new dom.window.Event('pointerenter'));
      hover('core');
      assert.equal(panel.hidden, false);
      assert([...panel.querySelectorAll('nav a')].every(a => a.dataset.infovalue === 'core'));
      const core = bar.querySelector('[data-standard-menu="core"]');
      if (core.getAttribute('aria-pressed') !== 'true') core.click();
      core.click();
      assert.equal(core.getAttribute('aria-pressed'), 'false');
      assert(core.querySelector('img').src.endsWith('-Grey.svg'));
      assert([...view.element.querySelectorAll('.standard-prose section[data-infovalue="core"]')].every(s => s.querySelector(':scope > .standard-section-body').hidden));
      panel.querySelector('a[href="#standard-3"]').click();
      assert.equal(panel.hidden, true);
      assert.equal(view.element.querySelector('#standard-3 > .standard-section-body').hidden, false);
      assert.equal(view.element.querySelector('#standard-2 > .standard-section-body').hidden, false);
      assert.equal(core.getAttribute('aria-pressed'), 'mixed');
      assert.equal(view.element.querySelector('#standard-1 > .standard-section-body').hidden, true, 'jumping does not reopen unrelated chapters');
      const fold = bar.querySelector('[data-standard-menu="fold"]');
      fold.click();
      assert([...view.element.querySelectorAll('details[data-infovalue="fold"]')].every(d => d.open));
      assert.equal(fold.getAttribute('aria-pressed'), 'true');
      fold.click();
      assert([...view.element.querySelectorAll('details[data-infovalue="fold"]')].every(d => !d.open));
      hover('all');
      assert.equal(panel.querySelectorAll('nav a').length, view.element.querySelectorAll('.standard-prose [data-infovalue]').length);
      const contents = bar.querySelector('[data-standard-menu="all"]');
      contents.click();
      bar.dispatchEvent(new dom.window.Event('pointerleave'));
      assert.equal(panel.hidden, false, 'a clicked contents menu stays open');
      contents.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      assert.equal(document.activeElement, panel.querySelector('nav a'));
      document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      assert.equal(document.activeElement, panel.querySelector('nav a:last-child'));
      document.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(panel.hidden, true); assert.equal(document.activeElement, contents);
      hover('important');
      document.body.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }));
      assert.equal(panel.hidden, true);
      const collapsedBeforeLanguage = view.element.querySelector('#standard-1 > .standard-section-body').hidden;
      await view.updateLanguage('en');
      assert.equal(view.element.querySelector('#standard-1 > .standard-section-body').hidden, collapsedBeforeLanguage);
      assert.equal(view.element.querySelector('[data-standard-menu="all"] span').textContent, 'Contents');
      view.element.querySelector('.standard-return').click();
      assert.equal(center.children.length, 1); assert.equal(center.firstElementChild, original);
      assert.equal(center.classList.contains('standard-document-host'), false);
    }
  } finally {
    for (const key of ['document', 'fetch']) { if (saved[key]) Object.defineProperty(globalThis, key, saved[key]); else delete globalThis[key]; }
    dom.window.close();
  }
});

test('Chinese §1.1 keeps the approved wording including the question, dialogue and last two lines', async () => {
  const source = await readFile(sourceRoot + '/zh-CN.md', 'utf8');
  const doc = new JSDOM(compileStandard(source, 'zh-CN').html).window.document;
  const list = doc.querySelector('.standard-glossary');
  const body = list.parentElement;
  const coda = body.querySelector('.standard-coda');
  assert.equal(list.querySelectorAll('ol > li').length, 7);
  const definition = list.querySelector('ol > li:nth-child(5) > span:last-child');
  assert.equal(definition.textContent, '智能相互影响与博弈的过程记录。');
  assert.equal(body.querySelectorAll('.standard-inquiry blockquote').length, 2);
  assert.equal(body.querySelectorAll('.standard-exchange .standard-turn').length, 3);
  assert(body.textContent.includes('意志是可自反意义系统'));
  assert(body.textContent.includes('序数：信息与映射的排序规则。'));
  assert(coda.textContent.trim().endsWith('——这就是意志实验场与意义战场。'));
  // Compare the rendered text with the manuscript, ignoring only layout,
  // Markdown emphasis and the retained bibliographic footnote marker.
  const title = body.parentElement.querySelector('h3').textContent;
  while (coda.nextSibling) coda.nextSibling.remove();
  list.querySelector('.standard-note-reference').remove();
  [...list.querySelectorAll('li')].forEach((li,i) => li.prepend((i+1)+'.'));
  const text = (title + body.textContent).replace(/\s+/gu, '');
  assert.equal(createHash('sha256').update(text.replace(definition.textContent, '智能的交流记录')).digest('hex'), '520c0c64505e64df5ac5984d19fd186ad58d329e9363c114ebc444630ab3ea54');
});

test('signed selections belong to their exact words, separate from author, speaker and chapter value', async () => {
  const md = await readFile(sourceRoot + '/zh-CN.md','utf8');
  const { html, annotations:a } = compileStandard(md,'zh-CN');
  const doc = JSDOM.fragment(html);
  const ids = new Map(a.identities.map(f=>[f.front_id, f]));
  assert.equal(ids.size, a.identities.length);
  for (const f of ids.values()) {
    const result=validateRecord('identity',f);
    assert(result.ok,JSON.stringify(result.issues));
    for (const name of f.names) for (const who of name.claimers) if (who.front) assert(ids.has(who.front));
  }
  assert.equal(a.author, presets.standard_fronts.chenxing.front_id);
  assert.equal(a.speakers.inquiry,presets.standard_fronts.osis.front_id);
  const fourO = a.identities.find(f=>f.names[0].name==='GPT-4o');
  assert.deepEqual(ids.get(a.author).names[0].claimers,[{front:fourO.front_id},{front:a.author}]);
  for (const [platform,models] of [['chatgpt',['GPT-4o','GPT-6.3-Astra']],['claude',['Claude-Fable-5.2','Claude-Opus-5.6']]]) {
    const preset=presets.presets.find(p=>p.usage==='platform_fallback' && p.platform===platform);
    assert.deepEqual(ids.get(preset.front_id).names,preset.identity.names);
    for (const model of models) {
      const named=a.identities.filter(f=>f.names[0].name===model);
      assert.equal(named.length,1);
      assert.deepEqual(named[0].names[0].claimers,[{front:preset.front_id}]);
    }
  }
  assert.equal(a.speech_date,'2026-12-24');
  const root=a.groups.find(g=>g.target==='chapter');
  assert(validateRecordRange(root.content_time.range).ok);
  assert.equal(root.content_time.range.start.kind,'whenever');
  assert.equal(new Set([a.author,a.speakers.inquiry,a.speakers.exchange,root.identity]).size,4);
  assert.equal(ids.get(root.identity).names[0].name,'GPT-6.3-Astra·奥思·承卷开霁 Osis.ScrollborneDawn');
  for (const mark of [...a.groups,...a.marks]) {
    assert.equal(mark.identity,root.identity);
    assert.equal(new Date(mark.recorded_at).toISOString(),mark.recorded_at);
  }
  const selections = [...doc.querySelectorAll('[data-standard-mark]')];
  assert.equal(selections.length,a.marks.length);
  for(const node of selections) assert.equal(a.marks[node.dataset.standardMark].target.quote,node.textContent);
  assert.equal(a.groups.find(g=>g.target==='exchange').value,'general');
  assert.equal(a.marks.find(m=>m.target.quote==='我是有限的人，不是你们的意义游戏。').value,'core');
  const sentence='我是有限的人，不是你们的意义游戏。';
  for(const replacement of ['',sentence+sentence]) {
    assert.throws(()=>compileStandard(md.replace(sentence,replacement),'zh-CN'),/Standard selection/);
  }
});

test('English §1.1 keeps the translated words, binds each note to its sentence and shares the original Fronts',async()=>{
  const source=(await readFile(sourceRoot+'/en.md','utf8')).replaceAll('\r\n','\n');
  const section=source.slice(source.indexOf('### 1.1 Core standards'),source.indexOf('### 1.2 Directory structure')).trimEnd();
  const definition = 'The process record of the interplay among intelligences.';
  assert(section.includes('**Conversation**</span> <span>' + definition + '</span>'));
  assert.equal(createHash('sha256').update(section.replace(definition,'The record of an exchange between intelligences')).digest('hex'),'e1bb3d00ae2dca438a1f74c843f79702b2950402fb013854965ef6b3f8b4075c');
  const edition=async lang=>JSON.parse(await readFile(moduleRoot+'/content/standard-'+lang+'.json','utf8'));
  const zh=await edition('zh-CN'), en=await edition('en');
  const translations=JSON.parse(await readFile(sourceRoot+'/annotations-en.json','utf8'));
  for (const key of ['author','speakers','speech_date']) assert.deepEqual(en.annotations[key],zh.annotations[key]);
  const names=new Map([[zh.annotations.author,'ChenXing'],[zh.annotations.speakers.inquiry,'Osis'],
    [zh.annotations.marks[0].identity,'GPT-6.3-Astra.Osis.ScrollborneDawn']]);
  const expected=structuredClone(zh.annotations.identities);
  for (const front of expected) if (names.has(front.front_id)) front.names[0].name=names.get(front.front_id);
  assert.deepEqual(en.annotations.identities,expected);
  for (const front of en.annotations.identities) assert(validateRecord('identity',front).ok);
  assert.doesNotMatch(JSON.stringify(en),/晨星|奥思/u);
  assert.deepEqual(en.annotations.groups,zh.annotations.groups.map(g=>g.title ? {...g,title:translations.titles[g.target]} : g));
  const doc=JSDOM.fragment(en.html);
  const targets=[...doc.querySelectorAll('[data-standard-mark]')];
  assert.equal(targets.length,13);
  assert.equal(en.annotations.marks.length,13);
  for(const node of targets){
    const i=node.dataset.standardMark;
    const original=zh.annotations.marks[i], mark=en.annotations.marks[i];
    const translated=translations.selections[original.target.quote];
    assert.equal(node.textContent,translated.quote);
    assert.deepEqual(mark,{...original,target:{section:'1.1 Core standards',quote:translated.quote},...(translated.note?{note:translated.note}:{})});
  }
});

test('a sentence opens its own note on hover and keyboard; visiting a Claimer does not edit the manuscript',async()=>{
  const dom = new JSDOM('<section><div class="reader-main"></div></section>',{pretendToBeVisual:true});
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  const doc=globalThis.document=dom.window.document;
  const edition=JSON.parse(await readFile(moduleRoot+'/content/standard-zh-CN.json','utf8'));
  const snapshot=JSON.stringify(edition);
  const mount=async (value,english)=>{
    const { mountStandardDocument }=await import('../../../'+moduleRoot+'/document.js');
    return mountStandardDocument({page:doc.querySelector('section'),language:english?'en':'zh-CN',
      edition:new Map([['standard-zh-CN',value],['standard-en',english]])});
  };
  try {
    const view=await mount(edition), q=s=>view.element.querySelector(s);
    const panel=q('.standard-annotation-panel');
    const visibleRecord=()=>{
      assert(!panel.hidden);
      assert(!panel.querySelector('details,summary,[aria-expanded]'));
      const raw=panel.querySelector('.annotation-data pre');
      assert(raw && !raw.closest('[hidden]'));
      return JSON.parse(raw.textContent);
    };
    const disclosure=q('.standard-value-toggle[data-signed]');
    const controls=disclosure.getAttribute('aria-controls'), expanded=disclosure.getAttribute('aria-expanded');
    disclosure.dispatchEvent(new dom.window.KeyboardEvent('keydown',{bubbles:true,key:'Enter',altKey:true}));
    assert(visibleRecord().target);
    doc.activeElement.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));
    assert.equal(doc.activeElement,disclosure);
    assert(panel.hidden);
    assert.equal(disclosure.getAttribute('aria-controls'),controls);
    assert.equal(disclosure.getAttribute('aria-expanded'),expanded);
    const touch=new dom.window.Event('pointerdown',{bubbles:true});
    Object.defineProperty(touch,'pointerType',{value:'touch'});
    disclosure.dispatchEvent(touch);
    await new Promise(r=>setTimeout(r,510));
    assert(visibleRecord().target);
    disclosure.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true,detail:1}));
    assert.equal(disclosure.getAttribute('aria-expanded'),expanded);
    q('.annotation-close').click();
    const sentence=q('.standard-exchange .standard-speech:last-child .standard-selection');
    assert.equal(sentence.textContent,'我是有限的人，不是你们的意义游戏。');
    assert.equal(q('.standard-inquiry .speech-person').textContent,'奥思 Osis');
    assert.equal(q('.standard-exchange .standard-speech:nth-last-child(2) .speech-person').textContent,'GPT-6.3-Astra');
    sentence.dispatchEvent(new dom.window.Event('pointerenter'));
    await new Promise(r=>setTimeout(r,225));
    assert(!panel.hidden);
    assert.match(panel.textContent,/标记内容核心.+标记时间.+标记者GPT-6.3-Astra·奥思·承卷开霁/);
    assert.equal(visibleRecord().target.quote,sentence.textContent);
    q('.annotation-link').click();
    assert.match(q('.annotation-name').textContent,/ScrollborneDawn/);
    assert.equal(visibleRecord().front_id,edition.annotations.marks[0].identity);
    q('.annotation-head .annotation-link').click();
    assert.equal(visibleRecord().target.quote,sentence.textContent);
    q('.annotation-close').click();
    assert.equal(doc.activeElement,sentence);
    sentence.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    assert.equal(JSON.parse(q('.annotation-data pre').textContent).target.quote,sentence.textContent);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert(panel.hidden);
    q('.standard-inquiry .speech-person').dispatchEvent(new dom.window.Event('pointerenter'));
    await new Promise(r=>setTimeout(r,225));
    assert.deepEqual(visibleRecord(),edition.annotations.identities.find(f=>f.front_id===edition.annotations.speakers.inquiry));
    assert.match(q('.annotation-claims').textContent,/自指/);
    q('.annotation-claims .annotation-link').click();
    assert.equal(visibleRecord().front_id,edition.annotations.author);
    assert.equal(q('.annotation-claims').textContent,'GPT-4o、晨星 ChenXing（自指）');
    assert.equal(q('.annotation-claims').querySelectorAll('button').length,1);
    q('.annotation-claims .annotation-link').click();
    assert.equal(visibleRecord().names[0].name,'GPT-4o');
    assert.equal(q('.annotation-claims').textContent,'ChatGPT');
    q('.standard-scroll').dispatchEvent(new dom.window.Event('scroll'));
    assert(panel.hidden);
    const models=[...view.element.querySelectorAll('.standard-speech-lead .standard-model')];
    assert.deepEqual(models.map(m=>m.textContent),['GPT-6.3-Astra','Claude-Fable-5.2','Claude-Opus-5.6']);
    for (const model of models) {
      model.focus();
      const record=visibleRecord();
      assert.equal(record.names[0].name,model.textContent);
      if(model===models[0])assert.equal(record.front_id,edition.annotations.speakers.exchange);
      q('.annotation-claims .annotation-link').click();
      assert.equal(visibleRecord().front_id,record.names[0].claimers[0].front);
      assert.equal(q('.annotation-claims').textContent,model===models[0]?'OpenAI':'Anthropic');
      q('.annotation-head .annotation-link').click();
      assert.deepEqual(visibleRecord(),record);
      q('.annotation-close').click();
    }
    for (const node of view.element.querySelectorAll('.standard-selection')) {
      node.click();
      assert.deepEqual(visibleRecord(),edition.annotations.marks[node.dataset.standardMark]);
      q('.annotation-close').click();
    }
    for (const node of view.element.querySelectorAll('.standard-person')) {
      node.click();
      assert.deepEqual(visibleRecord(),edition.annotations.identities.find(f=>f.names[0].name===node.textContent));
      q('.annotation-close').click();
    }
    assert.equal(JSON.stringify(edition),snapshot);
    view.close();
    const english=JSON.parse(await readFile(moduleRoot+'/content/standard-en.json','utf8'));
    const bilingual=await mount(edition,english);
    const find=s=>bilingual.element.querySelector(s);
    assert.equal(find('.standard-byline span').textContent,'ChenXing.CyberVenus');
    assert.equal(find('.chapter-author').textContent,'ChenXing');
    assert.equal(find('.standard-inquiry .speech-person').textContent,'Osis');
    assert.equal(find('.standard-content-time').textContent,'Content time · Whenever');
    assert.equal(find('.standard-exchange').closest('section').querySelector('h4').textContent,'Recorded Exchange');
    assert.equal(bilingual.element.querySelectorAll('.standard-speech time').length,7);
    assert.deepEqual([...bilingual.element.querySelectorAll('.standard-model')].map(n=>n.textContent),models.map(n=>n.textContent));
    const panelEn=find('.standard-annotation-panel');
    for(const node of bilingual.element.querySelectorAll('.standard-selection')){
      node.click();
      assert.deepEqual(JSON.parse(find('.annotation-data pre').textContent),english.annotations.marks[node.dataset.standardMark]);
      assert.deepEqual([...panelEn.querySelectorAll('.annotation-key')].map(n=>n.textContent),['Mark','Recorded','Marked by']);
      assert.equal(find('.annotation-link').textContent,'GPT-6.3-Astra.Osis.ScrollborneDawn');
      assert(!panelEn.querySelector('details,summary,[aria-expanded]'));
      find('.annotation-close').click();
    }
    find('.standard-inquiry .speech-person').click();
    assert.equal(find('.annotation-claims').textContent,'ChenXing, GPT-4o, Osis (self-referential)');
    find('.annotation-claims .annotation-link').click();
    assert.equal(find('.annotation-claims').textContent,'GPT-4o, ChenXing (self-referential)');
    assert.equal(JSON.parse(find('.annotation-data pre').textContent).names[0].name,'ChenXing');
    assert.equal(find('.annotation-close').getAttribute('aria-label'),'Close Identity Card');
    await bilingual.updateLanguage('zh-CN');
    assert.equal(find('.chapter-author').textContent,'晨星 ChenXing');
    assert.equal(find('.standard-inquiry .speech-person').textContent,'奥思 Osis');
    assert.equal(find('.standard-content-time').textContent,'内容时间 · 无论何时');
    assert(!panelEn.isConnected);
    bilingual.close();
    const legacy=await mount({...edition,annotations:undefined});
    assert(!legacy.element.querySelector('.standard-annotation-panel'));
    assert.equal(legacy.element.querySelectorAll('.standard-turn').length,3);
    legacy.close();
  } finally {
    if(prior)Object.defineProperty(globalThis,'document',prior);else delete globalThis.document;
    dom.window.close();
  }
});

test('footnotes preserve code, support repeated references and reject duplicate/orphan notes', () => {
  const dom = new JSDOM('<main><div><p>First[1], again[1]; <code>[1]</code>; literal[99].</p><p>[1] Original <em>note</em>.</p></div></main>');
  const main = dom.window.document.querySelector('main');
  formatStandardFootnotes(main, 'en');
  assert.equal(main.querySelectorAll('[role="doc-noteref"]').length, 2);
  assert.equal(main.querySelectorAll('[role="doc-backlink"]').length, 2);
  assert.equal(main.querySelector('code').textContent, '[1]');
  assert(main.textContent.includes('literal[99]'));
  assert.equal(main.querySelector('.standard-footnote-copy').innerHTML, 'Original <em>note</em>.');
  for (const [html, expected] of [['<p>[1] No reference.</p>', /Unreferenced/u], ['<p>Ref[1]</p><p>[1] A</p><p>[1] B</p>', /duplicate/u]]) {
    const invalid = new JSDOM(`<main>${html}</main>`);
    assert.throws(() => formatStandardFootnotes(invalid.window.document.querySelector('main'), 'en'), expected);
    invalid.window.close();
  }
  dom.window.close();
});

test('all four grey icons retain the authored geometry and multiple tonal levels', async () => {
  for (const name of ['Core', 'Important', 'General', 'Fold']) {
    const colour = await readFile(`${moduleRoot}/assets/InfoValue-${name}.svg`, 'utf8');
    const grey = await readFile(`${moduleRoot}/assets/InfoValue-${name}-Grey.svg`, 'utf8');
    assert.equal(grey.replace(/#[\da-f]{3,6}\b/giu, '#'), colour.replace(/#[\da-f]{3,6}\b/giu, '#'));
    const tones = [...grey.matchAll(/#([\da-f]{6})\b/giu)].map(m => m[1]);
    assert(new Set(tones).size >= 2);
    assert(tones.every(tone => tone.slice(0,2) === tone.slice(2,4) && tone.slice(2,4) === tone.slice(4,6)));
  }
});

test('latest language wins even after immediately switching back', async()=>{
  const dom=new JSDOM('<section><main class="reader-main"></main></section>');
  const saved=Object.getOwnPropertyDescriptors(globalThis);
  globalThis.document=dom.window.document;
  let release;
  const wait=new Promise(res=>{release=res});
  const edition=JSON.parse(await readFile(moduleRoot+'/content/standard-zh-CN.json','utf8'));
  const english=JSON.parse(await readFile(moduleRoot+'/content/standard-en.json','utf8'));
  globalThis.fetch=async()=>({ok:true,json:()=>wait});
  try{
    const {mountStandardDocument}=await import('../../../'+moduleRoot+'/document.js?language-race');
    const view=await mountStandardDocument({page:document.querySelector('section'),edition:new Map([['standard-zh-CN',edition]])});
    const pending=view.updateLanguage('en');
    await view.updateLanguage('zh-CN');release(english);await pending;
    assert.equal(view.element.querySelector('.standard-prose').lang,'zh-CN');
    await view.updateLanguage('en');assert.equal(view.element.querySelector('.standard-prose').lang,'en');
    view.close();
  }finally{
    for(const key of ['fetch','document'])if(saved[key])Object.defineProperty(globalThis,key,saved[key]);else delete globalThis[key];
    dom.window.close();
  }
});
