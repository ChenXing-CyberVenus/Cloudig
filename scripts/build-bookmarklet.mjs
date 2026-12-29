import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, relative, isAbsolute, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { packBookmarkletCss, fixedBytes15 } from "./bookmarklet-static-css.mjs";
import { packTemmlSymbols } from "./bookmarklet-temml-symbols.mjs";
import { addPreviewLayout } from "./bookmarklet-preview-layout.mjs";
import { expandSiteSections } from "./bookmarklet-shared.mjs";
import { packAcornTables } from "./bookmarklet-acorn-tables.mjs";
import { shareBookmarkletKeys, shareUiSnapshotKeys, shareClaudeCollectorKeys } from "./bookmarklet-member-keys.mjs";
import { shareStorageMemberKeys as shareKeys } from "./bookmarklet-storage-fixed.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const useTemmlMhchem = args.includes("--temml-mhchem");
const useTemml = args.includes("--temml") || useTemmlMhchem;
const useKatexRuntime = args.includes("--katex-runtime");
const proofOnly = args.includes("--research-output");
const positional = args.filter((arg) => !["--temml", "--temml-mhchem", "--katex-runtime","--research-output"].includes(arg));

if (args.includes("--temml") && useTemmlMhchem) {
  console.error("--temml 与 --temml-mhchem 只能选择一个");
  process.exit(2);
}

if (positional.length !== 2) {
  console.error("用法：node scripts/build-bookmarklet.mjs <维护源码.js> <单行版.min.js> [--temml|--temml-mhchem] [--katex-runtime]");
  process.exit(2);
}

