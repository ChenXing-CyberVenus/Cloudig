// One editable implementation per site for these families. Full/Tree carry
// *checked generated sections* so existing source-level probes and archived
// standalone snapshots do not depend on today's copy of Light.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse} from 'acorn';

const root=fileURLToPath(new URL('../bookmarklets/',import.meta.url));
// Expand before any key packing, string pooling or mangling. Preserve the
// original lexical site (including closed-over helpers) and exact whitespace.
export function expandSiteSections(text){
  // Full/Tree opt in at their final render step. Reuse the shared collector's
  // owner/ordinal cache; do not run a second Mermaid or viewport pass.
  const lateIcons='/*__OSIS_GPT_FINAL_ICONS__*/';
  if(text.includes(lateIcons)){
    const snapshot='result.native_icons = [...nativeIconCache.values()];';
    if(text.split(snapshot).length!==2||text.split(lateIcons).length!==2)throw Error('Unexpected GPT icon collector');
    text=text.replace(snapshot,snapshot+'\n    result.refreshNativeIcons = () => { captureNativeIcons(); return [...nativeIconCache.values()]; };')
      .replace(lateIcons,'');
  }
  for(const [marker,file] of [
    ['  /*__OSIS_PAINT_READY__*/','osis-paint-ready.js'],
    ['  /*__OSIS_LOSSLESS_PIXELS__*/','osis-lossless-pixels.js'],
    ['  /*__OSIS_GPT_SEARCH_PIXELS__*/','osis-gpt-search-pixels.js'],
    ['  /*__OSIS_GPT_ICON_PAINT__*/','osis-gpt-icon-paint.js'],
    ['  /*__OSIS_DOUBAO_HISTORY__*/','osis-doubao-history.js'],
    ['  /*__OSIS_CLAUDE_SKILLS__*/','osis-claude-skills.js'],
    ['  /*__OSIS_GPT_SKILLS__*/','osis-gpt-skills.js'],
    ['  /*__OSIS_CLAUDE_NATIVE_CARD__*/','osis-claude-native-card.js']
  ]){
    if(!text.includes(marker))continue;
    if(text.indexOf(marker)!==text.lastIndexOf(marker))throw Error('Duplicate section '+file);
    const body=fs.readFileSync(path.join(root,'vendor',file),'utf8').trimEnd().replaceAll('\r\n','\n');
    text=text.replace(marker,()=>body);
  }
  return text;
}
const families={
  claude: 'toolImageFiles toolImageJobs renderToolImages matchClaudeSegments markdownDomForArticle userDomForArticle cloneArticleForArchive chatTurnStatusBlocks mergeCoworkDomMessagesWithPageState nativeCardKind completeNativeMermaidCapture retainNativeChartCards finishNativeChartCards annotateNativeCardHosts nativeCardStyles installNativeCardInteractions nativeCardResult',
  chatgpt: 'fetchJson visibleBranchCurrentNode captureMermaidPreviews dotsAttachmentParts captureDotsConversation captureVisibleMath captureBranchMath messageFacts mergePaginatedMessage pagedThoughtRows pagedThoughtItemsForTarget pagedPreambleText mainPublicPreamble publicPreambleOrder pagedPreambleItemsForTarget pagedJoinKeys attachPaginatedThoughts attachPaginatedPreambles prefetchMessagePages enrichConversationFromMessagePages',
  deepseek: 'captureMermaidPreviews renderMermaidFallbackSvg mermaidCard',
  gemini: 'loadAllMessages captureThinkingPanel captureSourcePanel captureGeneratedImageClipboard captureClipboardText extractUserMessage extractMessages',
  grok: 'isGrokMermaidSvg grokMermaidSources captureInlineThoughts captureThoughts extractAttachments extractContent extractSources extractSourceCards captureOpenSourcePanel captureAnswerSources captureGrokVirtualConversation',
  doubao: 'captureDoubaoThought normalizeDoubaoMath runtimeMermaidSources isDoubaoMermaidSvg normalizeDoubaoTabs normalizeDoubaoCodeChrome pairDoubaoMermaidCards',
  chatglm: 'loadAllDom extractEditorCode normalizeMath normalizeCitations normalizeLink',
  kimi: 'normalizeKimiMath extractMarkdownMath extractDiagramSources finalizeMermaidCards normalizeKimiCitations captureKimiPublicSteps',
  mistral: 'normalizeMath normalizeRawFramedMath stripUnsafeMarkup sanitizeRichNode markdown markdownTableAlignmentSets applyMarkdownTableAlignments reconcileConversationDiagramSources reconcileMistralMermaidHtml mermaidSourceText isMistralMermaidSvg mermaidSourceDiagramType mistralMermaidSvgType fencedMermaidSources svgSourceCanonicalKey pageFlightDiagramEvidence unionDiagramEvidence canonicalDiagramSourceText',
  qwen: 'loadAllDom fencedMermaid extractEditorCode normalizeMath mermaidCardRuntimeSource normalizeLink settleQwenNativeDiagrams',
  zai: 'loadAllDom extractEditorCode normalizeMath fencedMermaid zaiGeneratedArtifactShells zaiMermaidSvgCandidates cloneZaiMermaidSvg createZaiMermaidCard normalizeCode normalizeTaskCheckboxes normalizeLink',
  yuanbao: 'scanConversation mergeVisibleMessages isMermaidSource mermaidSourceFromBlock isMermaidSvg renderMermaidFallbackSvg normalizeMermaidCards',
};
function sections(text,keys){
  const ast=parse(text,{ecmaVersion:'latest'}),result=new Map();
  function visit(n) {
    if(!n||typeof n!=='object')return;
    if(n.type==='FunctionDeclaration'){
      const name=n.id.name;
      if(keys.has(name)){
        if(result.has(name))throw Error('Ambiguous section '+name);
        result.set(name,{start:n.start,end:n.end,code:text.slice(n.start,n.end)});
      }
      return;
    }
    for(const x of Object.values(n))visit(x);
  }
  visit(ast);
  for(const name of keys)if(!result.has(name))throw Error('Missing shared section '+name);
  return result;
}

