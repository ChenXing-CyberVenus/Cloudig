import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { brotliDecompressSync } from 'node:zlib';
import { unpackExample } from '../../../scripts/unpack-platform-examples.mjs';
import { restoreArchiveRefs } from '../../../scripts/restore-archive-refs.mjs';
let table;
async function original(file){
    table??=await readJson(siteRoot+'/example-data/index.json');
    const source=table.files.find(x=>x.path===file.path);
    const bytes=await unpackExample(table,source,key=>readFile(siteRoot+'/example-data/'+key+'.bin'),(b,n)=>brotliDecompressSync(b,{maxOutputLength:n}));
    assert.equal(hash(bytes),file.sha256);return Buffer.from(bytes);
}
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { preparePublicReading } from '../../../src/ui/document-site/public-reading.mts';
import { prepareRecordConversationView } from '../../../src/app/reader/view-model.mts';
import { resolveRecordPresentation } from '../../../src/core/records/presentation.mts';
import { inspectRecordConversation } from '../../../src/adapters/reader/record-resource.mts';
import { mountBookmarkDocument } from '../../../src/ui/shell/pages/document/bookmarks.js';
import { siteBase, rebaseApplicationText, ensureDocumentSite } from '../../../scripts/build-document-site.mjs';
const siteRoot = await ensureDocumentSite();
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
test('website chooses a language before styles without storing link or browser defaults', async () => {
    const html = await readFile(siteRoot + '/index.html', 'utf8');
    const script = await readFile(siteRoot + '/preferences.js', 'utf8');
    assert.match(html, /<script src="\.\/preferences\.js"><\/script>\s*<link rel="stylesheet"/);
    const hash = '#platforms/example-1234567890abcdef1234/reader';
    for (const [query, saved, languages, fallback, expected, blocked] of [
        ['?lang=en&theme=dawn', 'zh-CN', ['zh-TW'], 'zh', 'en'],
        ['?lang=zh-CN', 'en', ['fr'], 'fr', 'zh-CN'],
        ['?lang=fr', 'en', ['zh-Hant'], 'zh', 'en'],
        ['', 'zh-CN', ['en'], 'en', 'zh-CN'],
        ['', 'invalid', ['ZH-HK'], 'en', 'zh-CN'],
        ['', null, ['fr', 'zh'], 'zh', 'en'],
        ['', null, [], 'zh', 'zh-CN'],
        ['', null, [], '', 'en'],
        ['', null, ['zh-TW'], 'en', 'zh-CN', true],
        ['?lang=en&theme=star-night', null, ['zh'], 'zh', 'en', true]
    ]) {
        const { window } = new JSDOM('', { url: 'https://example.test/Cloudig/' + query + hash, runScripts: 'outside-only' });
        try {
            Object.defineProperties(window.navigator, { languages: { value: languages }, language: { value: fallback } });
            if (blocked) Object.defineProperty(window, 'localStorage', { get() { throw Error('disabled'); } });
            else if (saved) window.localStorage.setItem('cloudig-docs-language', saved);
            window.eval(script);
            assert.equal(window.document.documentElement.lang, expected);
            assert.equal(window.document.documentElement.dataset.theme, query.includes('star-night') ? 'star-night' : 'dawn');
            assert.equal(window.location.hash, hash);
            if (!blocked) {
                assert.equal(window.localStorage.getItem('cloudig-docs-language'), saved);
                assert.equal(window.localStorage.getItem('cloudig-docs-theme'), null);
            }
        } finally { window.close(); }
    }
});
test('website history links reopen the exact occurrence, follow browser history and keep language state', async () => {
    const home = '#roadmap', section = 'history-chronicle-66', ref = 'history-ref-chronicle-81-1';
    const chapter = home + '/' + section, citation = home + '/' + ref;
    const base = 'https://example.test/Cloudig/';
    const saved = new Map(['window', 'document', 'history', 'location', 'localStorage', 'fetch'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
    let dom;
    const query = s => document.querySelector(s);
    const click = s => { assert(query(s), s); query(s).click(); };
    async function start(hash, lang) {
        dom?.window.close();
        dom = new JSDOM(await readFile(siteRoot + '/index.html', 'utf8'), { url: base + hash });
        for (const key of saved.keys()) if (key !== 'fetch') globalThis[key] = dom.window[key];
        document.documentElement.lang = lang;
        globalThis.fetch = async url => {
            const u = new URL(url, base);
            const file = u.protocol === 'file:' ? u : siteRoot + u.pathname.slice('/Cloudig'.length);
            return { ok: true, json: () => readJson(file) };
        };
        const entry = pathToFileURL(siteRoot + '/site.js');
        entry.searchParams.set('test', lang + hash);
        await import(entry.href);
        assert(query('.history-document'), hash);
    }
    async function travel(step) {
        const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
        step();
        await changed;
    }
    async function translate(lang) {
        const changed = new Promise(resolve => {
            const observer = new window.MutationObserver(() => {
                if (query('.history-prose')?.lang === lang) { observer.disconnect(); resolve(); }
            });
            observer.observe(document.body, { childList: true, subtree: true });
        });
        click('[data-site-language]');
        await changed;
        await Promise.resolve();
    }
    function checkNote() {
        assert.equal(location.hash, citation);
        assert.equal(query('#' + ref).getAttribute('aria-expanded'), 'true');
        assert.match(query('.history-note-preview').textContent, /FuckTheDark/u);
        assert.equal(query('#' + ref).closest('.history-section').id, section);
        assert(!query('#' + ref).closest('[hidden]'));
    }
    try {
        await start('?lang=zh-CN&theme=dawn' + home, 'zh-CN');
        assert(query('.history-home'));
        click('[data-site-theme]');
        assert.equal(localStorage.getItem('cloudig-docs-theme'), 'star-night');
        assert.equal(localStorage.getItem('cloudig-docs-language'), null);
        click('button[data-history-volume=chronicle]');
        assert.equal(location.hash, home + '/chronicle');
        click('[data-standard-menu=core]');
        click('[data-standard-menu=all]');
        const jog = '[data-standard-destination="' + section + '"]';
        assert.equal(query(jog).hash, chapter);
        click(jog);
        assert.equal(location.hash, chapter);
        assert.equal(query('#' + ref).hash, citation);
        assert.match(query('#' + ref).textContent, /74/);
        assert(!query('#' + ref).closest('[hidden]'));
        click('#' + ref);
        checkNote();
        await travel(() => history.back());
        assert.equal(location.hash, chapter);
        assert(!query('.history-note-preview'));
        await travel(() => history.forward());
        checkNote();
        await translate('en');
        assert.equal(localStorage.getItem('cloudig-docs-language'), 'en');
        assert.equal(location.search, '?lang=en&theme=star-night');
        checkNote();
        assert.match(query('.standard-return').textContent, /Documents/u);
        assert.equal(query('[data-history-toggle="history-chronicle-64"]').getAttribute('aria-expanded'), 'false');
        click('[data-close-history-note]');
        assert.equal(location.hash, chapter);
        assert(!query('.history-note-preview'));
        await travel(() => history.back());
        checkNote();
        await travel(() => history.forward());
        assert.equal(location.hash, chapter);
        assert(!query('.history-note-preview'));
        await translate('zh-CN');
        assert.equal(query('.history-document').dataset.historyVolume, 'chronicle');
        assert.equal(query('[data-history-toggle="history-chronicle-64"]').getAttribute('aria-expanded'), 'false');
        for (const lang of ['zh-CN','en']) {
            await start(citation, lang);
            checkNote();
        }
        await travel(() => { location.hash = home + '/history-ref-chronicle-1-1'; });
        assert(query('.history-home-preface .history-note-preview'));
        await travel(() => { location.hash = home + '/history-chronicle-999999'; });
        assert.equal(location.hash, home + '/chronicle');
        await travel(() => { location.hash = home + '/%not-valid'; });
        assert(query('.history-home'));
        assert.equal(location.hash, home);
    } finally {
        dom?.window.close();
        for (const [key, descriptor] of saved) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else delete globalThis[key];
        }
    }
});
test('website Reader constrains its inner grid and wraps the toolbar within the reading column', async () => {
    const css = await readFile('src/ui/document-site/site.css', 'utf8');
    const rule = selector => css.match(new RegExp(`\\.site-demo \\.${selector} \\{([^}]+)\\}`))[1];
    assert.match(rule('reader-conversation-main'), /grid-template-columns:minmax\(0,1fr\)/u);
    assert.match(rule('reader-conversation-main'), /grid-template-rows:max-content auto minmax\(0,1fr\)/u);
    assert.match(rule('reader-conversation-toolbar'), /height:auto/u);
    assert.match(rule('reader-conversation-toolbar'), /flex-wrap:wrap/u);
    assert.match(rule('reader-toolbar-options'), /flex-wrap:wrap/u);
    assert.match(rule('reader-message-column'), /max-width:calc\(100% - 32px\); transform:none/u);
});
test('public website accepts explicit deployment roots and rewrites only application paths', () => {
    assert.equal(siteBase(), '/Cloudig/');
    assert.equal(siteBase('/'), '/');
    for (const bad of ['https://x/', '/../', '/Cloudig', '/x?y/'])
        assert.throws(() => siteBase(bad));
    assert.equal(rebaseApplicationText(`const a='/pages/document';const b="/assets/x.svg";const c='https://x/pages/y';`, '/Cloudig/'), `const a='/Cloudig/pages/document';const b="/Cloudig/assets/x.svg";const c='https://x/pages/y';`);
});
test('built site contains only registered public files; all curated pairs keep their bytes', async () => {
    const manifest = await readJson(`${siteRoot}/site-manifest.json`), catalog = await readJson(`${siteRoot}/pages/document/content/examples.json`);
    assert.equal(manifest.examples,JSON.parse(await readFile('src/ui/shell/pages/document/content/examples.json','utf8')).examples.length);
    assert.equal(manifest.platforms, 13);
    assert(manifest.files.some(f=>f.path==='runtime/interactive-frame.js'));
    assert(manifest.files.some(f=>f.path==='runtime/map-worker.js'));
    assert(manifest.files.some(f=>f.path==='runtime/dependencies/react-work.js'));
    const paths = new Set();
    for (const f of manifest.files) {
        assert(!paths.has(f.path));
        paths.add(f.path);
        assert.doesNotMatch(f.path, /(?:^|\/)(?:Library|appdata|cache|tests|Organized|engine)(?:\/|$)|\.(?:exe|dll|pdb|ai)$/iu);
        const bytes = await readFile(`${siteRoot}/${f.path}`);
        assert.equal(bytes.length, f.bytes);
        assert.equal(hash(bytes), f.sha256);
    }
    for (const e of catalog.examples)
        for (const k of ['html', 'record'])
            assert.equal((await original(e[k])).length,e[k].bytes);
    assert.equal(hash(await readFile(siteRoot+'/example-data/index.json')),catalog.transport.sha256);
    assert(![...paths].some(p=>p.startsWith('examples/html/')||p.startsWith('examples/records/')));
    const dom = new JSDOM(await readFile(`${siteRoot}/index.html`, 'utf8'));
    assert.equal(dom.window.document.documentElement.dataset.theme, 'dawn');
    assert(dom.window.document.querySelector('#reader-conversation-template'));
    assert.equal(dom.window.document.querySelectorAll('link[href^="/"]').length, 0);
    dom.window.close();
});
// Scope these checks to public exhibits. A personal archive must retain its sources.
const withdrawnFiles = new Set([
    '28835c2d5310d9405e8cef4fdce3b74c1a26a278d567d8ac67d6a0e267d79c55',
    '3bcb055b111df2b1521caa27e83101653642c34dd301c4e0e51d43436df2987a',
    '4ef310cd28a52fa117a9012631e0832bd1994df092756aab66a9a6638823369c',
    '6fe627666ce281a55b60816148372fe78c82be0ab0eb5eb18f8fe00610feb439'
]);
function checkExhibitData(value, platform, id) {
    if (!value || typeof value !== 'object') return;
    if (platform === 'chatgpt' && ['saved_memory', 'past_chat'].includes(value.kind)) {
        assert(!value.snippet && !value.url && /^(?:记忆来源|历史会话) \d+（已隐去）$/u.test(value.title), id + ' contains private memory');
    }
    if (Array.isArray(value.data_base64)) {
        const bytes = Buffer.from(value.data_base64.join(''), 'base64');
        assert(!withdrawnFiles.has(hash(bytes)), id + ' contains a withdrawn attachment');
    }
    for (const child of Object.values(value)) if (child && typeof child === 'object') checkExhibitData(child, platform, id);
}
test('public examples keep private links, memory and withdrawn file copies out of both download formats', async () => {
    const { examples } = await readJson(`${siteRoot}/pages/document/content/examples.json`);
    for (const example of examples) {
        const { id, platform } = example;
        for (const file of [example.html, example.record]) {
            const data=(await original(file)).toString('utf8');
            const raw=file===example.html?restoreArchiveRefs(data):data;
            // Do not include file contents or matched personal data in test failures.
            assert(!/(?:chatgpt\.com\/c\/|claude\.ai\/(?:chat|cowork)\/|assets\.grok\.com\/users\/|files\.deepseeksvc\.com\/api\/file\?|\b[A-Z]:[\\/]+Users[\\/]+[^\s"\\]+)/iu.test(raw.replace(/C:[\\]+Users[\\]+(?:&lt;你&gt;|\\u003c你\\u003e)[\\]+AppData/gu,'[documented AppData placeholder]')), id + ' contains a private locator');
            // Copies inside tool output and HTML may not be declared in resources[].
            for (const [encoded] of raw.matchAll(/(?:JVBERi0|UEsDB)[A-Za-z0-9+/]+={0,2}/g)) {
                if (encoded.length > 4096) {
                    assert(!withdrawnFiles.has(hash(Buffer.from(encoded, 'base64'))), id + ' contains a withdrawn inline file');
                }
            }
            if (file === example.record) {
                const record = JSON.parse(raw);
                if (record.source.url) assert(new URL(record.source.url).href === new URL(record.source.url).origin + '/', id + ' has a private source path');
                checkExhibitData(record, platform, id);
            } else if (platform === 'chatgpt') {
                for (const start of raw.matchAll(/<script\b[^>]*>/gi)) {
                    const from = start.index + start[0].length, to = raw.indexOf('</script>', from);
                    assert(to >= 0, id + ' has an incomplete script');
                    const body = raw.slice(from, to).trimStart();
                    if ((body.startsWith('{') || body.startsWith('[')) && body.includes('"memory_sources"')) {
                        checkExhibitData(JSON.parse(body), platform, id);
                    }
                }
            }
        }
    }
});
test('browser platform catalogue labels its real actions without changing desktop defaults', async () => {
    const dom = new JSDOM('<section><main class="archiver-center"></main></section>');
    const old = { document: globalThis.document, fetch: globalThis.fetch };
    globalThis.document = dom.window.document;
    globalThis.fetch = async (value) => ({ ok: true, json: () => readJson(`src/ui/shell${value}`) });
    try {
        let selected, htmlSelected;
        const page = document.querySelector('section');
        const view = await mountBookmarkDocument({ page, language: 'zh-CN', topic: 'platforms', environment: 'browser', onDownloadRecord: e => { selected = e; }, onDownloadHtml: e => { htmlSelected = e; } });
        assert.equal(view.element.querySelector('[data-example-chrome]').textContent, '原始 HTML ↗');
        view.element.querySelector('[data-example-record]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        assert(selected);
        view.element.querySelector('[data-example-html-download]').click(); await new Promise(resolve => setTimeout(resolve, 0)); assert.equal(htmlSelected.id,selected.id);
        view.close();
        const desktop = await mountBookmarkDocument({ page, language: 'zh-CN', topic: 'platforms' });
        assert.match(desktop.element.querySelector('[data-example-online]').textContent, /浏览器/u);
        assert(desktop.element.querySelector('[data-example-record]'));
        assert.equal(desktop.element.querySelector('[data-example-reader]'), null);
        desktop.close();
    }
    finally {
        Object.assign(globalThis, old);
        dom.window.close();
    }
});

test('all shipped page-module imports resolve inside the website bundle', async () => {
    const manifest = await readJson(`${siteRoot}/site-manifest.json`), paths = new Set(manifest.files.map(f => f.path));
    const origin = new URL(`https://example.test${manifest.base}`);
    for (const f of manifest.files.filter(f => /\.js$/u.test(f.path) && !f.path.startsWith('runtime/') && f.path !== 'public-reading.js')) {
        const code = await readFile(`${siteRoot}/${f.path}`, 'utf8');
        for (const match of code.matchAll(/(?:from\s*|import\s*\()(['"])([^'"]+\.js)\1/gu)) {
            const resolved = new URL(match[2], new URL(f.path, origin));
            assert.equal(resolved.origin, origin.origin); assert(resolved.pathname.startsWith(manifest.base));
            assert(paths.has(resolved.pathname.slice(manifest.base.length)), `${f.path} imports a missing page module: ${match[2]}`);
        }
    }
});
test('all public examples use exactly the desktop projection in both languages, including branches and process filters', async () => {
    const catalog = await readJson(`${siteRoot}/pages/document/content/examples.json`);
    const builtins = { user: { name: '采云用户', avatar: 'Assets/Defaults/user.svg', localizedNames: { 'zh-CN': '采云用户', en: 'User' } }, assistant: { name: '智能伙伴', avatar: 'Assets/Defaults/assistant.svg', localizedNames: { 'zh-CN': '智能伙伴', en: 'AI' } }, platforms: Object.fromEntries(catalog.examples.map(e => [e.platform, { name: e.platform_name, avatar: `Assets/Platforms/${e.platform}.svg` }])) };
    for (const example of catalog.examples) {
        const folder=await mkdtemp('tests/private/site-example-'),path=folder+'/conversation.json';
        const bytes=await original(example.record),record=JSON.parse(bytes);
        await writeFile(path,bytes);
        const metadata=await inspectRecordConversation(path);
        await unlink(path);await rmdir(folder);
        for (const language of ['zh-CN', 'en']) {
            const source = { conversation: metadata.conversation, resourceBodies: metadata.resourceBodies, resolved: resolveRecordPresentation({ conversation: record, language, bindings: {}, identities: new Map(), availableAssets: new Set(), builtins }) };
            const desktop = prepareRecordConversationView(source), web = preparePublicReading(record, language, builtins);
            const base = { expanded: { reasoning: false, tools: false, references: false }, hidden: { reasoning: false, tools: false }, navigation: { user: true, assistant: true, process: false } };
            const initial = web.page(base);
            for (const session of [base, { ...base, expanded: { reasoning: true, tools: true, references: true }, navigation: { user: true, assistant: true, process: true } }, { ...base, hidden: { reasoning: true, tools: true } }, { ...base, ...(initial.branch.leaves.items[0] ? { selectedLeaf: initial.branch.leaves.items[0].id } : {}) }]) {
                assert.deepEqual(web.page(session), desktop.page({ session, page: { offset: 0, limit: 200 }, navigationPage: { offset: 0, limit: 500 }, branchPage: { offset: 0, limit: 200 } }), `${example.id} / ${language}`);
            }
        }
    }
});
