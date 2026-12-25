// Lossless packing of named, build-owned CSS and the existing Tree bootstrap
// literal. No captured program is packed/executed and no eval is introduced.
import {parse} from 'acorn';
import {gzipSync,gunzipSync} from 'node:zlib';
// Printable base85 for build-owned gzip bytes only. ASCII 40..124 excludes
// quote, fragment (#) and percent escapes; JSON quotes the backslash. Final
// word is zero-padded, and the original byte length bounds the output.
export function fixedBytes85(bytes,unescaped=false){
  let text='';
  for(let i=0;i<bytes.length;i+=4){
    let word=0;for(let j=0;j<4;j++)word=word*256+(bytes[i+j]||0);
    let group='';for(let j=0;j<5;j++){group=String.fromCharCode(40+word%85)+group;word=Math.floor(word/85)}text+=group;
  }
  // 125 lies outside the original alphabet. Use it for 92 to avoid paying
  // JSON's doubled backslash once per occurrence in the combined dictionary.
  if(unescaped)text=text.replaceAll('\\','}');
  const read=unescaped?'const c=s.charCodeAt(i++);n=n*85+(c===125?92:c)-40':'n=n*85+s.charCodeAt(i++)-40';
  return `((s)=>{const a=new Uint8Array(${bytes.length});for(let i=0,k=0;i<s.length;k+=4){let n=0;for(let j=0;j<5;j++){${read}}for(let j=3;j>=0;j--){a[k+j]=n;n>>>=8}}return a})(${JSON.stringify(text)})`;
}
// 15 bits per single BMP code unit. The alphabet excludes ASCII, format
// controls, surrogates, line breaks and U+FFFD. The native URL serializer's
// UTF-8 percent escapes are reversible. This packs *data*, never program text
// evaluated in the host page; only profiles opting in use this representation.
export function fixedBytes15(bytes){
  let text='',bits=0,word=0;
  for(const b of bytes){word=word*256+b;bits+=8;if(bits>=15){bits-=15;text+=String.fromCharCode(0x4000+(word>>bits));word&=(1<<bits)-1}}
  if(bits)text+=String.fromCharCode(0x4000+(word<<(15-bits)));
  return '((s)=>{const a=new Uint8Array('+bytes.length+');let k=0,b=0,w=0;for(let i=0;i<s.length;i++){w=(w<<15)+(s.charCodeAt(i)-16384);b+=15;while(b>=8){b-=8;a[k++]=w>>b;w&=(1<<b)-1}}return a})('+JSON.stringify(text)+')';
}
export function packBookmarkletCss(source, combined=null, compress=null){
  const marker='/*__OSIS_PACK_STATIC_CSS__*/';
  if(!source.includes(marker))return {source,values:[]};
  const fixedText=source.includes('/*__OSIS_PACK_FIXED_TEXT__*/');
  const claudeMarker='/*__OSIS_CLAUDE_FIXED_LITERALS__*/';
  // Only closed, build-owned strings, not captured content or serialized functions.
  const claudeFixed=source.includes(claudeMarker)?new Set(['osisClaudeMapCss','nativeCardStyles','nativeQuizStyles','scheduleCardCss','coworkCodeStyles','mermaidCardCss','flatTreeBranchRuntimeSource','mermaidCardRuntimeSource']):null;
  claudeFixed?.add('nativeGalleryRuntimeSource');
  const denseClaude=claudeFixed&&source.includes('/*__OSIS_DENSE_CLAUDE_SELECTORS__*/');
  const ast=parse(source,{ecmaVersion:'latest'}),serialized=new Set(),literalCounts=new Map();
  // Function source is observable when exported with .toString(): moving its
  // strings into this invocation's closure would break the standalone copy.
  function findSerialized(n){
    if(!n||typeof n!=='object')return;
    if(n.type==='Literal'&&typeof n.value==='string')literalCounts.set(n.value,(literalCounts.get(n.value)||0)+1);
    if(n.type==='MemberExpression'&&(n.property?.name||n.property?.value)==='toString'){
      const object=n.object,name=object?.type==='Identifier'?object.name:object?.type==='MemberExpression'?(object.property?.name||object.property?.value):null;
      if(name)serialized.add(name);
    }
    for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(findSerialized);else if(v&&typeof v==='object')findSerialized(v)}
  }
  if(fixedText||claudeFixed)findSerialized(ast);
  const names=new Set(['css','taskCss','sourceCss','mermaidCss','osisArchiveMarkdownCss','osisTemmlCss','branchCss','style','basicStyle','stylePropertyNames']);
  names.add('osisReadingScrollCss');
  names.add('osisFrameHead');names.add('osisFrameCode');names.add('osisByteCode');
  if(fixedText)names.add('activityRuntime');
  if(source.includes('const osisGptLayout =')){names.add('extras');if(fixedText)names.add('scheduledCss')}
  if(source.includes('function osisCreateGeminiRichArchive('))for(const name of ['osisGeminiRichCss','panelCss','mathCss'])names.add(name);
  const gptSlots=fixedText&&combined&&source.includes('function osisDotTasks(');
  const edits=[],values=[],bound=new Set();
  function add(n,v,quasi=false){
    if(bound.has(n.start))return;
    bound.add(n.start);
    let index=fixedText||claudeFixed?values.indexOf(v):-1;
    if(index<0){index=values.length;values.push(v)}
    edits.push({start:n.start,end:n.end,index,quasi});
  }
  function walk(n,parent,key,cardHtml=false,workText=false){
    if(!n||typeof n!=='object')return;
    if(denseClaude&&n.type==='FunctionDeclaration'&&(/^(?:domArticle|domMessages|articlePosition|toast|salvageConversation|isRenderableStatic|publicActivity|fetchConversation|chatTurn|chatArticle|noteConversation|markdownDom|indexReminder|annotatePublished|completeNative|prepareSchedule|preloadCowork|cachedChat|cowork|mergedCowork|collect|capture|normalize|nativeMermaid|nativeCard|scheduleCard|renderCowork|artifact|buildPublished|buildDomPublished|enrich|extract|materialize|ensure|readCowork|scan|findMounted|flatten|parseClaude|classify|resolveArtifact|isCowork|isClaude|isArtifact|isNative|mounted|renderMessage|hydrate|chatDom|chatCompaction|annotateCowork|cloneArticleForArchive|publicDisclosureControls|messageFeed)/.test(n.id?.name)||['osisClaudeCaptureWork','buildRecords','buildRecordsFailSoft','buildNativeCard','buildDocument','buildEmergencyDocument'].includes(n.id?.name)))workText=true;
    // Only the outer document's fixed template fragments. Its embedded
    // scripts, captured data and interpolations remain at their original sites.
    if(denseClaude&&n.type==='FunctionDeclaration'&&['buildDocument','buildEmergencyDocument'].includes(n.id?.name)){
      const value=n.body.body.findLast(v=>v.type==='ReturnStatement')?.argument;
      if(value?.type==='TemplateLiteral')for(const q of value.quasis)if(q.value.cooked?.length>=24)add(q,q.value.cooked,true);
    }
    if(denseClaude&&n.type==='FunctionDeclaration'&&['nativeCardContent','renderNativeCard','nativeWidgetPreview','nativeQuizQuestion','renderAttachments','renderArtifact','renderSources','renderToolBlock','renderThinkingStep','renderImageSearchGallery','renderPublicActivity','renderRecord','renderThinking','renderCoworkToolCalls','renderMediaFigures','renderPlatformNotice','scheduleCard','pairClaudeMermaidCards','synthesizeCoworkArtifactCards','buildPublishedArtifactCards','buildDomPublishedArtifactCards','enrichDomPublishedCardsWithArtifacts'].includes(n.id?.name))cardHtml=true;
    // A function embedded via .toString() runs outside the exporter's closure.
    if(claudeFixed && n.type==='FunctionDeclaration' && serialized.has(n.id?.name))return;
    if(denseClaude && ((n.type==='VariableDeclarator'&&/FunctionExpression$/.test(n.init?.type||'')&&serialized.has(n.id?.name))
      ||((n.type==='Property'||n.type==='MethodDefinition')&&/FunctionExpression$/.test(n.value?.type||'')&&serialized.has(n.key?.name||n.key?.value))))return;
    // Constants only: stable diagnostic codes, labels and stages in the
    // collector. Dynamic error details stay as expressions at the call site.
    if(denseClaude&&n.type==='Literal'&&typeof n.value==='string'&&n.value.length>=8&&(
      parent?.type==='CallExpression'&&parent.callee?.name==='addDiagnostic'&&parent.arguments.indexOf(n)<2||
      parent?.type==='Property'&&key==='value'&&parent.key?.name==='stage')){
      add(n,n.value);return;
    }
    // Repeated protocol labels in comparisons are immutable collector strings.
    // The serialized-function guards above keep the offline runtime independent.
    if(denseClaude && n.type==='Literal'&&typeof n.value==='string'&&n.value.length>=8
      && literalCounts.get(n.value)>=3&&parent?.type==='BinaryExpression'&&['===','!=='].includes(parent.operator)){
      add(n,n.value);return;
    }
    if(claudeFixed && n.type==='CallExpression'
      && (['querySelector','querySelectorAll','closest','matches'].includes(n.callee?.property?.name)||denseClaude&&(n.callee?.name==='toast'||['getAttribute','hasAttribute','setAttribute','removeAttribute'].includes(n.callee?.property?.name)))){
      const a=n.arguments[0],s=a?.value;
      if(a?.type==='Literal' && typeof s==='string' && ((s.length>=20 && (literalCounts.get(s)>1||denseClaude)) || (denseClaude&&s.length>=12&&literalCounts.get(s)>1)))add(a,s);
    }
    // This literal is the existing offline tree control, not message data.
    // Preserve all interpolations (including the native branch JSON) in place.
    if(claudeFixed && n.type==='VariableDeclarator' && n.id?.name==='branchArchiveExtras'){
      const t=n.init?.alternate;
      if(t?.type==='TemplateLiteral')for(const q of t.quasis)
        if(q.value.cooked?.length>=320)add(q,q.value.cooked,true);
    }
    if(claudeFixed&&n.type==='FunctionDeclaration'&&claudeFixed.has(n.id.name)&&n.params.length===0&&n.body.body.length===1&&n.body.body[0].type==='ReturnStatement'){
      const arg=n.body.body[0].argument;
      const value=arg?.type==='Literal'?arg.value:arg?.type==='TemplateLiteral'&&!arg.expressions.length?arg.quasis[0].value.cooked:null;
      if(typeof value==='string'){add(arg,value);return}
    }
    if(fixedText&&((n.type==='FunctionDeclaration'&&serialized.has(n.id?.name))
      ||(n.type==='VariableDeclarator'&&/FunctionExpression$/.test(n.init?.type||'')&&serialized.has(n.id?.name))
      ||((n.type==='Property'||n.type==='MethodDefinition')&&/FunctionExpression$/.test(n.value?.type||'')&&serialized.has(n.key?.name||n.key?.value))))return;
    if(n.type==='VariableDeclarator'&&(names.has(n.id?.name)||(n.id?.name==='runtime'&&n.init?.type==='TemplateLiteral'&&!n.init.expressions.length&&n.init.quasis[0].value.cooked.startsWith('(function(){const data=JSON.parse(document.getElementById("chatgpt-export-data").textContent);')))){
      const v=n.init?.type==='Literal'?n.init.value:n.init?.type==='TemplateLiteral'&&!n.init.expressions.length?n.init.quasis[0].value.cooked:null;
      if(typeof v==='string'&&v.length>400){add(n.init,v);return}
    }
    // GPT opt-in only: immutable build literals, never captured content or code
    // execution. Exclude syntax positions that require a literal rather than an
    // expression; named bootstrap/CSS initializers above remain one intact value.
    if((workText||denseClaude&&cardHtml)&&n.type==='Literal'&&typeof n.value==='string'&&n.value.length>=18&&key!=='key'&&
        !(parent?.type==='ExpressionStatement'&&parent.directive)){
      add(n,n.value);return;
    }
    if(fixedText&&n.type==='TemplateLiteral'&&!n.expressions.length&&n.quasis[0].value.cooked?.length>=80&&parent?.type!=='TaggedTemplateExpression'){
      add(n,n.quasis[0].value.cooked);return;
    }
    if(fixedText&&n.type==='TemplateLiteral'&&n.expressions.length&&parent?.type!=='TaggedTemplateExpression'){
      for(const q of n.quasis)if(q.value.cooked?.length>=32)add(q,q.value.cooked,true);
    }
    // Static HTML fragments in these collector-side formatters. Their
    // expressions, execution and the standalone archive remain unchanged.
    if(cardHtml&&!fixedText&&n.type==='TemplateLiteral'&&parent?.type!=='TaggedTemplateExpression'){
      for(const q of n.quasis)if(q.value.cooked?.length>=24&&/[<>]/.test(q.value.cooked))add(q,q.value.cooked,true);
    }
    if(cardHtml&&!fixedText&&n.type==='Literal'&&typeof n.value==='string'&&n.value.length>=24&&n.value.includes('<')&&n.value.includes('>')&&key!=='key'){
      add(n,n.value);return;
    }
    if((fixedText||denseClaude)&&n.type==='Literal'&&typeof n.value==='string'&&(n.value.length>=(gptSlots?10:16)||n.value.length>=(gptSlots?3:6)&&literalCounts.get(n.value)>=3)&&!/^H4sI/.test(n.value)
      &&!(key==='key'&&!parent.computed)&&!parent?.type?.startsWith('Import')&&!parent?.type?.startsWith('Export')
      &&!(parent?.type==='ExpressionStatement'&&parent.directive)){
      add(n,n.value);return;
    }
    for(const [k,v] of Object.entries(n)){if(['start','end','loc'].includes(k))continue;if(Array.isArray(v))v.forEach(child=>walk(child,n,k,cardHtml,workText));else if(v&&typeof v==='object')walk(v,n,k,cardHtml,workText)}
  }
  walk(ast);
  if(!values.length)throw Error('CSS packing marker has no static styles');
  // GPT only: give short indices to frequent literals, then group like strings
  // inside each equal-width tier for deflate. Remap every use, not the text.
  let indices=values.map((_,i)=>i);
  // Reuse a local binding for each repeated GPT literal. The underlying
  // dictionary and every template interpolation remain ordinary data.
  const aliases=[];
  if(fixedText||denseClaude){
    const hits=values.map(()=>0);for(const e of edits)hits[e.index]++;
    indices.sort((a,b)=>hits[b]-hits[a]||a-b);
    const ranked=indices.slice(),original=values.slice();
    if(gptSlots||denseClaude){
      const prefix=gptSlots?'osisGptLiteral':'osisClaudeLiteral';
      if(source.includes(prefix))throw Error('Literal namespace collision');
      // With single-code-unit bindings even a one-use long index is cheaper
      // as a destructuring slot. Use the exact same ordered dictionary.
      for(const id of ranked)aliases.push(prefix+aliases.length);
    }
    for(let start=0,end=10;start<ranked.length;start=end,end*=10){
      const group=ranked.slice(start,end).sort((a,b)=>(aliases.length?Number(hits[b]>1)-Number(hits[a]>1):0)||(original[a]<original[b]?-1:original[a]>original[b]?1:a-b));
      group.forEach((old,i)=>{indices[old]=start+i;values[start+i]=original[old]});
    }
  }
  // The opted-in GPT dictionary fits smaller deflate blocks better. Values and
  // indices are identical on inflation; the other platforms keep their old bytes.
  if(combined&&!combined.every(Array.isArray))throw Error('Missing immutable table');
  const json=JSON.stringify(combined?[...combined,values]:values);
  const input=Buffer.from(json);
  if(compress)return compress(input).then(finish);
  return finish(gzipSync(input,{level:9,memLevel:fixedText?5:8}));
  function finish(bytes){
  bytes.fill(0,4,8);bytes[9]=255;
  if(gunzipSync(bytes).toString()!==json)throw Error('Fixed table round-trip failed');
  for(const e of edits.sort((a,b)=>b.start-a.start)){
    const lookup=aliases[indices[e.index]]||'osisPackedCss['+indices[e.index]+']';
    // A quote delimits itself; an identifier does not (return"x", typeof"x").
    // Whitespace here is removed by the final minifier wherever it is optional.
    source=source.slice(0,e.start)+(e.quasi?'${'+lookup+'}':' '+lookup)+source.slice(e.end);
  }
  const wide='/*__OSIS_WIDE_FIXED_BYTES__*/',dense='/*__OSIS_DENSE_FIXED_BYTES__*/',encoded=source.includes(wide)?fixedBytes15(bytes):source.includes(dense)?fixedBytes85(bytes,Boolean(combined||denseClaude)):`Uint8Array.from(atob(${JSON.stringify(bytes.toString('base64'))}),c=>c.charCodeAt(0))`;
  source=source.replace(wide,'');
  // The entry-key initializer can itself be one of these strings. Declare
  // aliases immediately after inflation, before the first consumer.
  const unpack=aliases.length?'const ['+aliases.join(',')+']=osisPackedCss;':'';
  source=source.replace(dense,'').replace(marker,()=>`const ${combined?'[osisBuildAcorn,osisBuildTemml,osisPackedCss]':'osisPackedCss'}=JSON.parse(await new Response(new Blob([${encoded}]).stream().pipeThrough(new DecompressionStream('gzip'))).text());${unpack}`);
  if(fixedText)source=source.replace('/*__OSIS_PACK_FIXED_TEXT__*/','');
  if(claudeFixed)source=source.replace(claudeMarker,'');
  return {source,values};
  }
}
