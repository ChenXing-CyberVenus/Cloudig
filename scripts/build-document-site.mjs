import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile, stat, lstat, unlink, open } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { desktopCatalog,readEdition } from './example-edition.mjs';
import { illustrations } from './site-illustrations.mjs';
import { documentFeed } from './build-document-feed.mjs';
import { buildGuides } from './document-guides.mjs';
import { buildWorkDependencies } from './build-v1-work-dependencies.mjs';
import { buildMapRuntime } from './build-v1-map-runtime.mjs';
import { buildV1SchemaPackage } from './build-v1-schema-package.mjs';
import { writeV1ThirdPartyInventory } from './v1-third-party-inventory.mjs';
export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const siteRoot = path.join(projectRoot, 'artifacts/v1-document-site-live');
const ui = path.join(projectRoot, 'src/ui');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function siteBase(value = '/Cloudig/') {
    if (!/^\/(?:[A-Za-z0-9_-]+\/)*$/u.test(value))
        throw Error('Expected a deployment path such as /Cloudig/');
    return value;
}
export function rebaseApplicationText(text, base) {
    return text.replace(/(["'`(])\/(pages|assets|runtime|shared|docs)(?=\/)/gu, (_, lead, folder) => `${lead}${base}${folder}`);
}
async function files(root) { return (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en')).flatMap(e => e.isDirectory() ? [] : [e.name]).concat(...await Promise.all((await readdir(root, { withFileTypes: true })).filter(e => e.isDirectory()).map(async (e) => (await files(path.join(root, e.name))).map(f => `${e.name}/${f}`)))); }
// Preview and tests may start concurrently on a machine without the generated site.
// Never "fix" an existing incomplete or edited site by silently rebuilding it.
export async function ensureDocumentSite() {
    const lock = siteRoot + '.building';
    const present = file => lstat(file).then(() => true, e => { if (e.code !== 'ENOENT') throw e; return false; });
    await mkdir(path.dirname(siteRoot), { recursive: true });
    const deadline = Date.now() + 180000;
    for (;;) {
        const handle = await open(lock, 'wx').catch(e => { if (e.code !== 'EEXIST') throw e; });
        if (!handle) {
            if (Date.now() > deadline) throw Error('Check unfinished site build: ' + lock);
            await wait(200);
            continue;
        }
        try {
            if (!await present(siteRoot)) await buildDocumentSite();
            if (!await present(path.join(siteRoot, 'site-manifest.json')))
                throw Error('Incomplete local site. Check the output and run npm run build:document-site.');
            return siteRoot;
        } finally {
            await handle.close();
            await unlink(lock);
        }
    }
}
export async function buildDocumentSite({ base = '/Cloudig/' } = {}) {
    base = siteBase(base);
    const owned = new Map(), inputs = [];
    const prior=await readFile(path.join(siteRoot,'site-manifest.json'),'utf8').then(JSON.parse,e=>{if(e.code!=='ENOENT')throw e;return null});
    const put = async (rel, data) => { const target = path.join(siteRoot, rel); assert(target.startsWith(siteRoot + path.sep)); await mkdir(path.dirname(target), { recursive: true }); const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data); const existing = await readFile(target).catch(() => null); if (!existing?.equals(bytes))
        await writeFile(target, bytes); owned.set(rel, { path: rel, bytes: bytes.length, sha256: digest(bytes) }); };
    const picture=await illustrations(projectRoot);
    const copy = async (from, to, rebase = false) => { const bytes = await readFile(from); inputs.push({ path: path.relative(projectRoot, from).replaceAll('\\', '/'), sha256: digest(bytes) }); const out=picture(to,bytes); await put(out.path, rebase ? rebaseApplicationText(out.bytes.toString('utf8'), base) : out.bytes); };
    const tree = async (from, to, rebase = false) => { for (const relative of await files(from))
        await copy(path.join(from, relative), `${to}/${relative}`, rebase && /\.(?:js|css|html|json)$/u.test(relative)); };
    await mkdir(siteRoot, { recursive: true });
    await tree(path.join(projectRoot, 'src/ui/shell/pages/document'), 'pages/document', true);
    await copy(path.join(projectRoot,'node_modules/dompurify/dist/purify.es.mjs'),'pages/document/purify.js');
    await copy(path.join(projectRoot, 'src/ui/shell/shell.css'), 'shell.css', true);
    await copy(path.join(projectRoot, 'src/ui/shell/platform-labels.js'), 'platform-labels.js', true);
    await copy(path.join(ui,'shell/search-highlight.js'),'search-highlight.js',true);
    await copy(path.join(projectRoot, 'src/ui/shell/platforms.js'), 'platforms.js', true);
    for (const file of ['reader.css', 'conversation.css', 'reader-conversation.js', 'title-layout.js','navigation-position.js'])
        await copy(path.join(projectRoot, 'src/ui/shell/pages/reader', file), `pages/reader/${file}`, true);
    await tree(path.join(ui,'assets'),'assets');
    async function clientEntry(source, target, format) {
        const compiled = await build({ entryPoints:[path.join(projectRoot,source)], outfile:path.join(siteRoot,target), bundle:true, format, minify:true,
            platform:'browser', target:['chrome120'], metafile:true, write:false, legalComments:'linked' });
        for (const file of compiled.outputFiles) await put(path.relative(siteRoot,file.path).replaceAll('\\','/'), file.contents);
        for (const input of Object.keys(compiled.metafile.inputs).filter(k=>k.startsWith('src/')))
            inputs.push({path:input,sha256:digest(await readFile(path.join(projectRoot,input)))});
        return compiled.metafile;
    }
    const mermaid=await clientEntry('src/ui/shared/conversation-renderer/mermaid-frame.mts','runtime/mermaid-frame.js','iife');
    await copy(path.join(ui,'shared/conversation-renderer/mermaid-frame.html'),'runtime/mermaid-frame.html',true);
    // Render examples with the current production Reader, not the executable
    // assets of a signed historical release. Curated record bytes stay frozen.
    const reader = await build({ entryPoints: [path.join(projectRoot, 'src/ui/shared/conversation-renderer/browser-entry.mts')],
        bundle: true, outdir: path.join(siteRoot, 'runtime'), entryNames: 'conversation-renderer', assetNames: 'assets/[name]-[hash]',
        format: 'iife', globalName: 'CloudigConversationRenderer', legalComments: 'linked', loader: { '.ttf': 'file', '.woff': 'file', '.woff2': 'file' },
        metafile: true, minify: true, write: false, platform: 'browser', target: ['chrome120', 'firefox128', 'safari17'] });
    for (const file of reader.outputFiles) await put(path.relative(siteRoot, file.path).replaceAll('\\', '/'), /\.(?:js|css)$/u.test(file.path) ? rebaseApplicationText(file.text, base) : file.contents);
    for (const input of Object.keys(reader.metafile.inputs).filter(f => f.startsWith('src/'))) inputs.push({ path: input, sha256: digest(await readFile(path.join(projectRoot, input))) });
    const work = await build({ entryPoints: [path.join(projectRoot, 'src/ui/shared/conversation-renderer/interactive-frame.mts')], bundle: true, format: 'iife', platform: 'browser', target: ['chrome120'], write: false, minify: true, metafile: true });
    await put('runtime/interactive-frame.js', work.outputFiles[0].contents);
    await copy(path.join(projectRoot, 'src/ui/shared/conversation-renderer/interactive-frame.html'), 'runtime/interactive-frame.html');
    const dependencies = await buildWorkDependencies(projectRoot, path.join(siteRoot, 'runtime/dependencies'));
    for (const file of await files(path.join(siteRoot, 'runtime/dependencies'))) await put(`runtime/dependencies/${file}`, await readFile(path.join(siteRoot, 'runtime/dependencies', file)));
    for (const input of [...Object.keys(work.metafile.inputs), ...Object.keys(dependencies.metafile.inputs)].filter(f => f.startsWith('src/'))) inputs.push({ path: input, sha256: digest(await readFile(path.join(projectRoot, input))) });
    const maps = await buildMapRuntime(projectRoot, path.join(siteRoot, 'runtime'));
    for (const file of maps.files) await put(`runtime/${file.file}`, await readFile(path.join(siteRoot, 'runtime', file.file)));
    await put('runtime/map-frame.html', (await readFile(path.join(projectRoot, 'src/ui/shared/conversation-renderer/map-frame.html'), 'utf8')).replace('content="https://cloudig.local"', 'content="same-origin"'));
    for (const input of Object.values(maps.metafiles).flatMap(meta => Object.keys(meta.inputs)).filter(f => f.startsWith('src/'))) inputs.push({ path: input, sha256: digest(await readFile(path.join(projectRoot, input))) });
    await tree(path.join(ui,'shell/locales'),'locales');
    await copy(path.join(ui,'shared/time/endpoint-editor.js'),'shared/time/endpoint-editor.js',true);
    await clientEntry('src/core/time/format-endpoint.mts','shared/time/core-format.js','esm');
    await clientEntry('src/core/records/time-labels.mts','shared/time/record-format.js','esm');
    await buildV1SchemaPackage(projectRoot, path.join(siteRoot, 'docs/schemas'));
    for (const file of await files(path.join(siteRoot, 'docs/schemas'))) await put(`docs/schemas/${file}`, await readFile(path.join(siteRoot, 'docs/schemas', file)));
    await copy(path.join(projectRoot, 'LICENSE'), 'LICENSE');
    await copy(path.join(projectRoot, 'NOTICE.md'), 'NOTICE.md');
    const thirdParty=await writeV1ThirdPartyInventory({ repository: projectRoot, outputRoot: path.join(siteRoot, 'docs'), metafiles: { mermaid, reader: reader.metafile, work: work.metafile, react: dependencies.metafile, ...maps.metafiles } });
    await put('pages/document/content/license-third-party.json', JSON.stringify(thirdParty.publication)+'\n');
    for (const file of ['THIRD-PARTY-LICENSES.txt', 'third-party-inventory.json']) await put(`docs/${file}`, await readFile(path.join(siteRoot, 'docs', file)));
    const catalog=await desktopCatalog(), edition=await readEdition(undefined,catalog);
    await put('example-data/frames.bin',edition.envelope);
    for(const [name,bytes] of Object.entries(edition.files)) await put('example-data/'+name,bytes);
    const decoder = path.join(projectRoot,'node_modules/brotli-dec-wasm');
    await copy(path.join(decoder,'pkg/brotli_dec_wasm.js'),'decoder/brotli_dec_wasm.js');
    await copy(path.join(decoder,'pkg/brotli_dec_wasm_bg.wasm'),'decoder/brotli_dec_wasm_bg.wasm');
    await copy(path.join(decoder,'LICENSE-MIT.txt'),'decoder/LICENSE-MIT.txt');
    await copy(path.join(projectRoot,'scripts/unpack-platform-examples.mjs'),'unpack-platform-examples.js');
    for(const f of ['edition.js','preview.html','preview.js']) await copy(path.join(ui,'document-site',f),f);
    const source=await documentFeed(path.join(ui,'shell/pages/document')),published=await documentFeed(path.join(siteRoot,'pages/document'));
    for(const [name,topic] of Object.entries(published.topics))topic.source=source.topics[name].id;
    await put('document-feed.json',JSON.stringify(published)+'\n');
    const shell = await readFile(path.join(projectRoot, 'src/ui/shell/index.html'), 'utf8');
    const template = shell.match(/<template id="reader-conversation-template">[\s\S]*?<\/template>/u)?.[0];
    assert(template);
    for (const file of ['site.js', 'site.css', 'preferences.js', 'installer.js'])
        await copy(path.join(projectRoot, 'src/ui/document-site', file), file);
    await copy(path.join(ui, 'document-site/guide.css'), 'guides/guide.css');
    await copy(path.join(projectRoot, 'CITATION.cff'), 'CITATION.cff');
    // Public proof scoped to this project path, independent of signing keys.
    const proof = 'src/ui/document-site/indexnow-key.txt';
    const key = await readFile(path.join(projectRoot, proof), 'utf8');
    assert.match(key, /^[a-f0-9]{32}$/u);
    inputs.push({ path: proof, sha256: digest(key) });
    await put(key + '.txt', key);
    const index = await readFile(path.join(ui, 'document-site/index.html'), 'utf8');
    // Only approved, pre-rendered artwork goes to Pages. Building the site never
    // captures a local desktop or runs code embedded in a conversation.
    const cardImage = async name => {
        const rel = 'share/' + name + '.jpg';
        await copy(path.join(projectRoot, 'release/media/site-cards', name + '.jpg'), rel);
        return rel + '?v=' + owned.get(rel).sha256.slice(0,16);
    };
    const home = await buildGuides({ index, base, siteRoot, catalog, put, cardImage });
    await put('index.html', home.replace('<!-- READER_TEMPLATE -->', rebaseApplicationText(template, base)));
    const bundled = await build({ entryPoints: [path.join(projectRoot, 'src/ui/document-site/public-reading.mts')], bundle: true, format: 'esm', platform: 'browser', target: ['chrome120', 'firefox128', 'safari17'], write: false, metafile: true, minify: true, legalComments: 'inline' });
    assert(Object.keys(bundled.metafile.inputs).every(name => !name.startsWith('node:')));
    await put('public-reading.js', bundled.outputFiles[0].contents);
    for (const input of Object.keys(bundled.metafile.inputs).filter(f => f.startsWith('src/')))
        inputs.push({ path: input, sha256: digest(await readFile(path.join(projectRoot, input))) });
    await put('.nojekyll', '');
    const receipt = { schema: 'cloudig/document-site/1', base, examples: catalog.examples.length, platforms: new Set(catalog.examples.map(e => e.platform)).size, inputs, files: [...owned.values()].sort((a, b) => a.path.localeCompare(b.path, 'en')) };
    // Only retire our own immutable example blocks after checking the
    // previous receipt, file name, size and content. Never delete by prefix.
    if(prior?.schema==='cloudig/document-site/1'){
        const blockRoot=path.join(siteRoot,'example-data');
        assert((await lstat(blockRoot)).isDirectory() && (await lstat(siteRoot)).isDirectory());
        const obsolete=[];
        for(const file of prior.files){
            if(owned.has(file.path)||!/^example-data\/[a-f0-9]{64}\.bin$/u.test(file.path))continue;
            const target=path.join(siteRoot,file.path);
            assert.equal(path.dirname(target),blockRoot);
            assert.equal(file.path,'example-data/'+file.sha256+'.bin');
            assert((await lstat(target)).isFile());
            const bytes=await readFile(target);
            assert.equal(file.bytes,bytes.length);assert.equal(digest(bytes),file.sha256);
            obsolete.push(target);
        }
        for(const target of obsolete)await unlink(target);
    }
    await put('site-manifest.json', JSON.stringify(receipt, null, 2) + '\n');
    const disk = await files(siteRoot);
    assert.deepEqual(disk.sort(), [...owned.keys()].sort(), 'Unexpected files in this website output; do not publish it');
    const result = { root: siteRoot, base, files: owned.size, bytes: [...owned.values()].reduce((n, f) => n + f.bytes, 0), examples: receipt.examples, platforms: receipt.platforms };
    console.log(JSON.stringify(result));
    return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    await buildDocumentSite({ base: process.argv.find(a => a.startsWith('--base='))?.slice(7) });