export function assembleShared(canonical,profile,names) {
  const keys=new Set(names),master=sections(canonical,keys);
  const dest=sections(profile,keys),drift=[];
  let output=profile;
  for(const [name,{start,end,code}] of [...dest].reverse()){
    const wanted=master.get(name).code;
    if(wanted===code)continue;
    drift.push(name);
    output=output.slice(0,start)+wanted+output.slice(end);
  }
  if(drift.length)parse(output,{ecmaVersion:'latest'});
  return {output,drift};
}

export function checkShared(targets,{writeSite}={}){
  if(writeSite!==undefined&&!Object.hasOwn(families,writeSite))throw Error('Pass one registered site to --sync');
  const changes=[];let count=0,mirrors=0;
  for(const [site,fns] of Object.entries(families)){
    if(writeSite!==undefined&&writeSite!==site)continue;
    const group=targets.filter(t=>t.platform===site),src=group.find(t=>t.profile==='light');
    if(!src||group.length<2)throw Error('Family registration mismatch: '+site);
    const canonical=fs.readFileSync(path.join(root,src.source),'utf8').replaceAll('\r\n','\n'),names=fns.split(' ');
    count+=names.length;
    for(const t of group.filter(t=>t!==src)){
      const file=path.join(root,t.source),input=fs.readFileSync(file,'utf8');
      const {output,drift}=assembleShared(canonical,input.replaceAll('\r\n','\n'),names);
      mirrors+=names.length;
      if(drift.length)changes.push({file,id:t.id,drift,text:input.includes('\r\n')?output.replaceAll('\n','\r\n'):output});
    }
  }
  if(!writeSite&&changes.length)throw Error('Review shared implementation drift before building: '+changes.map(c=>c.id+' '+c.drift.join(',')).join('; '));
  for(const c of changes)fs.writeFileSync(c.file,c.text);
  return {count,mirrors,changed:changes.map(({id,drift})=>[id,drift])};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  if(args.length&&!(args.length===2&&args[0]==='--sync'))throw Error('Usage: node scripts/bookmarklet-shared.mjs [--sync site]');
  // Importing the registry lazily keeps the standalone CLI independent.
  const {currentBookmarkletBuildTargets}=await import('./build-current-bookmarklets.mjs');
  console.log(JSON.stringify(checkShared(currentBookmarkletBuildTargets,{writeSite:args[1]})));
}