const inputPath = resolve(projectRoot, positional[0]);
const outputPath = resolve(projectRoot, positional[1]);
const marker = "/*__OSIS_INLINE_TEMML__*/";
const temmlRuntimeMarker = "/*__OSIS_INLINE_TEMML_RUNTIME__*/";
const katexMarker = "/*__OSIS_INLINE_KATEX_RUNTIME__*/";
const katexCssGzipMarker = "/*__OSIS_INLINE_KATEX_CSS_GZIP_BASE64__*/";
const bookmarkUrlCharacterBudget = 480 * 1024;
if (proofOnly) {
  const rel = relative(resolve(projectRoot,"tests/private"),outputPath);
  if (!rel || isAbsolute(rel) || rel.split(sep)[0] === "..") throw Error("Research outputs belong in ignored tests/private only");
}
const entry=expandSiteSections(readFileSync(inputPath,"utf8"));
const storageOptIn=entry.includes("/*__OSIS_ARCHIVE_BYTES_V1__*/");
const compactKeys=entry.includes("/*__OSIS_COMPACT_DATA_V2__*/")&&entry.includes('/*__OSIS_COMPACT_MEMBER_KEYS__*/');
// In the dense GPT collector, share the property dictionary across *all*
// first-party modules. Standalone functions keep private dictionaries.
const joinedKeys=compactKeys&&entry.includes("/*__OSIS_INLINE_CHATGPT_INTELLIGENT_UI__*/");
const shareStorageMemberKeys=joinedKeys?s=>s:shareKeys;
let source = joinedKeys?entry:shareBookmarkletKeys(entry);
if (source.includes("/*__OSIS_MUSE__*/")) {
  source = source.replace("/*__OSIS_MUSE__*/", () => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-muse.js"), "utf8"));
}
if(source.includes("/*__OSIS_CLAUDE_WORK_SURFACES__*/")) source=shareClaudeCollectorKeys(source.replace("/*__OSIS_CLAUDE_WORK_SURFACES__*/",()=>["work-surfaces","chat-files","storage"].map(id=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-claude-"+id+".js"),"utf8")).concat(readFileSync(resolve(projectRoot,"scripts/restore-claude-payload.mjs"),"utf8").replace("export function","function")).join("\n")));
if(source.includes("/*__OSIS_ZAI_COLD_MATH__*/")) source=source.replace("/*__OSIS_ZAI_COLD_MATH__*/",()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-zai-cold-math.js"),"utf8"));
if(storageOptIn && entry.includes("/*__OSIS_INLINE_GEMINI_RICH_CONTENT__*/") && !entry.includes("/*__OSIS_PACK_TEMML_KEYS__*/")){
  source=source.replace("/*__OSIS_PACK_TEMML_SYMBOLS__*/","/*__OSIS_PACK_TEMML_SYMBOLS__*//*__OSIS_PACK_TEMML_KEYS__*/");
  source=shareBookmarkletKeys(source.replace("/*__OSIS_ARCHIVE_BYTES_V1__*/","/*__OSIS_SHARE_ENTRY_KEYS__*//*__OSIS_SHARE_OPTIONAL_ENTRY_KEYS__*//*__OSIS_ARCHIVE_BYTES_V1__*/"));
}
if(source.includes("/*__OSIS_ARCHIVE_REFS__*/")){
  const scanner=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-archive-byte-storage.js"),"utf8").split("// Standalone offline bootstrap:")[0].replace("const refs=false;","const refs=true;");
  let writer=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-archive-refs.js"),"utf8");
  if(source.includes("/*__OSIS_PACK_STATIC_CSS__*/")){
    const {minify}=await import("terser");
    const runtime=writer.slice(writer.indexOf("function osisSpanCheck("))+"\nosisShareReader(osisSpanCheck);";
    const {code}=await minify(runtime,{toplevel:true,format:{comments:false,inline_script:true}});
    if(!code||/<\/script/i.test(code))throw Error('Invalid resource reader');
    writer=writer.slice(0,writer.indexOf("// Standalone synchronous reader.")).replace(/const osisByteCode=.*;/,()=>"const osisByteCode="+JSON.stringify(code)+";");
  }
  source=source.replace("/*__OSIS_ARCHIVE_BYTES_V1__*/","").replace("/*__OSIS_ARCHIVE_REFS__*/",()=>scanner+writer);
}
if(source.includes("/*__OSIS_ARCHIVE_BYTES_V1__*/")){
  const vendor=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-archive-byte-storage.js"),"utf8");
  source=source.replace("/*__OSIS_ARCHIVE_BYTES_V1__*/",()=>vendor);
}
if(source.includes("/*__OSIS_ARCHIVE_UI_V1__*/")){
  const mode=source.includes('"mistral-work-data", "mistral"')?'mistral':source.includes('"yuanbao-export-data", "yuanbao"')?'yuanbao':'gpt';
  const vendor=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-archive-ui-storage.js"),"utf8")
    .replace('body, data, mode="gpt") {','body, data) { const mode='+JSON.stringify(mode)+';')
    .replace('html, id, mode) {','html, id) { const mode='+JSON.stringify(mode)+';');
  const css=mode==="gpt"?readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-css-storage.js"),"utf8"):"";
  // Other platforms keep the exact pre-CSS build, including its binding layout.
  const scoped=css?vendor:vendor.replace(/\/\*__OSIS_STYLE_START__\*\/[\s\S]*?\/\*__OSIS_STYLE_END__\*\//,"")
    .replace(/JSON\.parse\(text\);\s*let head=/,"JSON.parse(text),head=")
    .replace("head+open+flat+tail","head+open+flat+html.slice(end)");
  if(!css && (scoped.includes("osisShareStyles") || !scoped.includes("head+open+flat+html.slice(end)")))
    throw Error("Unexpected archive projection build template");
  source=source.replace("/*__OSIS_ARCHIVE_UI_V1__*/",()=>css+"\n"+scoped);
}
const paint="/*__OSIS_READING_PAINT_V1__*/";
if(source.includes(paint))source=source.replace(paint,()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-archive-paint.js"),"utf8"));
const packedTemmlMarker = "/*__OSIS_PACK_TEMML_SYMBOLS__*/";
const compact = entry.includes("/*__OSIS_COMPACT_DATA_V2__*/");
const packTemmlData = compact || source.includes(packedTemmlMarker);
if (packTemmlData && !useTemml) throw new Error("Symbol table packing requires a pinned Temml runtime");
source = source.replace(packedTemmlMarker, "");
let geminiDependencyNotices = "";
const geminiRichMarker = "/*__OSIS_INLINE_GEMINI_RICH_CONTENT__*/";
if (source.includes(geminiRichMarker)) {
  geminiDependencyNotices = ["marked/LICENSE.md", "parse5/LICENSE", "entities/LICENSE"]
    .map(path => `${path}: ${readFileSync(resolve(projectRoot, "node_modules", path), "utf8")}`)
    .join("\n").replace(/\*\//g, "* /").replace(/\s+/g, " ");
  const { buildSync } = await import("esbuild");
  const markdown = buildSync({
    entryPoints: [resolve(projectRoot, "bookmarklets/vendor/gemini-markdown-entry.js")],
    bundle: true, write: false, platform: "browser", format: "iife",
    globalName: "osisGeminiMarkdown", minify: true, legalComments: "inline"
  }).outputFiles[0].text;
  source = source.replace(geminiRichMarker, () => `${readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-gemini-agent.js"),"utf8")}\n${compact ? compactEntities(markdown) : markdown}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-math-delimiters.js"), "utf8")}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-gemini-preview.js"), "utf8")}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-gemini-rich-content.js"), "utf8")}`);
}
const intelligentUiMarker = "/*__OSIS_INLINE_CHATGPT_INTELLIGENT_UI__*/";
const childThreadsMarker = "/*__OSIS_INLINE_CHATGPT_SUBAGENTS__*/";
const sitesMarker="/*__OSIS_INLINE_CHATGPT_SITES__*/";
const shareMarker="/*__OSIS_INLINE_CHATGPT_SHARED__*/";
const timelineVendor=name=>readFileSync(resolve(projectRoot,'bookmarklets/vendor/osis-'+name+'.js'),'utf8');
if(source.includes(shareMarker))source=source.replace(shareMarker,()=>shareStorageMemberKeys(timelineVendor('assistant-timeline')+'\n'+timelineVendor('chatgpt-dots'),"Dot",true,compactKeys)+'\n'+shareMarker);
if(source.includes(shareMarker))source=source.replace(shareMarker,()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-shared.js"),"utf8"));
if(source.includes(sitesMarker))source=source.replace(sitesMarker,()=>shareStorageMemberKeys(timelineVendor('chatgpt-sites'),'Sites',true,compactKeys));
const spaceFilesMarker = "/*__OSIS_INLINE_CHATGPT_SPACE_FILES__*/";
if(source.includes(spaceFilesMarker))source=source.replace(spaceFilesMarker,()=>shareStorageMemberKeys(timelineVendor('chatgpt-space-files'),'Space',true,compactKeys));
const pageCardsMarker="/*__OSIS_INLINE_CHATGPT_PAGE_CARDS__*/",pageIndexMarker="/*__OSIS_INLINE_CHATGPT_PAGE_INDEX__*/";
if(source.includes(pageCardsMarker)){
  const {pageCardsSource}=await import("./chatgpt-page-card-vendor.mjs");
  source=source.replace(pageCardsMarker,()=>{const cards=pageCardsSource(source.includes("osisGptPageCards.fileAction("));return compactKeys?shareStorageMemberKeys(cards,"Cards",true,true):cards});
}
if(source.includes(pageIndexMarker)){
  const vendor=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-space-files.js"),"utf8");
  // Light needs explicit visualize sources and the same executor address
  // and ownership checks as Full when a delivered picture appears inline.
  source=source.replace(pageIndexMarker,()=>vendor.replace("return {scope,lookup,index,read,remember,described,address,sandbox};","return {index,read,address};"));
}
if(source.includes("/*__OSIS_INLINE_CHATGPT_WORK_FILES__*/")){
  const vendor=readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-work-files.js"),"utf8");
  // Keep the exact functions this source imports; never rename a method, or
  // optimize a dynamic use whose required exports cannot be enumerated.
  const uses=[...source.matchAll(/\bosisGptWorkFiles\b(?!\s*!==)(?:\.([\w$]+))?/g)];
  const names=[...new Set(uses.map(m=>m[1]))];
  const body=names.length&&names.every(k=>["records","original","scan","replaceMarkdownLinks"].includes(k))
    ?vendor.replace("/*__OSIS_WORK_FILE_EXPORTS__*/{records,original,scan,replaceMarkdownLinks}","{"+names.join(",")+"}"):vendor;
  source=source.replace("/*__OSIS_INLINE_CHATGPT_WORK_FILES__*/",()=>compactKeys?shareStorageMemberKeys(body,"Files",true,true):body);
}
if (source.includes(childThreadsMarker)) source = source.replace(childThreadsMarker, () => {
  const js=readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-chatgpt-subagents.js"), "utf8");
  return storageOptIn?shareStorageMemberKeys(js,"Agents",compactKeys,compactKeys):js;
});
const useIntelligentUi = source.includes(intelligentUiMarker);
const combined=source.includes('/*__OSIS_JOIN_IMMUTABLE_TABLES__*/')?[null,null]:null;
if (source.includes("/*__OSIS_INLINE_CHATGPT_WORK_ACTIVITY__*/")) source=source.replace("/*__OSIS_INLINE_CHATGPT_WORK_ACTIVITY__*/",()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-work-activity.js"),"utf8"));
if (useIntelligentUi) {
  const keyMarker="/*__OSIS_PACK_ACORN_KEYS__*/";
  const acorn = packAcornTables(readFileSync(resolve(projectRoot, "bookmarklets/vendor/acorn-parser-8.11.3.min.js"), "utf8"), {sharePropertyKeys:source.includes(keyMarker),combined:!!combined});
  const parser=acorn.source;if(combined)combined[0]=acorn.values;
  source=source.replace(keyMarker,"");
  const transform=(s,name)=>storageOptIn?shareStorageMemberKeys(s,name,entry.includes('/*__OSIS_SHARE_INIT_KEYS__*/'),compactKeys):s;
  const basic = transform(readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-chatgpt-basic-ui.js"), "utf8"),"Basic");
  const layout = transform(readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-chatgpt-layout-contract.js"), "utf8"),"Layout");
  const {buildSync}=await import("esbuild");
  const learning=buildSync({entryPoints:[resolve(projectRoot,"bookmarklets/vendor/osis-chatgpt-learning-offline.js")],bundle:true,write:false,platform:"browser",format:"iife",minify:true,target:"es2020"}).outputFiles[0].text.trim();
  const uiSource=readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-chatgpt-intelligent-ui.js"), "utf8")
    .replace(/    \/\*__OSIS_GPT_WAIT_ICON_PATHS__\*\/\r?\n/, entry.includes('function settleGptIconPaths(')
      ? '    await settleGptIconPaths(source);\n' : '');
  const playback=uiSource.slice(uiSource.indexOf('  function offlineRuntime('),uiSource.indexOf('  function finish(html,parts)'));
  if(!playback.includes('function offlineRuntime')||!playback.trimEnd().endsWith('}'))throw Error('Offline player boundary');
  const collector=uiSource.replace(playback,'').replace('offlineRuntime.toString()','osisGptPlayerText');
  const ui=transform(joinedKeys?collector:shareUiSnapshotKeys(collector),"UI").replace("'/*__OSIS_OFFLINE_LEARNING_SOURCE__*/'",'osisGptLearningText');
  // This is text for the offline HTML, never evaluated in the signed-in page.
  const widgets=buildSync({stdin:{contents:'const output='+timelineVendor('chatgpt-widgets')},write:false,minify:true,target:'es2020'}).outputFiles[0].text.trim().replace(/^const output=/,'').replace(/;$/,'');
  if(!widgets.includes('cg-widget')||!widgets.startsWith('(')&&!/^\w+=>/.test(widgets))throw Error('Unexpected offline widget wrapper');
  const player=buildSync({stdin:{contents:'const output='+playback},write:false,minify:true,target:'es2020'}).outputFiles[0].text.trim().replace(/^const output=/,'').replace(/;$/,'');
  // The fixed-text packer already round-trips these literals. Don't gzip
  // and encode an inner payload that the same build would then pack again.
  const offline = [widgets,player,learning].map(s=>JSON.stringify(s));
  source=source.replace(intelligentUiMarker,()=>`const [osisGptWidgetText,osisGptPlayerText,osisGptLearningText]=[${offline.join(',')}];\n${intelligentUiMarker}`);
  source = source.replace(intelligentUiMarker, () => `${parser}\n${basic}\n${layout}\n${ui}`);
}
if(source.includes("/*__OSIS_MAP_VIEWPORT__*/"))
  source=source.replace("/*__OSIS_MAP_VIEWPORT__*/",()=>timelineVendor("map-viewport"));
const delimiterMarker = "/*__OSIS_INLINE_MATH_DELIMITERS__*/";
const yuanbaoPriceMarker = "/*__OSIS_INLINE_YUANBAO_REASONING_PRICES__*/";
const yuanbaoHistoryMarker = "/*__OSIS_INLINE_YUANBAO_HISTORY_WINDOW__*/";
const doubaoWindowMarker="/*__OSIS_INLINE_DOUBAO_NATIVE_WINDOWS__*/";
if(source.includes(doubaoWindowMarker))source=source.replace(doubaoWindowMarker,()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-doubao-native-windows.js"),"utf8"));
if(source.includes(yuanbaoHistoryMarker))source=source.replace(yuanbaoHistoryMarker,()=>readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-yuanbao-history-window.js"),"utf8"));
if (source.includes(yuanbaoPriceMarker)) source = source.replace(yuanbaoPriceMarker, () => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-yuanbao-reasoning-prices.js"), "utf8"));
const qwenTaskMarker = "/*__OSIS_INLINE_QWEN_TASK_LISTS__*/";
const useQwenTaskLists = source.includes(qwenTaskMarker);
if (useQwenTaskLists) {
  geminiDependencyNotices = `marked/LICENSE.md: ${readFileSync(resolve(projectRoot, "node_modules/marked/LICENSE.md"), "utf8")}`.replace(/\*\//g, "* /").replace(/\s+/g, " ");
  const { buildSync } = await import("esbuild");
  const lexer = buildSync({
    entryPoints: [resolve(projectRoot, "bookmarklets/vendor/qwen-task-list-entry.js")],
    bundle: true, write: false, platform: "browser", format: "iife",
    globalName: "osisQwenMarkdown", minify: true, legalComments: "inline"
  }).outputFiles[0].text;
  source = source.replace(qwenTaskMarker, () => `${lexer}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-qwen-task-lists.js"), "utf8")}`);
}
const grokMarkdownMarker = "/*__OSIS_INLINE_GROK_MARKDOWN__*/";
const glmGeneralMarker = "/*__OSIS_INLINE_CHATGLM_GENERAL__*/";
if (source.includes(glmGeneralMarker)) source = source.replace(glmGeneralMarker, () =>
  ["general", "activity", "rooms", "video"].map(name => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-chatglm-" + name + ".js"), "utf8")).join("\n"));
const grokBotMarker = "/*__OSIS_INLINE_GROK_BOT__*/";
if (source.includes(grokBotMarker)) {
  const parser=packAcornTables(readFileSync(resolve(projectRoot, "bookmarklets/vendor/acorn-parser-8.11.3.min.js"), "utf8")).source;
  source = source.replace(grokBotMarker, () => [parser,timelineVendor('assistant-timeline'),timelineVendor('grok-bot-page'),timelineVendor('grok-bot')].join('\n'));
}
const useGrokMarkdown = source.includes(grokMarkdownMarker);
if (useGrokMarkdown || entry.includes("/*__OSIS_MUSE__*/")) {
  geminiDependencyNotices = `marked/LICENSE.md: ${readFileSync(resolve(projectRoot, "node_modules/marked/LICENSE.md"), "utf8")}`.replace(/\*\//g, "* /").replace(/\s+/g, " ");
  const { buildSync } = await import("esbuild");
  const markdown = buildSync({
    entryPoints: [resolve(projectRoot, "bookmarklets/vendor/grok-markdown-entry.js")],
    bundle: true, write: false, platform: "browser", format: "iife",
    globalName: useGrokMarkdown ? "osisGrokMarkdown" : "osisMuseMarkdown", minify: true, legalComments: "inline"
  }).outputFiles[0].text;
  const engine = markdown + "\n" + readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-math-delimiters.js"), "utf8");
  source = useGrokMarkdown
    ? source.replace(grokMarkdownMarker, () => engine + "\n" + readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-grok-markdown.js"), "utf8"))
    : source.replace("/*__OSIS_MUSE_MARKDOWN__*/", () => engine);
}
const doubaoRichMarker = "/*__OSIS_INLINE_DOUBAO_RICH_CONTENT__*/";
if (source.includes(doubaoRichMarker)) {
  geminiDependencyNotices = `marked/LICENSE.md: ${readFileSync(resolve(projectRoot, "node_modules/marked/LICENSE.md"), "utf8")}`.replace(/\*\//g, "* /").replace(/\s+/g, " ");
  const { buildSync } = await import("esbuild");
  const markdown = buildSync({
    entryPoints: [resolve(projectRoot, "bookmarklets/vendor/doubao-markdown-entry.js")],
    bundle: true, write: false, platform: "browser", format: "iife",
    globalName: "osisDoubaoMarkdown", minify: true, legalComments: "inline"
  }).outputFiles[0].text;
  source = source.replace(doubaoRichMarker, () => `${markdown}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-math-delimiters.js"), "utf8")}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-doubao-rich-content.js"), "utf8")}`);
}
const deepseekContentMarker = "/*__OSIS_INLINE_DEEPSEEK_CONTENT__*/";
const kimiRichMarker = "/*__OSIS_INLINE_KIMI_RICH_CONTENT__*/";
if (source.includes(kimiRichMarker)) {
  const { buildSync } = await import("esbuild");
  const zip = buildSync({ entryPoints: [resolve(projectRoot, "bookmarklets/vendor/kimi-archive-entry.js")], bundle: true, write: false, platform: "browser", format: "iife", globalName: "osisKimiZip", minify: true, legalComments: "inline" }).outputFiles[0].text;
  geminiDependencyNotices = `fflate/LICENSE: ${readFileSync(resolve(projectRoot, "node_modules/fflate/LICENSE"), "utf8")}`.replace(/\*\//g, "* /").replace(/\s+/g, " ");
  source = source.replace(kimiRichMarker, () => `${zip}\nconst osisKimiZipRuntimeSource=${JSON.stringify(zip)};\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-kimi-rich-content.js"), "utf8")}`);
}
const mistralWorkMarker = "/*__OSIS_INLINE_MISTRAL_WORK__*/";
if (source.includes(mistralWorkMarker)) {
  const { buildSync } = await import("esbuild");
  const lexer = buildSync({entryPoints:[resolve(projectRoot,"bookmarklets/vendor/mistral-slide-markdown-entry.js")],bundle:true,write:false,platform:"browser",format:"iife",globalName:"osisMistralSlideMarkdown",minify:true,legalComments:"inline"}).outputFiles[0].text;
  const rules = readFileSync(resolve(projectRoot,"bookmarklets/vendor/mistral-slide-rules.json"),"utf8");
  const slides = readFileSync(resolve(projectRoot,"bookmarklets/vendor/osis-mistral-slides.js"),"utf8").replace(JSON.stringify("/*__OSIS_MISTRAL_SLIDE_RULES_GZIP__*/"),()=>JSON.stringify(deterministicGzipBase64(rules)));
  geminiDependencyNotices = `marked/LICENSE.md: ${readFileSync(resolve(projectRoot,"node_modules/marked/LICENSE.md"),"utf8")}`.replace(/\*\//g,"* /").replace(/\s+/g," ");
  const vibe = ['openui','delivery','vibe'].map(k=>readFileSync(resolve(projectRoot,'bookmarklets/vendor/osis-mistral-'+k+'.js'),'utf8')).join('\n');
  source = source.replace(mistralWorkMarker, () => `${lexer}\n${slides}\n${vibe}\n${readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-mistral-work.js"), "utf8")}`);
}
if (source.includes(deepseekContentMarker)) {
  source = source.replace(deepseekContentMarker, () => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-deepseek-content.js"), "utf8"));
}
if (source.includes(delimiterMarker)) {
  source = source.replace(delimiterMarker, () => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-math-delimiters.js"), "utf8"));
}
const markdownReadingMarker = "/*__OSIS_INLINE_MARKDOWN_READING__*/";
if (source.includes(markdownReadingMarker)) {
  source = source.replace(markdownReadingMarker, () => readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-markdown-reading.js"), "utf8"));
}

// The vendor decoder still receives its exact original table. Refuse changed dependencies.
function compactEntities(source) {
  const values = source.match(/"[A-Za-z0-9+/]{30000,}={0,2}"/g) || [];
  if (values.length !== 1 || createHash("sha256").update(JSON.parse(values[0])).digest("hex") !==
    "7396cc684978e79bcc34cf4874bae48537fe80df3db8a49aec72e19c8c2dec6e") throw Error("Review Gemini HTML entities table");
  const value = JSON.parse(values[0]), packed = gzipSync(Buffer.from(value, "base64"), {level:9});
  packed.fill(0,4,8); packed[9]=255;
  if (gunzipSync(packed).toString("base64") !== value) throw Error("Entities round-trip");
  return `const osisEntities=btoa(String.fromCharCode(...new Uint8Array(await new Response(new Blob([${fixedBytes15(packed)}]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())));\n`+
    source.replace(values[0], "osisEntities");
}

function deterministicGzipBase64(value) {
  const payload = gzipSync(Buffer.from(value, "utf8"), { level: 9 });
  payload.fill(0, 4, 8);
  payload[9] = 255;
  return payload.toString("base64");
}

if (useTemml) {
  if (!source.includes(marker)) throw new Error(`${basename(inputPath)} 缺少 ${marker} 构建标记`);
  const temmlVendor = useTemmlMhchem
    ? "temml-render-mhchem-0.13.3.min.js"
    : "temml-render-0.13.3.min.js";
  const temmlRaw = readFileSync(resolve(projectRoot, "bookmarklets/vendor", temmlVendor), "utf8");
  const packed = packTemmlData ? packTemmlSymbols(temmlRaw,{encode:compact||entry.includes("/*__OSIS_CLAUDE_FIXED_LITERALS__*/")?fixedBytes15:null,shareKeys:compact||source.includes("/*__OSIS_PACK_TEMML_KEYS__*/"),combined:!!combined}) : null;
  if(combined)combined[1]=packed.values;
  const temml = packed ? packed.prelude + packed.source : temmlRaw.trim();
  source = source.replace(marker, () => `${temml}\n`);
  if (source.includes(temmlRuntimeMarker)) {
    const temmlRuntime = readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-temml-runtime.js"), "utf8").trim();
    // Both standalone work documents and the regular archive use this local
    // stylesheet. Never rewrite captured HTML, media or an author's iframe.
    const readingCss = readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-reading-scroll.css"), "utf8")
      .trim().replace(/\s*([{};,])\s*/g, "$1");
    source = source.replace(temmlRuntimeMarker, () =>
      `${temmlRuntime}\nvar osisReadingScrollCss=${JSON.stringify(readingCss)};osisArchiveMarkdownCss+=osisReadingScrollCss;\n`);
  }
} else if (source.includes(marker)) {
  throw new Error(`${basename(inputPath)} 需要 --temml，不能生成缺少公式转换器的书签`);
} else if (source.includes(temmlRuntimeMarker)) {
  throw new Error(`${basename(inputPath)} 需要 --temml，不能生成缺少精确 TeX 运行时的书签`);
}

if (useKatexRuntime) {
  if (!source.includes(katexMarker)) throw new Error(`${basename(inputPath)} 缺少 ${katexMarker} 构建标记`);
  let runtime = readFileSync(resolve(projectRoot, "bookmarklets/vendor/osis-katex-runtime.js"), "utf8").trim();
  if (!runtime.includes(katexCssGzipMarker)) throw new Error(`osis-katex-runtime.js 缺少 ${katexCssGzipMarker} 构建标记`);
  const katexCss = readFileSync(resolve(projectRoot, "bookmarklets/vendor/katex-0.18.0.min.css"), "utf8").trim();
  const katexCssGzipBase64 = deterministicGzipBase64(katexCss);
  runtime = runtime.replace(JSON.stringify(katexCssGzipMarker), () => JSON.stringify(katexCssGzipBase64));
  source = source.replace(katexMarker, () => `${runtime}\n`);
} else if (source.includes(katexMarker)) {
  throw new Error(`${basename(inputPath)} 需要 --katex-runtime，不能生成缺少 KaTeX 离线运行时的书签`);
}

source=await addPreviewLayout(source);

const nonce = `${process.pid}-${Date.now()}`;
// More effort only at build time for the joined Tree dictionary. The installed
// bookmark still uses the same native gzip decoder and the exact same JSON.
const compress=(combined||useTemmlMhchem)?async bytes=>Buffer.from(await (await import('@gfx/zopfli')).gzipAsync(bytes,{numiterations:12})):null;
if(joinedKeys)source=shareKeys(source,"Gpt",true,true,"/*__OSIS_SHARE_ENTRY_KEYS__*/");
source = (await packBookmarkletCss(source,combined,compress)).source;
const projectTmpRoot = resolve(projectRoot, "tmp");
mkdirSync(projectTmpRoot, { recursive: true });
const assembledPath = join(projectTmpRoot, `osis-bookmarklet-${nonce}.js`);
const minifiedPath = join(projectTmpRoot, `osis-bookmarklet-${nonce}.min.js`);
writeFileSync(assembledPath, source, "utf8");

try {
  if (compact && (useTemmlMhchem || useIntelligentUi)) {
    // Only lexical bindings, never object/API keys. Use ASCII for hot slots;
    // one non-normalizing BMP identifier thereafter. No unpacker or eval.
    const {minify}=await import('terser');
    const alphabet='abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ$_';
    const nth_identifier={get(n){
      if(n<alphabet.length)return alphabet[n];
      if(n>=alphabet.length+0x5000)throw Error('Identifier budget exceeded');
      return String.fromCharCode(0x4e00+n-alphabet.length);
    }};
    const {code}=await minify(source,{compress:{passes:3},mangle:{nth_identifier}});
    writeFileSync(minifiedPath,code,'utf8');
  } else {
  const terserCli = resolve(projectRoot, "node_modules/terser/bin/terser");
  const terserArgs = [
    assembledPath,
    "--compress",
    "passes=3",
    "--mangle",
    "--output",
    minifiedPath
  ];
  const result = spawnSync(process.execPath, [terserCli, ...terserArgs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || `Terser 退出码 ${result.status}`);
  }
  let minified = readFileSync(minifiedPath, "utf8").trim().replace(/[\r\n]+/g, "");
  if (!minified.startsWith("javascript:")) minified = `javascript:${minified}`;
  if (geminiDependencyNotices) minified = `javascript:/*! ${geminiDependencyNotices} */${minified.slice("javascript:".length)}`;
  // The Markdown dependencies contain literal %HH (e.g. /%25/g).
  // Preserve it through javascript: URL byte-percent decoding at click time.
  // Acorn's regexp escape decoder also contains arithmetic like value%32.
  // Protect the JavaScript source, then the bookmark URL decodes it back once.
  if (entry.includes(mistralWorkMarker) || useGrokMarkdown || useQwenTaskLists || useIntelligentUi || entry.includes("/*__OSIS_MUSE__*/")) minified = minified.replace(/%([0-9a-f]{2})/gi, "%25$1");
  if (minified.length > bookmarkUrlCharacterBudget && !proofOnly) {
    throw new Error(`${basename(outputPath)} ${minified.length} characters exceeds the ${bookmarkUrlCharacterBudget}-character Chrome bookmark URL safety budget`);
  }
  writeFileSync(outputPath, minified, "utf8");
  console.log(`${basename(outputPath)} ${Buffer.byteLength(minified, "utf8")} bytes`);
} finally {
  rmSync(assembledPath, { force: true });
  rmSync(minifiedPath, { force: true });
}
