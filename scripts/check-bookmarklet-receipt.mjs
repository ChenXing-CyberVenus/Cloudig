#!/usr/bin/env node
// Read only. No network, no script execution, no raw URLs/content in reports.
// This is an anomaly detector for known cases, not a renderer or an approval.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {parse,parseFragment} from 'parse5';
import MarkdownIt from 'markdown-it';
import {inflateRawSync} from 'node:zlib';
import {readCases} from './bookmarklet-cases.mjs';
import {expandArchiveBytes} from './read-archive-byte-storage.mjs';
import {expandReadingPaint} from './read-archive-paint.mjs';

// Validate one native surface at a time. Payload text, controls, a tool log,
// a neighbouring answer or a different canvas version are not a preview.
export function checkDiagramSlots(source,html){
  const normalize=s=>s.replace(/\r/g,'').trim();
  const expected=[...String(source||'').matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*([^\n]*)\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gm)]
    .map(m=>[m[2].trim().split(/\s/)[0].toLowerCase(),normalize(m[3])])
    .filter(([type,text])=>text&&['mermaid','svg'].includes(type));
  const cards=String(html||'').split('data-osis-diagram-kind="').slice(1).map(s=>s.split('</section>')[0]);
  let next=0,hits=0;
  for(const [kind,source] of expected){
    const at=cards.findIndex((card,i)=>{
      if(i<next||!card.startsWith(kind+'"'))return false;
      const text=card.match(/data-osis-mermaid-panel="source"[^>]*><code>([^]*?)<\/code>/)?.[1];
      const panel=card.split('data-osis-mermaid-panel="diagram"')[1]?.split('</figure>')[0]||'';
      return text&&normalize(text.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&'))===source&&
        (/<svg\b[^]*?<(?:path|circle|rect|line|text|polyline|polygon|ellipse|use|image|foreignObject)\b/.test(panel)||/<img\b[^>]*src="data:image\/svg\+xml[;,]/.test(panel));
    });
    if(at>=0){next=at+1;hits++}
  }
  return [expected.length,hits];
}

function verifyMuseProjects(data,body,full,counts,review){
  const blocks=data.projects||[],pool=data.blobs;
  const decode=id=>Buffer.from(pool[id].split(',')[1],'base64');
  let slots=0,stored=0;
  try{
    for(const [i,work] of blocks.entries()){
      for(const id of work.cards){
        const r=data.resources[id],fragment=body.split('<article id="m-'+r.owner+'"')[1]?.split('</article>')[0];
        if(!r.path.startsWith(work.root+'/')||!fragment?.includes('data-project="'+i+'"'))throw Error();
      }
      for(const f of work.files){
        slots++;
        if(!full&&!f.text&&!f.sha256)continue;
        let b;
        if(f.member){
          const m=f.member;
          if(!work.cards.some(id=>data.resources[id].blob_id===m.archive))throw Error();
          b=decode(m.archive).subarray(m.offset,m.offset+m.length);
          if(m.method===8)b=inflateRawSync(b,{maxOutputLength:Math.min(f.size,64*1024*1024)});
        }else if(f.parts)b=Buffer.from(f.parts.map(x=>typeof x==='string'?x:pool[x.base64].split(',')[1]).join(''));
        else b=decode(f.blob_id);
        if(f.status!=='embedded'||b.length!==f.size||createHash('sha256').update(b).digest('hex')!==f.sha256)throw Error();
        stored++;
      }
    }
  }catch{review.push('Muse project ownership or source bytes')}
  counts.materials=slots;counts.materialsSaved=stored;
  if(blocks.length<3||slots<40||stored<(full?40:26))review.push('Muse work materials');
}

// A send receipt proves delivery, not that the Markdown or bytes are in
// the export. Check the owner's download link, not a same-name preview.
export function checkClaudeDeliveries(d,body){
  const needed=[];
  for(const m of d?.messages||[])for(const b of m.blocks||[]){
    if(b.type!=='tool_result'||b.is_error)continue;
    const files=b.raw?.file_deliveries??b.file_deliveries;
    if(Array.isArray(files))for(const f of files)if(f?.file_uuid&&f.success!==false)needed.push({m,b,f});
  }
  if(!needed.length)return [];
  const links=new Map();
  function scan(node,owner,art){
    const attrs=Object.fromEntries((node.attrs||[]).map(x=>[x.name,x.value]));
    if(node.tagName==='article'&&attrs['data-message-id'])owner=attrs['data-message-id'];
    if(attrs['data-artifact-id'])art=attrs['data-artifact-id'];
    if(node.tagName==='a'&&art&&owner&&'download' in attrs){
      const key=JSON.stringify([owner,art]);
      if(!links.has(key))links.set(key,[]);
      links.get(key).push(attrs.href||d.resource_data?.[attrs['data-osis-data-href']]);
    }
    for(const c of node.childNodes||[])scan(c,owner,art);
  }
  scan(parse(body));
  const problems=new Set();
  for(const {m,b,f} of needed){
    const a=d.artifacts?.find(x=>x.message_id===m.id&&x.file_uuid===f.file_uuid&&b.delivery_artifact_ids?.includes(x.id));
    const ls=a&&links.get(JSON.stringify([m.id,a.id]));
    if(!a||!a.delivery?.tool_use_ids?.includes(b.tool_use_id)||ls?.length!==1||!/^data:[^,]*;base64,/.test(ls[0])){
      problems.add('Claude native delivery missing or misplaced');continue;
    }
    const raw=Buffer.from(ls[0].split(',')[1],'base64');
    const expected=m.attachments?.find(x=>x.id===a.file_uuid)?.raw?.size_bytes;
    if(a.size_bytes!==raw.length||(expected!=null&&Number(expected)!==raw.length)||createHash('sha256').update(raw).digest('hex')!==a.delivery.sha256)
      problems.add('Claude native delivery bytes');
  }
  return [...problems];
}

// Only registered Chat cases. Compare current gallery slots inside their own
// messages, not global image totals. Ignore failed calls and expired empty sets.
export function checkClaudeGalleries(data,body){
  const issues=new Set(),live=new Set(),articles=new Map();
  for(const [article,id] of body.matchAll(/<article\b[^>]*\bdata-message-id="([^"]+)"[^>]*>[\s\S]*?<\/article>/g))articles.set(id,article);
  for(const m of data.messages||[]){
    const article=articles.get(m.id);if(!article)continue;
    let lastImage=-1;
    for(const result of m.blocks||[]){
      if(result.type!=='tool_result'||result.is_error)continue;
      const owner=result.tool_use_id,call=m.blocks.find(b=>b.type==='tool_use'&&b.id===owner);
      if(!call)continue;
      const kind=call.native_card?.kind||(result.name==='image_search'?'search':'');
      const content=result.content||result.raw?.content;
      const galleries=Array.isArray(content)?content.filter(c=>c.type==='image_gallery'):[];
      const size=kind==='search'?result.images?.length:galleries.reduce((n,g)=>n+(g.images?.length||0),0);
      const files=(m.media||[]).filter(f=>f.kind==='image-search'&&f.tool_use_id===owner&&f.message_id===m.id);
      if(size&&files.length!==size)issues.add('Claude gallery media count by call');
      if(galleries.some(g=>g.is_expired&&!g.images?.length)&&!size&&files.length)issues.add('Claude expired gallery borrowed images');
      if(!files.length)continue;
      live.add(kind);
      for(const file of files){
        const ref=data.resources?.find(r=>r.key===file.resource_key)?.data_ref;
        const tag=ref?'data-osis-data-src="'+ref+'"':'data-resource-key="'+file.resource_key+'"';
        const pos=article.indexOf(tag,lastImage+1);
        if(pos<0)issues.add(article.includes(tag)?'Claude gallery order':'Claude gallery owner or reading image');
        else lastImage=pos;
      }
    }
  }
  return {live,issues:[...issues]};
}

// Compare each visible occurrence to its own API block, not just message totals.
// Tool markup is deliberately distinct from user-authored Markdown.
export function checkClaudeSegments(data,body){
  const issues=new Set();
  const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
  const text=n=>n.nodeName==='#text'?n.value:n.tagName==='img'?attr(n,'alt')||'':(n.childNodes||[]).map(text).join('');
  const key=s=>String(s||'').replace(/!?\[([^\]]*)\]\([^\n)]*\)/g,'$1').replace(/[\s*_~\x60#>\[\]()]/gu,'');
  const owners=new Map((data.messages||[]).filter(m=>m.role==='assistant'&&!m.cowork_page_tools?.length).map(m=>[m.id,m.blocks||[]]));
  const inspect=n=>{
    const links=[];
    function visit(e){if(e.tagName==='a'&&attr(e,'href'))links.push(attr(e,'href'));e.childNodes?.forEach(visit)}
    visit(n);
    return [text(n).replace(/[\s\u200b\u200e\u200f]/gu,'').replace(/[“”]/g,'"').replace(/[‘’]/g,"'"),JSON.stringify(links)];
  };
  const matched=new Set();
  let checked=0,md;
  for(const [html,id] of body.matchAll(/<article\b[^>]*\bdata-message-id="([^"]+)"[^>]*>[^]*?(?=<article\b[^>]*\bdata-message-id=|$)/g)){
    const blocks=owners.get(id),visible=b=>b.type==='text'&&b.reading_surface_visible!==false;
    if(!blocks||blocks.filter(visible).length<2)continue;
    if(matched.has(id))issues.add('Claude duplicate multi-text message');
    matched.add(id);
    checked++;
    const article=parseFragment(html).childNodes.find(n=>n.tagName==='article');
    const parts=article.childNodes.filter(n=>attr(n,'class')==='markdown');
    const expected=blocks.flatMap((b,i)=>visible(b)?[{i,k:key(b.markdown)}]:[]);
    if(expected.length!==parts.length)issues.add('Claude multi-text count');
    const actual=parts.map(n=>key(text(n)));
    for(const [j,{i,k}] of expected.entries()){
      const shown=actual[j]||'';
      if(!parts[j]||k.length>=4&&!shown&&!parts[j]?.childNodes?.length||k!==shown&&expected.some(e=>e.k!==k&&e.k===shown&&shown)||
          k!==shown&&shown.length>16&&actual.some((s,n)=>s===shown&&expected[n]?.k!==k))
        issues.add('Claude multi-text order or substitution');
      if(parts[j]&&attr(parts[j],'data-osis-block')!==String(i))issues.add('Claude text owner index');
      if(!parts[j])continue;
      const source=blocks[i].markdown||'';
      // Compare ordinary prose with an independent renderer. Rich widgets
      // may legitimately add labels; their own checks verify the assets.
      if(/(?:\x60{3}|~~~|\$\$|\\[[(]|!\[|<math|<svg)/i.test(source)||blocks[i].citations?.length)continue;
      md??=new MarkdownIt();
      const [plain,links]=inspect(parseFragment(md.render(source)));
      const [value,hrefs]=inspect(parts[j]);
      if(plain!==value)issues.add('Claude multi-text content');
      if(links!==hrefs)issues.add('Claude multi-text links');
    }
    const seen=new Set();let prev=-1;
    function walk(n){
      if(attr(n,'class')==='osis-skill'){
        const call=attr(n,'data-skill-owner'),j=Number(attr(n,'data-skill-index'));
        const i=blocks.findIndex(b=>b.id===call&&b.name==='propose_skills'&&b.type==='tool_use');
        const card=blocks[i]?.skill_proposals?.[j];
        if(!card||attr(n,'data-skill-state')!==card.state||i<prev||j===0&&seen.has(i))issues.add('Claude skill order or identity');
        else {
          prev=i;seen.add(i);
          const result=blocks.findIndex(b=>b.type==='tool_result'&&b.tool_use_id===call);
          if(result>i&&!blocks[result].is_error&&blocks[result].content?.length===1&&/^Shown \d+ skill proposal\(s\) to the user for review\./.test(blocks[result].content[0].text))seen.add(result);
        }
        return;
      }
      const idx=attr(n,'data-osis-block');
      if(idx!==undefined){
        const b=blocks[+idx],kind=attr(n,'data-osis-action');
        if(+idx<=prev||!b||(kind||'text')!==b.type||kind&&attr(n,'data-osis-call')!==(b.tool_use_id||b.id||''))issues.add('Claude action order or identity');
        prev=+idx;seen.add(+idx);return;
      }
      n.childNodes?.forEach(walk);
    }
    walk(article);
    const special=new Set(blocks.filter(b=>b.native_card||b.delegation||b.schedule_presentation||b.scheduled_task_receipt||['Agent','Task'].includes(b.name)).map(b=>b.tool_use_id||b.id));
    blocks.forEach((b,i)=>{
      const call=b.tool_use_id||b.id;
      if(!['tool_use','tool_result'].includes(b.type)||!call||special.has(call)||seen.has(i))return;
      if(b.type==='tool_use'||b.content?.length||b.sources?.length||b.images?.length)issues.add('Claude missing inline tool');
    });
  }
  for(const [id,blocks] of owners)if(!matched.has(id)&&blocks.filter(b=>b.type==='text'&&b.reading_surface_visible!==false).length>1)
    issues.add('Claude missing multi-text message');
  return {checked,issues:[...issues]};
}

// A tool image is an occurrence, not a gallery result or a delivered file.
// Check the message, call and content offset against the rendered item.
export function checkClaudeToolImages(data,body,light){
  const issues=new Set(),resources=new Map((data.resources||[]).map(r=>[r.key,r]));
  const attr=(n,k)=>n?.attrs?.find(a=>a.name===k)?.value;
  const collect=(n,test)=>test(n)?[n]:(n.childNodes||[]).flatMap(c=>collect(c,test));
  const seen=new Set();
  let count=0;
  for(const m of data.messages||[]){
    const expected=(m.blocks||[]).filter(b=>b.type==='tool_result'&&Array.isArray(b.content)&&b.content.some(x=>x?.type==='image'));
    if(!expected.length)continue;
    const at=body.indexOf('data-message-id="'+m.id+'"');
    const end=body.indexOf('<article ',at+18);
    const fragment=parseFragment(at<0?'':body.slice(body.lastIndexOf('<article ',at),end<0?undefined:end));
    const groups=collect(fragment,n=>attr(n,'data-tool-result')!=null);
    if(groups.length!==expected.length)issues.add('Claude tool image result count');
    expected.forEach((b,j)=>{
      const group=groups[j];
      if(!b.tool_use_id||attr(group,'data-tool-result')!==b.tool_use_id)issues.add('Claude tool image call');
      const pics=group?collect(group,n=>n.tagName==='img'):[];
      let k=0;
      b.content.forEach((item,i)=>{
        if(item?.type!=='image')return;
        count++;
        const ref=b.tool_images?.[k],pic=pics[k++],key=ref?.resource_key,r=resources.get(key);
        const media=m.media?.find(z=>z.resource_key===key&&key);
        if(!r||!key||seen.has(key)||r.message_id!==m.id||r.kind!=='tool-image'||ref.file_uuid!==item.file_uuid||
           ref.content_index!==i||ref.job_key!==r.job_key||media?.tool_use_id!==b.tool_use_id||
           attr(pic,'data-resource-key')!==key||attr(pic?.parentNode,'data-tool-image-index')!==String(i)){
          issues.add('Claude tool image ownership');return;
        }
        seen.add(key);
        const src=attr(pic,'src'),id=attr(pic,'data-osis-data-src');
        const url=src||data.resource_data?.[id];
        if(!/^data:image\/[^;,]+;base64,.+/.test(url||'')||(id&&id!==r.data_ref))issues.add('Claude tool image bytes');
        if(!light&&(r.status!=='embedded-original-bytes'||ref.quality!=='original'||!id||attr(collect(pic.parentNode,n=>n.tagName==='a'&&attr(n,'download')!=null)[0],'data-osis-data-href')!==id))issues.add('Claude tool image original');
      });
      if(k!==pics.length||k!==b.tool_images?.length)issues.add('Claude tool image occurrence count');
    });
  }
  return {count,issues:[...issues]};
}

// These checks belong to the two living fixtures. They never infer an install
// from a filename or an update from two equally named files.
// Check why the exporter went looking, separately from the final card count.
// A missing receipt is not evidence of "pending". Only flag needless skill
// seeks when every proposal in the active conversation has usable evidence.
export function checkClaudeSkillSeek(data,trace){
  const active=new Set(data?.active_message_ids||[]);
  const states=(data?.messages||[]).filter(m=>!active.size||active.has(m.id)).flatMap(m=>
    (m.blocks||[]).filter(b=>b.type==='tool_use'&&b.name==='propose_skills')
      .flatMap(b=>(Array.isArray(b.input?.proposals)?b.input.proposals:[]).map((_,i)=>b.skill_proposals?.[i])));
  if(!states.length)return [];
  const issues=[];
  const reasons=Object.values(trace?.enrichment_reasons||{}).flat();
  if(states.some(s=>!s||s.state==='unknown'))issues.push('Claude unresolved active proposal');
  if(states.some(s=>s?.receipt && Object.hasOwn(s.receipt,'updated')&&typeof s.receipt.updated!=='boolean'))
    issues.push('Claude invalid skill update evidence');
  const unique=new Set(states.map(s=>s?.row_key)).size===states.length;
  if(unique&&states.every(s=>s?.state==='saved'&&s.row_key&&s.receipt?.skill_id&&s.receipt?.at>0)
    &&reasons.includes('skill-proposal-state'))issues.push('Claude saved proposals still required a page lookup');
  return issues;
}

export function checkSkillReceipts(data,body,site,light) {
  const issues=[];
  if(site==='claude'){
    const cards=(data?.messages||[]).flatMap(m=>m.blocks.flatMap(b=>(b.skill_proposals||[]).map(s=>({s,q:b.input?.proposals?.[s.index],id:b.id}))));
    const saved=cards.filter(x=>x.q?.kind==='new'&&x.s.state==='saved'&&x.s.receipt?.skill_id&&x.s.library?.version&&x.s.library.id===x.s.receipt.skill_id);
    const edit=cards.find(x=>x.s.state==='pending'&&x.q?.kind==='improvement'&&x.q.target&&x.q.knownTextHashes&&x.q.edits&&saved.some(y=>y.s.library.id===x.s.target_current?.id&&y.q.skillMd!==x.q.skillMd));
    if(!saved.length||!edit||!cards.some(x=>x.s.state==='pending'&&x.q?.kind==='new'&&!x.s.receipt))issues.push('Claude skill state / target / receipt');
    if(cards.some(({s,q,id})=>!q?.skillMd||!body.includes('data-skill-state="'+s.state+'" data-skill-index="'+s.index+'" data-skill-owner="'+id+'"')))issues.push('Claude skill source / owner');
  }else{
    const items=data?.items||Object.values(data?.items_by_node||{}).flat();
    const mentions=items.filter(m=>m.kind==='user').flatMap(m=>m.skill_mentions||[]);
    if(!mentions.length||mentions.some(r=>!r.id||r.symbol!=='skillMention'||!body.includes('data-skill-id="'+r.id+'"')))issues.push('ChatGPT skill mention');
    const files=items.filter(m=>m.kind==='assistant').map(m=>m.parts?.filter(p=>p.type==='attachment')||[]);
    const sources=files.flat().filter(p=>p.name==='SKILL.md');
    if(sources.length<3||sources.some(x=>!x.skill_source)||new Set(sources.map(x=>x.skill_source)).size<2||!body.includes('cg-skill-source'))issues.push('ChatGPT separate skill sources');
    const delivery=files.find(ps=>ps.some(p=>/\.skill$/i.test(p.name)));
    // Verify the reading copies, not the raw Markdown in inert JSON.
    // A valid download card later on does not fix a broken link in prose.
    const rendered=body.replace(/<(script|pre|code)\b[^>]*>[\s\S]*?<\/\1>/gi,'');
    if(/\]\(sandbox:\//i.test(rendered.replace(/<[^>]*>/g,'')))issues.push('ChatGPT literal sandbox delivery link');
    if(rendered.includes('<span data-cg-path="sandbox:'))issues.push('ChatGPT unmatched inline delivery path');
    const refs=[...rendered.matchAll(/<a\b[^>]*href="#(osis-delivery-[^"]+-card)"[^>]*>([^]*?)<\/a>/g)]
      .filter(m=>/^(?:SKILL\.md|[^<>]+\.(?:zip|skill))$/i.test(m[2]));
    if(refs.length<7||refs.some(([,target])=>!rendered.includes('id="'+target+'"')))issues.push('ChatGPT missing prose to file links');
    for(const item of items.filter(x=>x.kind==='assistant')){
      const id=item.message_id,parts=item.parts||[];
      const expected=parts.flatMap((p,i)=>p.sandbox_path&&p.type==='attachment'&&/^(?:SKILL\.md|Cloudig-P17(?:-check)?\.(?:json|py|mp4|wav)|cloudig-moon-notes\.(?:zip|skill))$/i.test(p.name)?[i]:[]);
      if(!expected.length)continue;
      const article=rendered.split('data-message-id="'+id+'"').slice(1).map(s=>s.split('</article>')[0]).find(s=>s.includes('class="answer"'));
      if(!article||expected.some(i=>{
        const key='osis-delivery-'+id+'-'+i+'-card';
        return !article.includes('href="#'+key+'"')||article.split('id="'+key+'"').length!==2;
      }))issues.push('ChatGPT file link lost its message or version');
    }
    if(!delivery||delivery.filter(p=>p.name==='SKILL.md').length<2||(!light&&delivery.filter(p=>/\.(?:skill|zip)$|^SKILL\.md$/i.test(p.name)).some(p=>!p.src)))issues.push('ChatGPT versioned skill delivery');
  }
  return issues;
}

export function checkReceipt(html,row,target) {
  const blocked=[],review=[],counts={};
  try{html=expandReadingPaint(html)}catch{return {blocked:['invalid reading style reference'],review,counts}}
  function read(id){
    // A conversation can itself discuss an archive and quote its script IDs.
    const start=html.search(new RegExp('<script\\s+(?:[^>]*?\\s)?id="'+id+'"','i'));
    if(start<0)return null;
    const i=html.indexOf('>',start),end=html.indexOf('</script>',i);
    if(i<0||end<0)return null;
    try{return JSON.parse(html.slice(i+1,end))}catch{return null}
  }
  if(row.platform==='claude'||row.platform==='mistral'||row.id==='gpt-work'||row.id==='gpt-visualize'){
    try{html=expandArchiveBytes(html)}catch{return {blocked:['invalid byte reference'],review,counts}}
  }
  const m=read('ai-chat-archive-manifest');
  if(!m)return {blocked:['manifest'],review,counts};
  const version=m.exporter_version||m.exporter?.version;
  if(version!==target.version||target.platform!==row.platform||m.platform!==row.platform)blocked.push('version/platform');
  // A mounted viewport can report reached_top even when the API refused
  // the actual tree. Keep this file as evidence, not as a full weekly pass.
  if(row.platform==='chatgpt'&&m.capture?.dom_rescue===true)blocked.push('DOM rescue, verify original history');
  if(row.platform==='chatglm'){
    const records=read('chatglm-export-data')?.messages;
    if(!m.source?.title||/^(?:未命名对话|ChatGLM · )/.test(m.source.title))review.push('GLM title not confirmed');
    if(m.capture?.strategy==='dom_only_top_stability'||!Array.isArray(records)||!records.length||
       (m.capture?.strategy==='group_stream'
         ?m.counts?.api_messages!==records.length||records.length!==new Set(records.map(r=>r.group_message?.message_id)).size
         :m.counts?.api_pairs!==new Set(records.map(r=>r.pair_id)).size)||
       m.capture_diagnostics?.entries?.some(e=>/历史分页未能完整确认/.test(e.message||e.detail||'')))
      blocked.push('ChatGLM history not confirmed');
  }
  try{
    const u=new URL(m.source_url||m.source?.url),v=new URL(row.url);
    if(u.origin!==v.origin||u.pathname!==v.pathname)blocked.push('source path');
    for(const k of ['rid','branch'])if(v.searchParams.has(k)&&v.searchParams.get(k)!==u.searchParams.get(k))review.push('check active branch');
  }catch{blocked.push('source identity')}
  let body=html.split('<body',2)[1]?.split('<script',1)[0]||'';
  if(row.platform==='chatgpt'&&html.includes('\uE000OSIS_MEMORY_SOURCE_PENDING\uE001'))blocked.push('unresolved native reference');
  // GPT Tree creates its articles on open. Follow the current turn ancestry
  // only; a complete sibling is not evidence that the active branch is OK.
  if(row.platform==='chatgpt'&&target.profile==='all-branches'){
    const d=read('chatgpt-export-data');
    if(d?.rendered_nodes){
      const records=read('chatgpt-intelligent-ui-data')?.records;
      for(const r of Object.values(records||{})){
        const meta=r.raw?.metadata;
        if(!meta?.model_dil_v2&&meta?.content_references?.some(x=>x?.type==='dil'&&x.name==='suggest_automation')
          &&!d.rendered_nodes[r.message_id]?.includes('data-osis-suggestion='))review.push('check task suggestion owner');
      }
    }
    if(d?.turns&&d?.rendered_turns&&d.current_turn){
      // A default-leaf inspection cannot see a duplicated answer in a
      // different branch. Compare only adjacent, directly related finals.
      for(const [key,turn] of Object.entries(d.turns)){
        let previous;
        const html=d.rendered_turns[key]||'';
        for(const id of turn.node_ids||[]){
          const items=d.items_by_node?.[id], entry=items?.at(-1);
          const x=entry?.kind==='merged_duplicate'?entry.original_items?.[0]:entry;
          if(x?.kind!=='assistant'||x.assistant_origin?.channel!=='final'||
             !items.slice(0,-1).every(s=>s.kind==='tool'&&s.presentation==='source_summary'&&s.source_owner_id===x.message_id&&s.message_id===x.message_id)||
             x.presentation||x.analysis_refs?.length||!x.parts?.length||!x.parts.every(p=>p.type==='md'&&p.text?.trim())){
            previous=null;continue;
          }
          const y=items.length===1&&previous;previous=x;
          if(!y||d.nodes?.[id]?.parent!==y.node_id||x.model!==y.model||x.content_type!==y.content_type||
             !Number.isFinite(x.created_at)||!Number.isFinite(y.created_at)||Math.abs(x.created_at-y.created_at)>30||
             !['parts','assistant_origin','sources'].every(k=>JSON.stringify(x[k]??null)===JSON.stringify(y[k]??null)))continue;
          const articles=[x,y].filter(r=>html.includes('class="message assistant" data-message-id="'+r.message_id+'"'));
          if(articles.length>1)review.push('duplicate final on branch '+key);
          if((x.memory_sources?.length||y.memory_sources?.length)&&!html.includes('class="message-sources memory-sources"'))
            review.push('merged answer missing memory on '+key);
          if((x.file_citations?.length||y.file_citations?.length)&&!html.includes('文件库引用（'))
            review.push('merged answer missing file citation on '+key);
        }
      }
      const seen=new Set(),parts=[];
      for(let id=d.current_turn;id;id=d.turns[id].parent){
        if(seen.has(id)||!d.turns[id]||typeof d.rendered_turns[id]!=='string'){blocked.push('turn ancestry');break}
        seen.add(id);parts.push(d.rendered_turns[id]);
      }
      body=parts.reverse().join('');
    }
  }
  const count=re=>[...body.matchAll(re)].length;
  counts.messages=m.counts?.messages??m.counts?.current_path_nodes??m.counts?.nodes;
  if(Number.isInteger(m.counts?.tool_items))counts.tools=m.counts.tool_items;
  counts.articles=count(/<article\b/g);
  // Hash ordered owner identities only when the page actually exposes
  // them. A missing fingerprint is not a claim of equal content.
  const owners=[...body.matchAll(/<article\b[^>]*?\bdata-(?:message|node|turn)-id="([^"]+)"/g)].map(m=>m[1]);
  if(owners.length)counts.owner_order_sha256=createHash('sha256').update(JSON.stringify(owners)).digest('hex');
  counts.images=count(/<img\b[^>]*\bsrc="data:image\//g);
  // math-inline / math-display may wrap a real MathML element.
  counts.math=count(/<math(?=[\s/>])/gi);
  counts.native=count(/class="osis-mermaid-card" data-osis-mermaid-render="captured"/g);
  if(!counts.messages||!counts.articles)review.push('check message inventory');
  if(!body.trim()||!html.trimEnd().endsWith('</html>'))blocked.push('truncated');
  const requireMin=(v,min,name)=>{if(!(v>=min))review.push(name+' < '+min)};
  // A cheap missing-source test, not a decoder. Do not materialize all the
  // repeated image data in a 200 MB archive for a weekly spot check.
  let declared;
  function imageSource(src){
    if(!/^data:image\/[^,]+,/i.test(src||''))return false;
    const value=src.slice(src.indexOf(',')+1),ref=/^~cgB(\d+)~$/.exec(value);
    if(!ref)return value.length>0;
    declared??=new Set([...html.matchAll(/(?:data-cloudig-b(\d+)="(?:src|href)"|~cgB(\d+)=~[A-Za-z0-9+/])/g)].map(m=>m[1]||m[2]));
    return declared.has(ref[1]);
  }
  const graphData=row.platform==='claude'?read('claude-export-data'):null;
  if(row.platform==='claude'){
    if(!graphData)blocked.push('Claude unreadable payload');
    else blocked.push(...checkClaudeDeliveries(graphData,body));
    if(graphData&&row.id!=='cl-cowork'&&!graphData.scope){
      const trace=checkClaudeSegments(graphData,body);
      counts.multiText=trace.checked;
      review.push(...trace.issues);
      const images=checkClaudeToolImages(graphData,body,target.profile==='light');
      counts.toolImages=images.count;
      review.push(...images.issues);
      if(row.id==='cl-chart')requireMin(images.count,3,'tool image occurrences');
      review.push(...checkClaudeSkillSeek(graphData,m.capture?.dom_enrichment));
      if(row.id==='cl-chart')review.push(...checkSkillReceipts(graphData,body,'claude',target.profile==='light'));
    }
    if(graphData&&['cl-format','cl-chart'].includes(row.id)){
      const {live,issues}=checkClaudeGalleries(graphData,body);
      review.push(...issues);
      if(row.id==='cl-chart'&&!body.includes('native-card-columns place-list'))review.push('Claude place list layout');
      if(row.id==='cl-format'&&count(/class="map-open"/g)<2)review.push('Claude map expansion');
      for(const kind of row.id==='cl-format'?['search','recipe','featured_card','product_carousel','places_map']:['places_list']){
        if(!live.has(kind))review.push('verify live Claude gallery: '+kind);
      }
    }
  }
  const vectors=()=>{
    const pool=new Map([...body.matchAll(/<img\b[^>]*data-resource-key="([^"]+)"[^>]*src="(data:image\/svg\+xml;base64,[^"]+)"/g)].map(m=>[m[1],m[2]]));
    return (graphData?.resources||[]).filter(x=>{
      if(x.kind!=='diagram-svg')return false;
      const url=x.data_ref?graphData.resource_data?.[x.data_ref]:x.data_url||pool.get(x.key);
      if(typeof url!=='string'||!url.startsWith('data:image/svg+xml;base64,'))return false;
      const raw=Buffer.from(url.slice(url.indexOf(',')+1),'base64');
      return raw.length===(x.raw?.bytes??x.source_bytes)&&raw.includes('<svg')&&raw.includes('</svg>');
    });
  };
  if(row.platform==='mistral'&&m.capture_diagnostics?.entries?.some(e=>e.code==='capture-dom-unavailable'))review.push('Work page not ready');
  if(row.platform==='mistral'&&body.includes('gen-image://')){
    const articles=new Map([...body.matchAll(/<article\b[^>]*data-message-id="([^"]+)" data-message-version="(\d+)"[^>]*>([^]*?)<\/article>/g)].map(([,id,v,h])=>[id+'::'+v,h]));
    for(const msg of read('mistral-work-data')?.messages||[]){
      const chunks=msg.contentChunks||[],text=articles.get(msg.id+'::'+(msg.version||0));
      for(const [index,c] of chunks.entries()){
        const uri=c.meta?.uri;
        if(!text||c.type!=='image_url'||!uri?.startsWith('gen-image://'))continue;
        const owner=chunks.findIndex(x=>x.type==='text'&&x._context?.type!=='reasoning'&&
          x.text?.replace(/^`{3}[^]*?^`{3}|`[^`]*`/gm,'').includes(']('+uri+')'));
        if(owner<0)continue;
        const part=text.split('data-osis-chunk-index="'+owner+'"')[1]?.split('data-osis-chunk-index="')[0]||'';
        const image=part.split('data-osis-image-chunk="'+index+'"')[1]?.split('</span>')[0];
        if(!image?.includes('<img ')||!image.includes('data-osis-native-uri="'+uri+'"')||
          text.includes('data-osis-chunk-index="'+index+'"'))review.push('generated image outside its text reference');
      }
    }
  }
  if(row.platform==='mistral'&&row.id!=='mis-code'){
    const data=read('mistral-work-data'),articles=new Map([...body.matchAll(/<article\b[^>]*data-message-id="([^"]+)" data-message-version="(\d+)"[^>]*>([^]*?)<\/article>/g)].map(([,id,v,h])=>[id+'::'+v,h]));
    let need=0,got=0;
    for(const msg of data?.messages||[]){
      if(msg.role!=='assistant')continue;
      const article=articles.get(msg.id+'::'+(msg.version||0))||'';
      for(const [i,c]of (msg.contentChunks||[]).entries()){
        if(c._context?.type==='reasoning'||!['text','canva'].includes(c.type))continue;
        const part=article.split('data-osis-chunk-index="'+i+'"')[1]?.split('data-osis-chunk-index="')[0]||'';
        const asset=c.type==='canva'&&data.canvases?.find(x=>x.key===c.id+'::'+(c.version||0)&&x.type==='text/markdown');
        if(c.type==='canva'&&!asset)continue;
        const scope=asset?part.split('data-osis-canvas-id="'+c.id+'" data-osis-canvas-version="'+(c.version||0)+'"')[1]?.split('class="osis-work-files"')[0]:part;
        const [n,r]=checkDiagramSlots(asset?asset.source:c.text,scope);
        need+=n;got+=r;
        if(n>r)review.push((asset?'Canvas':'Answer')+' diagram/source in owning slot '+r+'/'+n);
      }
    }
    counts.expectedDiagrams=need;counts.renderedDiagrams=got;
  }
  if(row.id==='mis-format'||row.id==='mis-slides'){
    for(const item of m.artifacts||[]){
      if(item.kind!=='image')continue;
      if(!/^embedded-/.test(item.status||''))review.push('Mistral image bytes');
      const id=item.message_id||item.message_key?.split('::')[0],v=item.message_key?.split('::')[1];
      const art=id?body.split('data-message-id="'+id+'"').slice(1).find(x=>!v||x.startsWith(' data-message-version="'+v+'"'))?.split('</article>')[0]:'';
      if(!art||!(item.resource_key?art.includes('<img ')&&art.includes('data-osis-resource-key="'+item.resource_key+'"'):/<img\b[^>]*src="data:image\/(?!svg)/.test(art)))review.push('Mistral image placement');
    }
    const articles=new Map([...body.matchAll(/<article\b[^>]*data-message-id="([^"]+)" data-message-version="(\d+)"[^>]*>([^]*?)<\/article>/g)].map(([,id,v,h])=>[id+'::'+v,h]));
    const messages=new Map((read('mistral-export-data')?.messages||[]).map(x=>[x.id+'::'+x.version,x]));
    let required=0;
    for(const msg of read('mistral-work-data')?.messages||[]){
      const h=articles.get(msg.id+'::'+(msg.version||0))||'';
      for(const [i,c] of (msg.contentChunks||[]).entries()){
        if(c.type==='draft_canva'&&c.draftId&&c.content?.trim?.()&&!h.includes('data-osis-draft-id="'+c.draftId+'"'))review.push('draft in owning branch');
        if(['web_search','news_search'].includes(c.name)&&Array.isArray(c.publicResult?.results)){
          const tool=messages.get(msg.id+'::'+(msg.version||0))?.tools?.find(t=>t.id===c.id);
          if(tool?.results?.length!==c.publicResult.results.filter(s=>s?.url||s?.href).length)review.push('search candidates in owning tool');
        }
        if(c.type==='afp_search_result'&&c.meta?.uri&&msg.contentChunks.some(x=>x.type==='text'&&x._context?.type!=='reasoning'&&x.text?.includes(']('+c.meta.uri+')'))){
          const marker=h.split('data-osis-native-uri="'+c.meta.uri+'"')[1]?.split('</span>',1)[0];
          if(!marker?.includes('class="osis-cite"')||!h.includes('class="osis-cite-detail"'))review.push('inline AFP disclosure');
        }
        if(msg.role!=='assistant'||c.type!=='text'||c._context?.type==='reasoning')continue;
        const expected=[...String(c.text||'').matchAll(/^```[ \t]*svg\s*\n([\s\S]*?)^```/gmi)].map(m=>m[1].trim().replace(/\r/g,''));
        if(!expected.length)continue;
        required+=expected.length;
        const part=h.split('data-osis-chunk-index="'+i+'"')[1]?.split('data-osis-chunk-index="')[0]||'';
        const cards=part.split('data-osis-diagram-kind="svg"').slice(1).map(x=>x.split('</section>')[0]);
        let cursor=0;
        if(expected.some(s=>{
          while(cursor<cards.length){const k=cursor++;
            const text=cards[k].match(/data-osis-mermaid-panel="source"[^>]*><code>([^]*?)<\/code>/)?.[1];
                    if(text?.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').trim()===s&&/(?:<svg\b|<img\b[^>]*src="data:image\/svg\+xml[;,])/.test(cards[k]))return false;
          }
          return true;
        }))review.push('SVG image/source in owning chunk');
      }
    }
    requireMin(required,row.id==='mis-format'?2:1,'answer SVG');
  }
  switch(row.id) {
    case 'glm-room':case 'glm-loop':{
      const d=read('chatglm-export-data'),room=d?.room,rows=d?.messages||[];
      if(!room?.group?.id||room.group.id!==m.source.conversation_id||!rows.length||
        rows.some(r=>!r.sender||!r.group_message?.message_id||
          (r.sender.role==='system'?r.role!=='system':!room.members.some(x=>x.identity_id===r.sender.id))))blocked.push('GLM room identity');
      const loop=row.id==='glm-loop';
      requireMin(rows.length,loop?5:8,'GLM room rows');
      requireMin(room?.members?.length,loop?3:4,'GLM members');
      if(loop){
        if(!room?.plan?.task_goal||!room.plan.task_info||!room.plan.task_status||!body.includes('<table'))review.push('GLM task plan');
      }else{
        const people=new Set(rows.filter(x=>x.role==='assistant').map(x=>x.sender?.id));
        const csv=rows.flatMap(x=>x.attachments||[]).find(x=>x.extension==='csv');
        if(people.size<3||!csv||target.profile==='full'&&!csv.embedded_size||!rows.some(x=>x.group_message?.mentions?.length))review.push('GLM mentions and delivery');
      }
      break;
    }
    case 'glm-video':{
      const d=read('chatglm-export-data'),v=d?.video?.item,msg=d?.messages||[];
      if(!v?.id||v.status!=='finished'||v.id!==m.source.conversation_id||msg.length!==2||
        msg.some(x=>x.pair_id!==v.id)||!v.input?.prompt||msg[0].content_markdown!==v.input.prompt)blocked.push('GLM selected video');
      const video=msg[1]?.attachments?.find(a=>a.extension==='mp4');
      if(!video||!m.counts?.images||(target.profile==='full'?(!video.embedded_size||!body.includes('<video ')):video.embedded_size))review.push('GLM video media');
      break;
    }
    case 'glm-project':{
      const d=read('chatglm-export-data'),docs=d?.messages?.flatMap(x=>x.attachments||[])||[];
      const svg=docs.find(a=>a.extension==='svg');
      if(!d?.project?.project_id||!d.project.title||!['directory','output'].every(origin=>docs.some(a=>a.origin===origin&&a.source_html))||
        !docs.some(a=>a.origin==='directory'&&a.extension==='md')||!body.includes('data-glm-play')||!svg||
        (target.profile==='full'?docs.some(a=>!a.embedded_size||a.embedded_size!==Number(a.size)):!svg.source_svg))review.push('GLM project sources');
      break;
    }
    case 'glm-solo':{
      const data=read('chatglm-export-data'),rows=data?.messages||[], first=rows[0],a=data?.partner;
      const aid=/\/chat\/([a-f0-9]{24})\//i.exec(row.url)?.[1];
      if(!aid||a?.id!==aid||a.source!=='claw_agent/detail'||!a.name||!a.portrait?.startsWith('data:image/')||
         !a.identity_md||!a.soul_md||!a.user_md||!body.includes('glm-profile')||
         rows.some(x=>x.role==='assistant'&&(x.partner_id!==aid||data.pair_origins?.[x.pair_id]?.agent_id!==aid)))review.push('GLM partner identity');
      const extra=rows.filter(x=>x.insertion);
      requireMin(extra.length,1,'GLM follow-up');
      for(const x of extra){
        const ref=x.insertion,owner=rows.find(y=>y.id===ref.owner_id),e=owner?.activity?.events?.[ref.event_index];
        if(x.role!=='user'||owner?.pair_id!==x.pair_id||e?.type!=='add_input'||e.role!=='user'||e.user_message_id!==x.id||
           e.raw?.add_input?.add_id!==ref.add_id||!body.includes('data-message-id="'+x.id+'"'))review.push('GLM follow-up owner');
      }
      requireMin(a?.memory_reads?.length||0,2,'GLM partner memory readbacks');
      for(const ref of a?.memory_reads||[]){
        const e=rows.find(x=>x.id===ref.message_id&&x.partner_id===aid)?.activity?.events?.[ref.event_index];
        if(!e?.result||e.call_id!==ref.call_id||e.type!=='tool_result')review.push('GLM memory receipt');
      }
      if(!first?.activity?.is_greeting||first.role!=='assistant'||first.parent_id)review.push('GLM greeting');
      if(rows.some(r=>r.role==='user'&&!r.content_markdown?.trim()&&!r.attachments?.length))review.push('GLM empty user');
      if(rows.some(r=>r.parent_id&&!rows.some(p=>p.id===r.parent_id)))review.push('GLM missing parent');
      const docs=rows.flatMap(x=>x.attachments||[]).filter(x=>x.origin==='directory');
      if(!['pptx','mp4','png','jpg','json'].every(ext=>docs.some(x=>x.extension===ext))||docs.length<7)review.push('GLM solo directory');
      if(target.profile==='full'&&(docs.some(a=>!a.embedded_size||Number(a.size)!==a.embedded_size)||!body.includes('<video ')))review.push('GLM solo originals');
      break;
    }
    case 'glm-talk':
    case 'glm-task':{
      const d=read('chatglm-export-data'),rows=d?.messages?.filter(x=>x.role==='assistant')||[];
      const events=rows.flatMap(r=>r.activity?.events||[]);
      if(!rows.length||rows.some(r=>!d.pair_times?.[r.pair_id]||!d.pair_origins?.[r.pair_id]?.message_id||!r.model))review.push('GLM pair metadata');
      for(const r of rows){
        const es=r.activity?.events||[];
        if(es.some(e=>e.type==='tool_result'&&e.call_id&&(!Object.hasOwn(e,'result')||
           es[e.call_event]?.type!=='tool_calls'||es[e.call_event].call_id!==e.call_id||es[e.call_event].tool!==e.tool)))review.push('GLM tool ownership');
      }
      counts.calls=events.filter(e=>e.type==='tool_calls').length;
      counts.returns=events.filter(e=>e.type==='tool_result').length;
      if(row.id==='glm-talk'){
        requireMin(rows.length,16,'GLM answers');
        requireMin(counts.calls,34,'GLM calls');requireMin(counts.returns,34,'GLM results');
        requireMin(m.counts?.images,9,'GLM photos/diagrams');
        requireMin(m.features?.mermaid_nodes,4,'GLM diagrams');
        requireMin(new Set(rows.map(r=>r.model)).size,2,'GLM model switch');
        if(!body.includes('glm-fn-')||!body.includes('$0.435/$0.87'))review.push('GLM footnote or price');
      }else{
        const files=rows.flatMap(r=>r.attachments||[]);
        const projects=files.filter(f=>f.target_type==='frontend_project'&&f.source_html);
        requireMin(new Set(projects.map(f=>f.id)).size,2,'GLM project files');
        requireMin(new Set(projects.map(f=>f.version)).size,2,'GLM project revisions');
        requireMin(events.filter(e=>e.widget?.content).length,2,'GLM widgets');
        requireMin(events.filter(e=>e.todos?.length).length,7,'GLM plan revisions');
        requireMin(rows.length,9,'GLM answers');
        requireMin(counts.calls,163,'GLM calls');requireMin(counts.returns,163,'GLM results');
        requireMin(m.counts?.images,22,'GLM images');requireMin(m.counts?.sources,8,'GLM sources');
        requireMin(files.length,20,'GLM deliveries');
        const combined=rows.some(r=>{
          const docs=r.attachments||[],dir=docs.filter(a=>a.origin==='directory');
          return docs.some(a=>a.origin==='output'&&a.source_html)&&docs.some(a=>a.extension==='svg'&&(a.source_svg||a.embedded_size))&&
            ['html','md','pptx','png'].every(ext=>dir.some(a=>a.extension===ext))&&dir.some(a=>a.source_html);
        });
        if(!combined)review.push('GLM combined delivery owner');
        if(!['mp4','wav'].every(x=>files.some(a=>a.extension===x))||
          target.profile==='full'&&(!body.includes('<video ')||!body.includes('<audio ')))review.push('GLM media');
        const dir=files.filter(x=>x.origin==='directory');
        requireMin(dir.length,2,'GLM directory contents');
        if(!dir.some(x=>x.extension==='csv')||!dir.some(x=>x.extension==='md'))review.push('GLM directory originals');
        if(target.profile==='full'&&files.some(x=>!x.embedded_size||x.size&&x.embedded_size!==Number(x.size)))review.push('GLM original bytes');
        if((body.match(/data-glm-play/g)||[]).length<4)review.push('GLM offline controls');
      }
      break;
    }
    case 'muse-main':case 'muse-fresh':case 'muse-fork':{
      const data=read('muse-export-data');
      if(!data||data.profile!==target.profile||!m.capture?.history_complete){blocked.push('Muse history');break}
      const {messages,activities,system_events:events,resources,blobs}=data;
      if(![messages,activities,events,resources,data.spaces,data.schedules].every(Array.isArray)||!blobs){blocked.push('Muse payload shape');break}
      counts.images=resources.filter(r=>r.visual&&r.blob_id&&blobs[r.blob_id]).length;
      counts.actions=activities.flatMap(a=>a.details?.goal_actions||[]).length;
      counts.system=events.length;
      counts.originals=resources.filter(r=>r.blob_id&&r.stored_bytes===r.source_size&&!r.variant).length;
      if(messages.some(x=>x.origin!=='history')||!data.agent_id)review.push('verify Muse history authority');
      const profile=data.agent_profile;
      if(!data.agent_id||profile?.agent_id!==data.agent_id||typeof profile.name!=='string'||!profile.name.trim()||
        typeof profile.has_custom_name!=='boolean')review.push('Muse companion profile');
      if(data.conversation_id!==m.conversation_id||data.title!==m.title||
        (data.route==='main'&&profile&&data.title!==profile.name)||
        activities.some(a=>a.details?.activity_thread_agent_id&&a.details.activity_thread_agent_id!==data.agent_id))
        review.push('Muse root or title mismatch');
      if(!data.appearance?.user?.bg||!data.appearance?.agent?.bg)review.push('Muse bubble palette');
      const responded=messages.filter(r=>r.event?.reaction_emoji);
      if(responded.some(r=>!r.reaction_evidence?.some(a=>a.emoji===r.event.reaction_emoji&&a.basis&&['agent','viewer'].includes(a.actor_kind))))review.push('Muse reactor evidence');
      const [min,groups,steps,system,agents,tools]=({'muse-main':[120,44,179,14,3,23],'muse-fresh':[54,11,90,1,4,29],'muse-fork':[63,5,282,9,11,198]})[row.id];
      counts.agents=counts.agentTools=counts.delegatedSteps=0;
      for(const a of activities){
        const actions=a.details?.goal_actions||[],started=actions.filter(x=>x.kind==="subagent_started");
        if(!started.length)continue;
        const ids=new Set(started.map(x=>x.agent_id));
        counts.agents+=ids.size;
        counts.delegatedSteps+=actions.length;
        counts.agentTools+=actions.filter(x=>ids.has(x.agent_id)&&x.kind==="tool_call"&&x.report).length;
        if(!actions.every(x=>!x.agent_depth||ids.has(x.agent_id))||
          started.some(x=>!x.agent_id||!actions.some(y=>y.agent_id===x.agent_id&&y.kind==="subagent_finished"&&y.report)))review.push("check Muse agent lifecycle");
      }
      requireMin(counts.agents,agents,'Muse agent identities');
      requireMin(counts.agentTools,tools,'Muse agent tool reports');
      if(count(/<details class="delegate" data-agent=/g)!==counts.agents||
         count(/<details class="step" data-order=/g)!==counts.delegatedSteps)review.push('Muse grouped reading copy');
      requireMin(messages.length,min,'history before viewport');
      requireMin(activities.length,groups,'activity groups');
      requireMin(events.length,system,'system events');
      requireMin(activities.flatMap(a=>a.details?.goal_actions||[]).filter(x=>x?.report).length,steps,'action reports');
      if(resources.some(r=>r.status==='omitted'||r.blob_id&&!blobs[r.blob_id]||!r.blob_id&&target.profile==='full'))review.push('Muse offline resources');
      if(row.id==='muse-fresh'){
        const diagram=resources.find(r=>r.kind==='mermaid'&&r.definition_sha256&&r.blob_id===r.source_sha256&&blobs[r.blob_id]);
        if(!diagram||!body.includes('data-resource="'+diagram.id+'"'))review.push('native Mermaid with definition');
        if(!messages.some(m=>m.event.payload?.state?.data?.count===2))review.push('saved interaction');
        if(!resources.some(r=>r.kind==='map'&&r.blob_id&&r.camera?.pins?.some(p=>p.native)))review.push('native map with places');
      }
      if(row.id==='muse-main'&&!resources.some(r=>r.kind==='avatar'&&r.blob_id))review.push('avatar video');
      if(row.id==='muse-main'&&!resources.some(r=>r.kind==='tool_file'&&r.actions?.length&&blobs[r.blob_id]&&body.includes('data-blob="'+r.blob_id+'"')))review.push('Muse linked tool file');
      if(row.id==='muse-fork'){
        verifyMuseProjects(data,body,target.profile==='full',counts,review);
        if(target.profile==='full'){
          const video=resources.filter(r=>r.kind==='video'&&r.path);
          const pair=video.find(r=>video.some(t=>t.path===r.path&&t.owner!==r.owner&&t.transfer_id!=null&&t.transfer_id===r.transfer_id&&t.blob_id&&t.blob_id===r.blob_id));
          if(!pair)review.push('verify video aliases and bytes');
        }
        const docs=resources.filter(r=>r.kind==='file');
        if(docs.some(d=>!resources.some(r=>r.owner===d.owner&&r.slot===d.slot+'.icon'&&r.blob_id)))review.push('file card icons');
        if(docs.some(d=>/\.(pdf|pptx?|xlsx?|docx?|csv)$/i.test(d.path||'')&&
          !resources.some(r=>r.kind==='preview'&&r.blob_id&&blobs[r.blob_id]&&r.path===d.path&&
            (r.id===d.coverRef||r.owner===d.owner&&r.slot===d.slot+'.preview'))))review.push('file card previews');
        requireMin(data.spaces.filter(s=>s.html).length,2,'work source');
        requireMin(data.spaces.flatMap(s=>s.assets).length,6,'work dependencies');
        const tasks=data.schedules||[];
        requireMin(tasks.length,2,'scheduled tasks');
        counts.emptyHistory=tasks.filter(x=>!x.runs?.length&&x.run_history==='empty').length;
        for(const x of tasks)if(!x.runs?.length){
          if(x.run_history!=='empty')review.push('task history missing or unreadable');
          else if(!x.definitions?.some(f=>!f.archived&&f.at&&f.source&&Buffer.byteLength(f.source)===f.size&&f.source.includes(x.id))||
                  !body.includes('原站未返回执行记录'))review.push('task source or disclosure missing');
        }
        if(/1970[\/-]1[\/-]/.test(body))review.push('task time');
      }
      break;
    }
    case 'gpt-visualize':{
      const u=read('chatgpt-intelligent-ui-data');
      let works=0,wide=0,charts=0,images=0;
      for(const r of Object.values(u?.records||{})){
        const list=r.raw?.metadata?.content_references||[];
        for(const [i,ref] of list.entries()){
          if(ref.name==='visualize'&&ref.category==='app_block'){
            if(!ref.data?.content||!r.visualize?.[i])review.push('work source/owner');
            else {works++;if(r.visualize[i].wide)wide++}
          }
          for(const id of r.reference_assets?.[i]||[]){
            const item=u.resources?.[id];
            if(ref.data?.widget_type==='charts_widget_v2'){
              if(item?.src?.startsWith('data:image/svg+xml'))charts++;
            }else if(imageSource(item?.src||u.resources?.[item?.alias_of]?.src))images++;
          }
        }
      }
      Object.assign(counts,{works,wide,charts,images});
      requireMin(works,26,'work sources');requireMin(wide,8,'wide works');
      requireMin(charts,6,'chart snapshots');requireMin(images,22,'gallery slots');
      requireMin(counts.native,5,'native diagrams');
      requireMin(count(/data-viz="/g),works,'work cards');
      // This fixture publishes both a direct Library delivery and the same
      // object on a linked page. A green resource counter alone missed it.
      const chat=read('chatgpt-export-data'),pages=read('chatgpt-space-page-files')?.pages||[];
      review.push(...checkSkillReceipts(chat,body,'chatgpt',target.profile==='light'));
      const list=chat?.items||Object.values(chat?.items_by_node||{}).flat();
      const actions=list.flatMap(x=>x.activity_group?.items||[]);
      const trails=list.filter(x=>x.tool_activity?.browser_screenshots?.length);
      const steps=trails.flatMap(x=>x.tool_activity.browser_screenshots);
      requireMin(steps.length,16,'browser history');
      requireMin(count(/data-work-action="/g),16,'visible browser steps');
      requireMin(count(/data-osis-browser-complete/g),2,'browser completion');
      const groups=new Map(list.filter(x=>x.activity_group).map(x=>[x.message_id,x.activity_group]));
      for(const x of trails){
        const t=x.tool_activity;
        if(!groups.get(t.group_message_id)?.items?.some(item=>item.id===t.group_step_id&&item.connectorId===t.invoked_resource?.connector_id))
          review.push('check activity association');
      }
      const screenshot=list.flatMap(x=>x.parts||[]).find(x=>x.name==='K01-IANA-example-domains.jpg');
      if(!screenshot||!body.includes('data-osis-inline-image=')||
        (target.profile==='light'?screenshot.availability!=='embedded_thumbnail':screenshot.embedded_size!==55730))review.push('check inline screenshot and bytes');
      const answers=new Map(list.filter(x=>x.kind==='assistant').map(x=>[x.message_id,x]));
      const pc=(chat?.native_evidence||[]).filter(x=>x.conversation_context_citation_metadata_status||x.context_source_stream);
      if(actions.some(x=>x.toolName==='personal_context.search')&&!pc.length)review.push('Personal Context evidence');
      for(const e of pc){
        const stream=e.context_source_stream, a=answers.get(e.message_id);
        if(e.conversation_context_citation_metadata_status==='seeded'&&!stream?.complete)review.push('Personal Context unfinished');
        if(!a)continue;
        const mem=a.memory_sources||[], files=a.file_citations||[];
        if(list.some(x=>x.message_id===a.message_id&&x.kind==='tool'&&x.file_citations?.length))
          review.push('Personal Context on tool copy');
        const mask=stream?.complete?stream.masks?.at(-1):e.pca_source_filter_mask;
        if(mask?.version!==1||!Array.isArray(mask.urls))continue;
        const candidates=e.conversation_context_citation_metadata;
        const raw=[...(Array.isArray(candidates)?candidates:candidates?.items||candidates?.citations||[]),...stream?.items||[]];
        const ids=new Set([...mem.map(x=>x.citation_uuid),...files.map(x=>x.reference?.citation_uuid||x.reference?.citation?.citation_uuid)]);
        for(const x of raw){
          const c=x?.citation||x,id=x?.citation_uuid||c?.citation_uuid;
          if(!id||x.deleted||c.deleted)continue;
          const group=({memory:'convos',files:'files',gmail:'gmail'})[c.category];
          if((x.retrieval_origin||c.retrieval_origin)==='pca'&&group&&mask.filtered_source_types?.includes(group)&&!mask.urls.includes(c.url)&&ids.has(id))
            review.push('Personal Context filtered candidate');
          if(c.conversation_context_type==='general_memory'&&!ids.has(id))review.push('Personal Context missing memory');
        }
      }
      for(const name of ['plugin_management','github','video_understanding','automations','pets','sites','chatgpt_space','library','personal_context','bio'])
        if(!actions.some(x=>x.toolName?.split('.')[0]===name))review.push('integration '+name);
      if(!Object.keys(u?.space_works||{}).length)review.push('independent page work');
      const replies=new Map([...body.matchAll(/<article\b[^>]*class="message assistant"[^>]*data-message-id="([^"]+)"[^>]*>([^]*?)<\/article>/g)].map(m=>[m[1],m[2]]));
      const article=owner=>replies.get(owner);
      for(const [id,work] of Object.entries(u?.space_works||{})){
        for(const owner of work.owners||[]){
          const text=article(owner);if(!text)continue;
          const a=text.indexOf('/'+work.page_id),b=text.indexOf('data-osis-ui-owner="'+id+'"');
          if(a<0||b<=a||/<(?:p|h[1-6]|table|ul|ol)\b/.test(text.slice(a,b)))review.push('Space work outside its link block');
        }
      }
      for(const part of list.flatMap(m=>m.parts||[])){
        if(!part.id?.startsWith('library:')||!part.library_file_id)continue;
        const text=article(part.message_id);if(!text)continue;
        const at=text.indexOf('file_id='+part.library_file_id);
        if(at<0||text.lastIndexOf('class="asset-placeholder"',at)<text.lastIndexOf('<p>',at)&&
            !/<\/p>\s*<div class="asset-placeholder"/.test(text.slice(at,at+1024).split('<p>')[0]))
          review.push('Library card outside its link block');
      }
      const sites=read('chatgpt-site-data');
      for(const site of sites?.projects||[]){
        if(!site.read_error||site.document||site.preview)continue;
        for(const ref of sites.messages||[]){
          if(ref.project_id!==site.project_id||ref.deployment_id)continue;
          const text=article(ref.message_id);
          if(text?.includes('data-project="'+site.project_id+'"')&&text.split('href="'+site.url+'"').length===2)
            review.push('unanchored Site rendered as delivery');
        }
      }
      const pdf=list.flatMap(x=>x.parts||[]).filter(p=>p.library_file_id&&!p.sandbox_path&&/\.pdf$/i.test(p.name));
      if(!pdf.length)review.push('direct Library link');
      else if(target.profile!=='light'&&!pdf.some(p=>{
        const f=p.resource_id?chat.resources?.[p.resource_id]:p,src=f?.src||'';
        // Tree stores the native identity on the message part and only
        // the byte payload on its resource, unlike the linear full file.
        return p.library_version?.file_id===p.file_id&&p.library_version?.library_file_id===p.library_file_id&&
          src.startsWith('data:')&&src.includes(';base64,JVBER')&&
          Buffer.from(src.slice(src.indexOf(',')+1),'base64').length===f.embedded_size&&
          pages.some(page=>page.files?.some(c=>c.file_id&&c.file_id===p.file_id&&c.size_bytes===f.embedded_size&&c.resource_id===f.id));
      }))review.push('linked PDF bytes or page identity');
      break;
    }
    case 'gpt-format':
      requireMin(counts.native,8,'native diagrams');
      if(counts.tools!=null)requireMin(counts.tools,({light:52,full:53,'all-branches':72})[target.profile],'historical tool rows');
      break;
    case 'gpt-ui':case 'gpt-math':{
      const payload=read('chatgpt-intelligent-ui-data'),records=Object.values(payload?.records||{});
      let missing=0,decorative=0;
      for(const [img,id] of body.matchAll(/<img\b[^>]*?data-osis-ui-resource="([^"]+)"[^>]*>/g)){
        const ref=payload?.resources?.[id],entry=ref?.alias_of?payload.resources[ref.alias_of]:ref;
        if(imageSource(entry?.src))continue;
        if(img.includes('data-osis-ui-decorative="true"'))decorative++;else missing++;
      }
      if(missing)review.push('UI image sources missing: '+missing);
      counts.missingDecorations=decorative;
      // Alternative encodings of one player are not separate missing clips.
      const players=new Set(),saved=new Set();
      for(const r of records)for(const m of r.media||[]){
        if(m.video_index==null&&!m.mime_type?.startsWith('video/'))continue;
        const slot=JSON.stringify([r.message_id,m.reference_index,m.video_index]);
        players.add(slot);
        for(const id of [m.resource_id,m.playback_resource_id]){
          const res=payload?.resources?.[id];
          if(id&&r.resource_ids?.includes(id)&&res?.source_url===m.source_url&&
             /^data:video\/[^,]+;base64,[A-Za-z0-9+/]{32}/.test(res.src||''))saved.add(slot);
        }
      }
      if(players.size){
        counts.videoPlayers=players.size;counts.offlineVideos=saved.size;
        if(saved.size<players.size)review.push('check offline app videos');
      }
      if(/data-osis-native-component="math"[^>]*>\s*(?:<p\b[^>]*>\s*)?[\[(]/.test(body))review.push('UI formula still shows placeholder');
      counts.interfaceRecords=records.length;
      // A plot can have every row and still expose escaped TeX in its legend.
      // Count only the formula slots in the reading copy, not source examples.
      const equations=[...body.matchAll(/<div class="osis-equation"[^>]*>([\s\S]*?)<\/div>/g)];
      if(equations.length){
        counts.graphEquations=equations.length;
        counts.graphMath=equations.filter(m=>/<math[\s>]/.test(m[1])&&!/<merror[\s>]/.test(m[1])).length;
        if(counts.graphEquations!==counts.graphMath)review.push('check function graph legend');
      }
      // A later mounted window can legitimately fill an earlier timeout.
      // Check the reading copy by owner as well as the final capture mode.
      const rendered=new Set([...body.matchAll(/<section\b[^>]*\bdata-osis-ui-owner="([^"]+)"/g)].map(m=>m[1]));
      // A placeholder can carry the exact formula but none of the usable
      // visualization. Count the per-reference state, not just painted owners.
      const lessons=records.filter(r=>rendered.has(r.message_id)).flatMap(r=>
        (r.raw?.metadata?.content_references||[]).flatMap((q,i)=>
          q.category==='learning_block'&&q.data?.widget_type==='learning_viz'&&q.data.encoded_initial_values?
            [r.placements?.some(p=>p.method==='learning_state'&&p.reference_index===i&&p.values)]:[]));
      if(lessons.length){
        counts.learningScenes=lessons.length;counts.learningStates=lessons.filter(Boolean).length;
        if(counts.learningStates!==lessons.length)review.push('check learning visualization: state missing');
      }
      // Equal resolution IDs are common across messages, as are shared logos
      // across several businesses. Check each destination within its own row.
      const destinations=records.filter(r=>rendered.has(r.message_id)).flatMap(r=>{
        const components=r.raw?.metadata?.model_dil_v2?.appData?.opGenui?.componentResults||{};
        const start=body.indexOf('data-osis-ui-owner="'+r.message_id+'"');
        const section=body.slice(start,body.indexOf('</article>',start));
        return Object.values(components).filter(x=>x.componentName==='PlacesMetadataBar'&&x.state?.provider_url).map(({state:s})=>{
          const href=s.provider_url.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll("'","&#39;");
          const row=[...section.matchAll(/<a data-cg-rating="[^"]*" href="([^"]+)"[^>]*>([^<]*)<img [^>]*data-osis-ui-resource="([^"]+)"/g)]
            .find(([,url,label])=>url===href&&label.includes(s.review_count_label||s.rating_label));
          return row&&r.resource_ids.includes(row[3])&&payload.resources[row[3]]?.src?.startsWith('data:image/');
        });
      });
      if(destinations.length){
        counts.placeSources=destinations.length;counts.placeSourcesSaved=destinations.filter(Boolean).length;
        if(counts.placeSourcesSaved<counts.placeSources)review.push('check rating sources');
      }
      const speech=records.filter(r=>rendered.has(r.message_id)).flatMap(r=>
        (r.raw?.metadata?.content_references||[]).flatMap((v,i)=>
          v.category==='language_learning_block'&&v.data?.intent==='pronunciation'?[r.pronunciations?.[i]]:[]));
      if(speech.length){
        counts.voices=speech.length;
        counts.savedVoices=speech.filter(id=>{
          const f=payload?.resources?.[id];
          return f?.embedded_size>0&&/^data:audio\//.test(f.src||'');
        }).length;
        if(counts.savedVoices<speech.length)review.push('missing pronunciation audio');
      }
      const late=records.filter(x=>x.capture?.native_window);
      const retained=x=>x.capture?.mode==='api_and_dom'&&rendered.has(x.message_id);
      counts.recovered=late.filter(retained).length;
      counts.unmounted=records.filter(x=>(x.capture?.native_window||x.capture?.native_expected)&&!retained(x)).length;
      if(!records.length)blocked.push('missing interface data');
      if(counts.unmounted)review.push('unmounted native UI');
      break;
    }
    case 'gpt-work':{
      const data=read('chatgpt-export-data');
      const agents=data?.subagent_cards||[];
      requireMin(agents.length,9,'subagents');
      counts.agentProfiles=agents.filter(a=>a.displayName&&a.icon_data?.startsWith('data:image/')).length;
      if(counts.agentProfiles!==agents.length)review.push('Work missing subagent name or icon');
      const site=read('chatgpt-site-data');
      if(!site?.projects?.length||site.projects.some(p=>!p.preview?.startsWith('data:image/')||
        !site.messages?.some(m=>m.project_id===p.project_id)||!body.includes('data-project="'+p.project_id+'"')))review.push('Work missing Site preview or owner');
      requireMin(count(/data-work-step=/g),137,'Work steps');
      if(target.profile!=='light'){
        // Files may now live on the original card. Count the resolved data and
        // actual download anchors, not the presence of an old list attribute.
        const files=(data?.items||Object.values(data?.items_by_node||{}).flat()).flatMap(x=>x.parts||[])
          .filter(p=>p.type==='attachment').map(p=>p.resource_id?data.resources?.[p.resource_id]||p:p);
        const space=files.filter(f=>f.retrieval_route==='space-page-file');
        const links=[...body.matchAll(/<a\b[^>]*\bdownload="([^"]+)"[^>]*>/gi)];
        const pages=read('chatgpt-space-page-files')?.pages||[];
        const entries=pages.flatMap(p=>(p.files||[]).map(c=>({c,page:p.page_id})));
        counts.spaceFiles=entries.length||space.length;
        const incomplete=entries.some(({c,page})=>{
          const f=c.resource_id?files.find(f=>f.id===c.resource_id):c;
          if(!f?.src?.startsWith('data:')||!c.size_bytes||Buffer.from(f.src.split(',')[1]||'','base64').length!==c.size_bytes)return true;
          return !links.some(a=>c.resource_id?
            (a[1]===f.name&&(a[0].includes('data-osis-resource-id="'+f.id+'"')||/href="data:[^,]+;base64,[A-Za-z0-9+/]/.test(a[0]))):
            (a[0].includes('data-space-file="'+c.file_id+'"')&&a[0].includes('data-space-page="'+page+'"')));
        });
        if(!counts.spaceFiles||incomplete||space.some(f=>!f.embedded_size||!f.src?.startsWith('data:')||
            !links.some(a=>a[1]===f.name&&(f.id&&a[0].includes('data-osis-resource-id="'+f.id+'"')||/href="data:[^,]+;base64,[A-Za-z0-9+/]/.test(a[0])))))review.push('check Space downloads');
        if(files.some(f=>f.availability==='metadata_only'))review.push('check historical attachment');
      }
      break;
    }
    case 'gpt-dots':{
      const d=read('chatgpt-export-data');
      const timeline=d?.dots_timeline,pet=timeline?.pet;
      if(timeline?.profile?.avatar_type==='codex-pet'&&(!pet?.width||!pet?.height||
          !pet.spritesheet||!body.includes('download="spritesheet.png"')||timeline.gaps?.includes('pet')))
        review.push('Dot partner artwork missing');
      // Ordinary room messages are independent of rich posts. One SVG in
      // some other article (even for the same text) cannot satisfy the fence.
      const plain=s=>s.replace(/&(?:amp|lt|gt|quot|#39|#x27|nbsp);/gi,x=>({
        '&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'",'&#x27;':"'",'&nbsp;':'\u00a0'
      })[x.toLowerCase()]);
      const articles=new Map([...body.matchAll(/<article\b[^>]*\bdata-message-id="([^"]+)"[^>]*>([^]*?)<\/article>/g)].map(m=>[plain(m[1]),m[2]]));
      let required=0;
      for(const it of d?.items||[]){
        const fences=(it.parts||[]).flatMap(p=>p.type==='code'?
          (/^mermaid$/i.test(p.language||p.lang)?[p.text]:[]):p.type==='md'?
          [...String(p.text||'').matchAll(/^```[ \t]*mermaid\b[^\n]*\n([^]*?)^```/gmi)].map(m=>m[1]):[]);
        if(!fences.length)continue;
        required+=fences.length;
        const cards=(articles.get(String(it.message_id))||'').split('class="osis-mermaid-card"').slice(1).map(c=>c.split('</section>')[0]);
        if(fences.some((code,i)=>{
          const card=cards[i]||'',src=card.match(/data-osis-mermaid-panel="source"[^>]*>\s*<pre[^>]*><code>([^]*?)<\/code>/)?.[1];
          return !card.startsWith(' data-osis-mermaid-render="captured"')||
            !/data-osis-mermaid-panel="diagram"[^>]*>\s*<svg\b[^]*?<(?:path|rect|polygon|circle|text|foreignObject)\b/i.test(card)||
            !card.includes('data-osis-mermaid-view="diagram"')||!card.includes('data-osis-mermaid-view="source"')||
            plain(src||'').replace(/\r/g,'').trim()!==String(code).replace(/\r/g,'').trim();
        }))review.push('Dot Mermaid graphic/source in owning message');
      }
      counts.dotMermaid=required;
      if(d?.items?.length&&!required)review.push('Dot Mermaid fixture missing');
      const ui=read('chatgpt-intelligent-ui-data'),posts=Object.values(ui?.records||{}).filter(r=>r.dot_owner);
      counts.dotPosts=posts.length;
      const rendered=new Set([...body.matchAll(/<section\b[^>]*\bdata-osis-ui-owner="([^"]+)"/g)].map(m=>m[1]));
      const missing=posts.filter(r=>r.capture?.mode!=='api_and_dom'||!rendered.has(r.message_id));
      if(missing.length)review.push('Dot post without native paint: '+missing.length);
      const switches=[...body.matchAll(/<select\b[^>]*\bdata-routes="[^"]*"[^>]*>(.*?)<\/select><figure class="cg-geo">([\s\S]*?)<\/figure>/g)];
      for(const r of posts){
        const refs=r.raw?.metadata?.content_references||[];
        for(const [i,q] of refs.entries())if(q?.category==='map'&&q.data?.points?.length){
          const p=r.placements?.find(x=>x.method==='owner_scoped_map'&&x.reference_index===i);
          if(!p||p.pins?.length!==q.data.points.length||!p.pins?.some(Boolean)||!body.includes('class="cg-geo"'))review.push('Dot map location overlay');
          const routes=q.data.groups?.filter(g=>g.route?.geometry?.coordinates?.length);
          if(routes?.length>1){
            const view=p?.route_view;
            const found=switches.findIndex(([,options,figure])=>view&&figure.includes('data-osis-ui-resource="'+view.base_id+'"')&&
              options.split('<option').length===routes.length+2&&figure.split('<polyline').length===routes.length+1);
            if(found<0||!imageSource(ui.resources?.[view.base_id]?.src)||view.paths?.length!==routes.length||
              routes.some((g,j)=>g.route.geometry.coordinates.length!==view.paths[j]?.points?.length))review.push('Dot grouped route switch missing');
            if(found>=0)switches.splice(found,1);
          }
        }
        if(!refs.some(x=>x.category==='map')||!/<MapWidget\w*\b/.test(String(r.raw?.content?.parts?.[0]||'').split('</excerpt>')[0]))continue;
        if(!r.placements?.some(p=>p.method==='owner_scoped_map'&&refs[p.reference_index]?.category==='map'&&imageSource(ui.resources?.[p.resource_id]?.src))){
          review.push('Dot inline map missing');break;
        }
      }
      const refs=d?.dots_files?.filter(x=>x.attachment?.type==='thread')||[];
      const owners=new Map(d?.items?.map(x=>[x.message_id,x.parts]));
      if(!refs.length||refs.some(t=>!owners.get(t.message_id)?.some(p=>p.thread_id===t.attachment.thread_id)))review.push('thread owner');
      const pictures=d?.items?.flatMap(x=>x.parts||[]).filter(p=>p.type==='img')||[];
      counts.embeddedPictures=pictures.filter(p=>imageSource(p.src)&&p.source_size>0&&/^embedded_/.test(p.availability)).length;
      requireMin(counts.embeddedPictures,Math.max(3,pictures.length),'room images');
      if(target.profile!=='light'&&d?.items?.some(m=>m.parts?.some(x=>x.type==='attachment'&&(!x.src||!x.embedded_size))))review.push('check Dots file');
      break;
    }
    case 'cl-schedule':{
      requireMin(count(/class="schedule-card[ "]/g),16,'schedule cards');
      if(graphData?.messages?.some(m=>m.blocks?.some(x=>x.type==='thinking'&&x.raw?._osis_dom_turn_status&&!x.seconds&&x.summaries?.length)))review.push('verify activity type');
      break;
    }
    case 'ds-format':requireMin(counts.native,5,'native diagrams');break;
    case 'ds-program':requireMin(counts.native,2,'thought + body diagrams');break;
    case 'yb-price':{
      requireMin(counts.native,6,'native diagrams');
      const value='价格约$0.435/$0.87',d=read('yuanbao-export-data');
      if(!body.includes(value)||!d?.messages?.some(x=>x.public_reasoning_text?.includes(value)))review.push('price in thought');break;
    }
    case 'db-format':{
      if(target.profile==='full'){
        const files=m.artifacts||[];
        const images=files.filter(a=>a.kind==='image'),attachments=files.filter(a=>a.kind==='attachment');
        requireMin(images.length,5,'Doubao legacy images');
        requireMin(attachments.length,4,'Doubao legacy attachments');
        if([...images,...attachments].some(a=>a.status!=='embedded-original'||!(a.bytes>0)||!a.message_id))
          review.push('Doubao original missing or replaced by fallback');
      }
      break;
    }
    case 'db-work':case 'db-visual':{
      const d=read('doubao-rich-content');
      if(!d)blocked.push('rich data');
      const cloud=d?.cloud_artifacts||[],resources=d?.resources||[];
      if(target.profile==='full'){
        if(resources.some(a=>a.status!=='embedded'||!(a.embedded_bytes>0)||!a.message_id||!a.block_id))
          review.push('Doubao rich original missing');
        requireMin(resources.length,row.id==='db-work'?25:11,'Doubao rich resources');
      }
      if(row.id==='db-work'){
        const docs=cloud.filter(a=>a.native?.resource_type===17);
        requireMin(docs.length,3,'cloud Markdown');
        if(docs.some(a=>!a.source?.trim()||!body.includes('data-doubao-cloud="'+a.key+'"')||!resources.some(r=>a.resource_keys?.includes(r.key)&&r.embedded_bytes>0))||count(/<summary>文档内容<\/summary>/g)<docs.length)review.push('cloud Markdown body or bytes');
      }else{
        requireMin(d?.works?.length,15,'works');
        const audio=resources.filter(r=>r.kind==='audio');
        requireMin(audio.length,2,'podcast and music');
        if(target.profile==='light'){
          if(audio.some(r=>r.embedded_bytes>0))review.push('unexpected light audio original');
        }else if(audio.some(r=>!r.message_id||!r.block_id||!r.embedded_bytes||r.resource_locator?.key!==r.key)||
            count(/<audio\b[^>]*\bsrc="data:audio\//g)<audio.length)review.push('offline podcast or music');
        const sheet=cloud.find(a=>a.native?.resource_type===12);
        if(!sheet?.source_parts&&!(sheet?.native_sheets?.length>=2&&sheet.native_sheets.every(s=>s.native_snapshot?.data?.sheetId===s.id)))review.push('sheet tabs');
        if(!sheet||!body.includes('data-doubao-cloud="'+sheet.key+'"')||count(/data-osis-native-sheet=/g)+count(/class="osis-doubao-sheet"/g)<2)review.push('sheet preview');
        if(target.profile!=='light')for(const ext of ['xlsx','pptx'])if(!resources.some(r=>r.name?.endsWith('.'+ext)&&r.embedded_bytes>0))review.push(ext+' original');
      }
      break;
    }
    case 'kimi-factory':{
      const tasks=read('kimi-rich-content')?.works?.filter(w=>w.kind==='scheduled_task')||[];
      requireMin(tasks.length,2,'scheduled tasks');
      if(tasks.some(w=>!w.task_id||!body.includes('data-task-id="'+w.task_id+'"')||!w.configuration?.content))review.push('task content or placement');
      if(/class="task-card-actions"/.test(body))review.push('live task menu');
      break;
    }
    case 'mis-work':case 'mis-code':{
      const d=read('mistral-work-data'),rows=d?.messages||[],parts=rows.flatMap(x=>x.contentChunks||[]);
      const n=(type)=>parts.filter(x=>x.type===type).length;
      if(d?.diagnostics?.some(x=>/^(mistral-|code-|canvas-)/.test(x.code)))review.push('Vibe diagnostics');
      if(row.id==='mis-code'){
        const s=d?.code?.session;
        if(!s?.projectId||!s.id||rows.some(x=>x.sessionId!==s.id)||new Set(rows.map(x=>x.id)).size!==rows.length)review.push('Code session identity');
        requireMin(rows.length,30,'Code rows');
        const reads=d?.code?.reads||[],complete=reads.filter(r=>r.complete),files=d?.resources||[];
        requireMin(complete.length,7,'Code preserved files');
        if(!reads.some(r=>!r.complete&&!r.resource_id))review.push('Code partial read');
        if(!complete.some(a=>complete.some(b=>a.name===b.name&&a.sha256!==b.sha256)))review.push('Code distinct versions');
        for(const r of complete){
          const src=rows.concat(...(d.code.children||[]).map(c=>c.messages)).find(m=>m.id===r.message_id&&m.sessionId===r.session_id)?.contentChunks?.[r.index];
          const bytes=files.find(x=>x.id===r.resource_id)?.data_url;
          if(!src||src.id!==r.tool_id||!bytes||!body.includes('data-mv-read="'+r.tool_id+'"')||!body.includes('data-osis-work-file="'+r.resource_id+'"')||
             createHash('sha256').update(Buffer.from(bytes.split(',')[1]||'','base64')).digest('hex')!==r.sha256)review.push('Code file owner or bytes');
        }
        // List membership, task events and actual child transcripts are
        // independent evidence. Zero here means no sample, not a passing test.
        const kids=d?.code?.children||[],parents=[{...d?.code,messages:rows},...kids];
        const declared=new Map(),seenKids=new Set();
        let tasks=0,spawns=0,queries=0;
        const parse=x=>{try{return typeof x==='string'?JSON.parse(x):x}catch{return null}};
        const isTask=x=>['subagent_task','subagent_spawn_activity','subagent_operation'].includes(x?.type);
        const tools=new Set(['agents.spawn','agents.list_configs','agents.list','agents.send_message','agents.interrupt',
          'subagent.spawn','subagent.list','subagent.send_message','subagent.interrupt','subagent.stop','subagent.wait']);
        for(const parent of parents){
          const pid=parent.session?.id;
          const linked=new Map();
          if(!Array.isArray(parent.subagents))review.push('Code child inventory unavailable');
          for(const row of parent.subagents||[])declared.set(row.id,pid);
          for(const message of parent.messages||[])for(const part of message.contentChunks||[]){
            const call=part.type==='tool_call',a=call&&parse(part.publicArguments),r=call&&parse(part.publicResult);
            const display=call&&part.publicMetadata?.display;
            const ui=isTask(part)?part:isTask(a?.toolUIState)?a.toolUIState:display?.kind==='subagent_operation'?display:null;
            const tool=call&&tools.has(part.name)?part.name.split('.')[1]:null;
            if(!ui&&!tool)continue;
            tasks++;
            const op=ui?.operation||tool||(ui?.type==='subagent_spawn_activity'?'spawn':'task');
            const query=op==='list'||op==='list_configs';
            if(query)queries++;
            if(op==='spawn')spawns++;
            const owner=parent===parents[0]?'data-message-id':'data-mv-child-message';
            const section=body.split(owner+'="'+message.id+'"')[1]?.split(owner+'="')[0]||'';
            const marker='data-mv-task="'+part.id+'" data-mv-operation="'+op+'"';
            if(!part.id||!section.includes(marker))review.push('Code task card or owner');
            const refs=query?[]:[part,ui,a,r?.structured_content,r].flatMap(x=>[x?.childSessionId,x?.subagentId]).filter(Boolean);
            const hits=kids.filter(({session:c})=>c?.lineage?.parentSessionId===pid&&refs.every(ref=>c.id===ref||c.externalSessionId===ref));
            if(refs.length&&hits.length!==1)
              review.push('Code task child identity');
            else if(refs.length){
              const id=hits[0].session.id,primary=op==='spawn'||op==='task';
              if(!linked.has(id)||primary&&!linked.get(id).primary)linked.set(id,{primary,marker,section});
            }
          }
          for(const [id,{marker,section}] of linked){
            const card=section.split(marker+' data-mv-linked="'+id+'"')[1]?.split('data-mv-task="')[0];
            if(!card?.includes('data-mv-child="'+id+'"'))review.push('Code task transcript placement');
          }
        }
        for(const kid of kids){
          const c=kid.session,link=c?.lineage;
          if(!c?.id||seenKids.has(c.id)||c.projectId!==s?.projectId||link?.relation!=='subagent'||
             link.rootSessionId!==(s?.lineage?.rootSessionId||s?.id)||!parents.some(x=>x.session?.id===link.parentSessionId)||
             declared.has(c.id)&&declared.get(c.id)!==link.parentSessionId)review.push('Code child lineage');
          seenKids.add(c?.id);
          if(!kid.complete||!kid.messages?.length||!body.includes('data-mv-child="'+c?.id+'"')||
             kid.messages.some(m=>!m.id||m.sessionId!==c?.id||!body.includes('data-mv-child-message="'+m.id+'"')))
            review.push('Code child transcript');
        }
        for(const id of declared.keys())if(!seenKids.has(id))review.push('Code child not captured');
        counts.codeTaskEvents=tasks;
        counts.codeSpawnCalls=spawns;
        counts.codeAgentQueries=queries;
        if(count(/data-mv-task="/g)!==tasks)review.push('Code unexpected or missing task card');
        counts.codeChildSessions=kids.length;
        requireMin(n('tool_call'),41,'Code tool calls');
        requireMin(n('task_callback'),5,'Code callbacks');
        requireMin(count(/data-mv-command\b/g),12,'command output');
        requireMin(count(/data-mv-plan\b/g),14,'plan history');
        requireMin(count(/data-mv-question\b/g),4,'answered questions');
        requireMin(count(/data-osis-mermaid-panel="diagram"/g),4,'Code rendered plots');
        if(!body.includes('退出码 0')||!body.includes('已中断')||!body.includes('命令 · 失败')||!body.includes('标准错误'))review.push('command states');
      }else{
        const ui=d?.interfaces||[],assets=d?.canvases||[],files=d?.files||[];
        requireMin(rows.length,34,'Work rows');
        requireMin(ui.length,11,'OpenUI roots');
        requireMin(files.length,16,'Work file references');
        requireMin(assets.length,18,'Work versions');
        if(n('file_reference')!==files.length||count(/data-mv-file\b/g)!==files.length)review.push('file occurrence');
        if(!n('compaction')||!body.includes('data-mv-schedule')||!body.includes('data-mv-question'))review.push('Work timeline');
        if(ui.some((a,i)=>!a.rendered||!a.program?.length||!body.includes('data-mv-ui="'+i+'"')||!rows.find(x=>x.id===a.message_id&&(x.version||0)===a.message_version)?.contentChunks?.[a.index]?.text?.slice(a.offset).match(/^(?:\x60{3,}|~{3,})openui-lang/)))review.push('OpenUI placement');
        if(!assets.some(a=>a.type==='mermaid'&&a.preview_html?.includes('<svg'))||!assets.some(a=>a.type==='presentation'&&a.preview_html?.includes('<table')))review.push('Canvas chart or slides');
        const bytes=id=>d.resources?.some(r=>r.id===id&&r.data_url?.startsWith('data:'));
        const previews=target.profile==='light',indexed=new Map((d.resources||[]).map(x=>[x.id,x]));
        const articles=new Map([...body.matchAll(/<article\b[^>]*data-message-id="([^"]+)" data-message-version="(\d+)"[^>]*>([^]*?)<\/article>/g)].map(([,id,v,h])=>[id+'::'+v,h]));
        const schedules=rows.flatMap(m=>(m.contentChunks||[]).filter(c=>c.success&&c.publicMetadata?.display?.kind==='scheduled_task_action'&&c.publicMetadata.display.operation==='create').map(c=>[m,c.publicMetadata.display]));
        if(!schedules.length||schedules.some(([m,d])=>{
          const a=articles.get(m.id+'::'+(m.version||0))||'';
          const part=a.split('data-mv-schedule="'+d.taskId+'"')[1]?.split('</section>')[0]||'';
          return !d.taskId||!part.includes('class="mv-clock"')||!part.includes(d.taskName)||!part.includes(d.schedule?.timezone)||!part.includes('每天 09:00');
        }))review.push('Work scheduled task name, local time or ownership');
        if(!body.includes('class="ou-plot"')||!body.includes('class="ou-pie"')||!body.includes('class="mv-answer"'))review.push('Work visualizations or selected answers');
        const types=new Set();
        counts.workMedia=0;counts.workSigned=0;
        for(const f of files){
          const c=rows.find(m=>m.id===f.message_id&&(m.version??0)===f.message_version)?.contentChunks?.[f.index];
          const html=articles.get(f.message_id+'::'+f.message_version)||'';
          const part=(html.split('data-osis-chunk-index="'+f.index+'"')[1]||'').split('data-osis-chunk-index=')[0];
          const tag=/^video\//.test(f.mime)?'video':/^audio\//.test(f.mime)?'audio':/^image\//.test(f.mime)?'img':'';
          types.add(f.mime);
          if(c?.type!=='file_reference'||c.fileAlt!==f.name||c.fileMetadata?.size!==f.size||c.fileMetadata?.mimeType!==f.mime||!part.includes('data-mv-file'))review.push('Work file identity');
          if(previews&&tag!=='img'){
            if(f.resource_id||part.includes('data-osis-work-file='))review.push('Light unexpected original');
            continue;
          }
          const r=indexed.get(f.resource_id),buf=Buffer.from(r?.data_url?.split(',')[1]||'','base64');
          if(!buf.length||r?.name!==f.name||!part.includes('data-osis-work-file="'+f.resource_id+'"'))review.push('Work offline file card');
          if(tag){
            counts.workMedia++;
            if(!part.includes('<'+tag+' ')||!part.includes('data-mv-src="'+f.resource_id+'"'))review.push('Work media preview');
          }
          if(!previews&&buf.length!==f.delivered_size)review.push('Work delivered length');
          if(f.delivered_size!==f.size||f.delivery){
            counts.workSigned++;
            if(!/-with-c2pa$/.test(f.delivery)||!(f.delivered_size>f.size)||!['parent-sha256','bound-content-sha256'].includes(f.integrity)||
               !/^[a-f0-9]{64}$/.test(f.original_sha256)||!previews&&createHash('sha256').update(buf).digest('hex')!==f.delivered_sha256)review.push('Work signed file integrity');
          }
        }
        for(const t of ['video/mp4','application/pdf','image/png','image/jpeg','image/gif','image/webp','image/svg+xml'])if(!types.has(t))review.push('Work missing '+t);
        if(!types.has('audio/wav')&&!types.has('audio/x-wav'))review.push('Work missing WAV');
        if(ui.some(a=>a.images?.some(([,id])=>!id.startsWith('#')&&!bytes(id))))review.push('OpenUI photo');
      }
      break;
    }
    case 'mis-format':{
      // The plain matrix and the ruled array are different occurrences. Test
      // rule geometry against the TeX on that exact block, not elsewhere.
      let ruled=0;
      for(const [,tex,table] of body.matchAll(/data-tex="(\\begin\{array\}\{[^"]+)"[^>]*><math\b[^>]*><semantics><mtable\b([^]*?)<\/mtable>/g)){
        const vertical=tex.match(/^\\begin\{array\}\{([^}]*)\}/)?.[1].includes('|');
        const horizontal=tex.includes('\\hline');
        if(!vertical&&!horizontal)continue;
        ruled++;
        if((vertical&&!/border-(left|right):/.test(table))||(horizontal&&!/border-(top|bottom):/.test(table)))review.push('array rule layout');
      }
      requireMin(ruled,2,'ruled arrays');
      if(/<p>\s*\$\$\\begin\{/.test(body)||!body.includes('data-tex="\\begin{pmatrix}')||!body.includes('data-tex="\\begin{cases}'))review.push('display equations');
      for(const tag of ['th','td'])for(const a of ['left','center','right'])if(!body.includes('<'+tag+' data-osis-align="'+a+'"'))review.push(tag+' alignment '+a);
      break;
    }
    case 'gem-format':
    case 'gem-agent':{
      const r=read('gemini-rich-content-data'),d=read('gemini-archive-data');
      if(!r?.pagination?.complete||!r?.coverage?.complete)review.push('native history coverage');
      requireMin(r?.diagrams?.length,2,'Mermaid examples');
      for(const p of r?.diagrams||[]){
        const image=r.resources?.find(x=>x.key===p.resource);
        if(!p.message_id||!p.source||!imageSource(image?.data_url||'')||!body.includes('data-gemini-media="'+p.resource+'"'))review.push('diagram source or image');
      }
      if(row.id==='gem-format'){
        for(const align of ['left','center','right'])if(!body.includes('data-osis-align="'+align+'"'))review.push('table '+align);
        break;
      }
      checkDocs(r);
      const a=d?.timeline,turns=a?.turns||[],ids=new Set(turns.map(x=>x.turn_id));
      if(!a?.conversation_id||ids.size!==r?.native_turns?.length||!turns.length||turns.some(x=>!body.includes('id="ga-'+x.turn_id+'"')))review.push('agent timeline');
      if(!turns.some(x=>x.automatic&&!x.request_id)||d?.messages?.some(x=>!x.timestamp||!ids.has(x.turn_id)))review.push('agent turns, clocks');
      const children=r?.task_children||[];
      if(!children.length||children.some(c=>!c.complete||!c.native_turns?.length||!ids.has(c.owner_message_id)))review.push('child task history');
      const refs=turns.flatMap(t=>(t.related_outputs||[]).map(o=>[t,o]));
      requireMin(refs.length,7,'related historical products');
      for(const [t,o] of refs){
        const child=children.find(c=>c.conversation_id===o.conversation_id);
        const parent=d.messages.find(m=>m.source_id===t.turn_id);
        const begin=body.indexOf('id="ga-child-'+o.conversation_id+'"');
        const place=body.indexOf('data-request-id="'+o.turn_id+'"',begin);
        const stop=body.indexOf('class="gemini-task-result"',place);
        const section=body.slice(place,stop<0?undefined:stop);
        if(!child?.native_turns?.some(v=>v[0][1]===o.turn_id)||!parent||parent.text.includes(o.slot)||begin<0||place<0||
           !section.includes('class="ga-products"'))review.push('related output ownership');
        if(o.name&&target.profile==='full'){
          const b=d.files.find(f=>f.key===o.file_key);
          if(!b?.embedded_size||b.name!==o.name||!section.includes('download="'+o.name+'"'))review.push('historical original download');
        }
      }
      if(/<p>\[file-tag: subagent_[^<]+\]<\/p>/.test(body))review.push('raw delivery marker in prose');
      if(!refs.some(([,o])=>o.document_id)||!refs.some(([,o])=>o.artifact_key)||!refs.some(([,o])=>o.image_key))review.push('linked work or document');
      if(!d.messages.some(m=>m.attachments?.some(f=>!f.task_origin&&f.origin==='assistant_generated'&&/\.csv$/i.test(f.name))))review.push('ordinary delivery');
      const quotes=turns.flatMap(t=>t.quotes||[]);
      if(!quotes.length||quotes.some(q=>q.task_id?
          !children.some(c=>c.conversation_id===q.task_id)||!body.includes('href="#ga-child-'+q.task_id+'"')||!body.includes('id="ga-child-'+q.task_id+'"'):
          !ids.has(q.target)||!body.includes('href="#ga-'+q.target+'"')))review.push('quoted reply target');
      if(!quotes.some(q=>q.task_id)||!children.some(c=>c.native_turns?.length>1))review.push('task followup');
      if(d?.messages?.some(m=>m.role==='user'&&!m.text?.trim()&&!m.attachments?.length&&!m.quotes?.length))review.push('empty agent prompt');
      if(/<summary>\s*<\/summary>/.test(body)||!body.includes('class="ga-step"><time'))review.push('task step labels or time');
      if(!turns.some(t=>t.citations?.length)||!body.includes('class="source-chip"'))review.push('inline sources');
      const media=turns.flatMap(t=>t.gallery||[]);
      if(!media.length||media.some(x=>!d.images?.some(m=>m.key===x.image_key&&m.embedded_size>0)))review.push('gallery previews');
      if(d.images?.some(m=>!m.embedded_size)||r?.media?.some(m=>m.mime?.startsWith('video/')&&m.poster&&!m.poster_resource))review.push('agent image or video poster');
      if(target.profile!=='light'){
        for(const kind of ['audio','video'])if(!r?.media?.some(m=>m.mime?.startsWith(kind+'/')&&r.resources?.some(x=>x.key===m.resource&&x.size>0))||!body.includes('<'+kind+' '))review.push('offline '+kind);
        if(!d?.files?.length||!d.files.every(x=>x.embedded_size>0))review.push('assistant files');
      }
      break;
    }
    case 'gem-research':{
      const d=read('gemini-rich-content-data'),a=d?.artifacts?.find(v=>v.kind==='research');
      requireMin(a?.research_process?.length,56,'research steps');requireMin(a?.sources?.length,20,'research sources');
      const plans=d?.research_plans||[];
      if(!plans.length||!plans.every(p=>p.steps?.length&&p.message_id)||!body.includes('class="gemini-research-plan"'))review.push('research plan card');
      if(!body.includes('data-gemini-break'))review.push('research paragraph breaks');
      if(count(/data-gemini-symbol="/g)<5||count(/class="gemini-inline-symbol"/g)<3)review.push('research icon coverage');
      if(!body.includes('class="gemini-report-visual"')||!a?.visuals?.some(v=>v.source&&v.previews?.length))review.push('research visual');
      const audio=d?.media?.find(m=>m.mime?.startsWith('audio/'));
      if(!audio?.title||!audio.duration_label||!body.includes('gemini-audio-card'))review.push('audio summary');
      if(target.profile!=='light'&&(!audio?.resource||!d?.resources?.some(r=>r.key===audio.resource&&r.size>0)||!body.includes('<audio ')))review.push('research audio bytes');
      break;
    }
    case 'gem-3d':{
      const d=read('gemini-rich-content-data');
      const plots=d?.artifacts?.filter(a=>/\bnew\s+(?:window\.)?Chart(?:\.Chart)?\s*\(/.test(a.source))||[];
      requireMin(plots.length,1,'2D chart');
      if(plots.some(a=>!a.preview_render?.canvas_layers?.some(c=>c.width>0&&c.height>0&&c.datasets>0)||
        !d.resources?.some(r=>r.key===a.preview&&imageSource(r.data_url))))review.push('canvas drawing or datasets');
      const flows=d?.artifacts?.filter(a=>/\btype["']?\s*:\s*["']sankey["']/i.test(a.source))||[];
      requireMin(flows.length,1,'flow diagram');
      if(flows.some(a=>!a.preview_render?.flow_paths||!d?.resources?.some(r=>r.key===a.preview&&imageSource(r.data_url))))review.push('flow paths or preview');
      break;
    }
    case 'zai-math':{
      const raw=read('zai-export-data')?.messages||[];
      const articles=new Map([...body.matchAll(/<article\b[^>]*data-message-id="([^"]+)"[^>]*>([^]*?)<\/article>/g)].map(x=>[x[1],x[2].split('message-content rich-content').at(-1)]));
      const inventory=[...articles.values()].map(a=>[...a.matchAll(/<math(?=[\s/>])/gi)].length).filter(Boolean);
      counts.answerMath=inventory.reduce((s,n)=>s+n,0);
      const codeBody=[...articles.values()].join('\n');
      counts.answerCode=[...codeBody.matchAll(/<pre class="osis-code"(?! data-language="mermaid")/g)].length;
      requireMin(counts.answerCode,10,'Z.ai ordinary code frames');
      if(![...codeBody.matchAll(/<blockquote\b[^]*?<\/blockquote>/g)].some(([x])=>x.includes('<pre class="osis-code" data-language="java"'))||
         ![...codeBody.matchAll(/<details\b[^]*?<\/details>/g)].some(([x])=>x.includes('<pre class="osis-code" data-language="python"')))review.push('Z.ai nested code frames');
      if(inventory.slice(0,4).join()!=='8,4,17,7')review.push('Z.ai answer math per owner');
      requireMin(counts.math-counts.answerMath,24,'Z.ai public process math');
      counts.native=0;
      if(/<[^>]+\sdata-code-view[ =>]/.test(body))review.push('Z.ai leaked source viewer');
      for(const r of raw.filter(m=>m.role==='assistant')){
        const code=[...(r.content_markdown||'').matchAll(/^[ \t]*(\x60{3,}|~{3,})[ \t]*mermaid\b[^\n]*\n([^]*?)^[ \t]*\1[ \t]*\r?$/gmi)].map(x=>x[2].trim().replace(/\r\n?/g,'\n'));
        const cards=(articles.get(r.id)||'').split('class="osis-mermaid-card"').slice(1);
        if(code.length!==cards.length)review.push('Z.ai diagram count by message');
        code.forEach((src,j)=>{
          const card=cards[j]||'',svg=card.match(/data-osis-mermaid-panel="diagram"[^>]*>\s*(<svg\b[^]*?<\/svg>)/)?.[1]||'';
          const saved=card.match(/data-osis-mermaid-panel="source"[^>]*>\s*<pre[^>]*><code[^>]*>([^]*?)<\/code>/)?.[1];
          const expected=src.split(/\s/)[0].replace(/^graph$/i,'flowchart').replace(/Diagram(?:-v2)?$/i,'').toLowerCase();
          const actual=svg.match(/aria-roledescription="([^"]+)"/i)?.[1]?.replace(/-v2$/i,'').replace(/Diagram$/i,'').toLowerCase();
          if(actual!==expected||!/<(?:text|path|rect|foreignObject)\b/i.test(svg)||!card.includes('data-osis-mermaid-view="diagram"')||!card.includes('data-osis-mermaid-view="source"')||
            saved?.replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')!==src)review.push('Z.ai diagram/source mismatch '+r.id+' #'+(j+1));
          else counts.native++;
        });
      }
      requireMin(counts.native,5,'Z.ai verified diagrams');
      if(m.features?.mermaid_nodes!==counts.native)review.push('Z.ai diagram manifest');
      break;
    }
    case 'qw-format':{
      requireMin(m.capture?.final?.count,30,'Qwen visible branch DOM');
      requireMin(m.counts?.images,target.profile==='all-branches'?7:5,'Qwen embedded images');
      requireMin(m.counts?.messages,target.profile==='all-branches'?42:30,'Qwen messages');
      break;
    }
    case 'grok-bot':{
      const bot=read('grok-export-data')?.bot;
      counts.nativeCards=new Set(bot?.native_card_ids||[]).size;
      requireMin(counts.nativeCards,13,'BOT native card owners');
      requireMin((body.match(/class="bot-native"/g)||[]).length,Math.max(13,counts.nativeCards),'BOT rendered cards');
      requireMin(bot?.pages?.length,2,'BOT pages');
      requireMin(bot?.voice_memos?.length,1,'BOT voice');
      break;
    }
    case 'grok-chat':{
      // Four unrelated images (uploads, generated art, icons) are not a gallery.
      const groups=[];
      for(const [article] of body.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi)){
        const embedded=new Set();
        for(const [,src] of article.matchAll(/<figure class="archive-image">\s*<img\b[^>]*?\bsrc="([^"]+)"/gi))
          if(imageSource(src))embedded.add(src);
        if(embedded.size)groups.push(embedded.size);
      }
      counts.gallery=Math.max(0,...groups);
      requireMin(counts.gallery,4,'check image group in a single reply');
      if(target.profile!=='light'){
        const resources=read('grok-export-data')?.resources||[];
        const pictures=resources.filter(x=>x.kind==='public_search_image');
        requireMin(pictures.filter(x=>imageSource(x.data_url)).length,Math.max(4,pictures.length),'search image originals');
      }
      break;
    }
    case 'gem-task':checkDocs(read('gemini-rich-content-data'));break;
    case 'cl-cowork':case 'cl-format':{
      if(row.id==='cl-cowork'){
        requireMin(m.counts?.thinking,37,'Cowork public summaries');
        requireMin(m.counts?.cowork_page_tools,166,'Cowork activities');
        requireMin(m.counts?.attachments,3,'Cowork attachments');
        if(JSON.stringify(m.capture_diagnostics||{}).includes('cowork-public-disclosure-unavailable'))review.push('incomplete Cowork panel');
        for(const [article] of body.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/g)){
          const decks=new Set();
          for(const [,ref] of article.matchAll(/<a\b[^>]*\bdownload="deck\.json"[^>]*\s(?:href|data-osis-data-href)="([^"]+)"/gi)){
            const url=graphData?.resource_data?.[ref]||ref;
            if(!url.startsWith('data:'))continue;
            if(decks.has(url))review.push('repeated slide deck in same message');
            decks.add(url);
          }
        }
      }
      const pairs=new Map();
      for(const x of vectors()){
        const g=x.mermaid;
        if(!g?.group_key||!g.source)continue;
        const key=JSON.stringify([x.message_id,g.group_key,g.source]);
        if(!pairs.has(key))pairs.set(key,new Set());
        pairs.get(key).add(g.theme);
      }
      counts.pairs=[...pairs.values()].filter(s=>s.has('light')&&s.has('dark')).length;
      if(row.id==='cl-format')requireMin(vectors().filter(x=>!x.mermaid).length,1,'statistical charts');
      requireMin(counts.pairs,8,'paired graphs');break;
    }
    case 'cl-chart':requireMin(vectors().length,2,'statistical charts');break;
    case 'cl-duet-main':case 'cl-duet-channel':{
      const threads=graphData?.task_threads||[],ids=new Set(graphData?.messages?.map(m=>m.id));
      const main=row.id==='cl-duet-main',runs=graphData?.executions||[];
      requireMin(threads.length,main?2:1,'threads');
      requireMin(runs.length,main?9:4,'execution histories');
      if(runs.some(x=>x.complete!==true||!x.events?.length))review.push('incomplete Duet execution history');
      if(!threads.some(t=>t.reading_ids?.length))review.push('no thread dialogue');
      for(const t of threads){
        const assigned=[...t.reading_ids||[],...t.process_ids||[]], have=new Set(assigned);
        if(!t.complete||!t.message_ids?.length||have.size!==assigned.length||have.size!==t.message_ids.length||
          new Set(t.message_ids).size!==have.size||t.message_ids.some(id=>!ids.has(id)||!have.has(id))){
          review.push('check thread membership');break;
        }
      }
      if(row.id==='cl-duet-channel'&&!graphData?.channel?.appearance?.icon_svg)review.push('check channel icon');
      const maps=graphData?.resources?.filter(x=>x.kind==='place_map')||[];
      requireMin(maps.length,4,'street maps');
      if(maps.some(x=>x.width<736||x.height<450||x.scale<2)||count(/class="map-open"/g)<maps.length)review.push('Duet wide map or expansion');
      break;
    }
  }
  const entries=m.capture_diagnostics?.entries||[];
  if(row.platform==='claude'&&entries.some(e=>['dom-message-window-missing','dom-message-not-aligned'].includes(e.code)))
    review.push('Claude incomplete page alignment');
  if(entries.some(e=>/认证历史接口未能使用|history-not-closed|未形成完整连续序列|从当前页面 DOM 抢救|分页消息补强在第|Too many requests/i.test(e.detail||e.message||'')))review.push('history fallback');
  function checkDocs(r){
    requireMin(r?.cloud_documents?.length,1,'Docs');
    for(const doc of r?.cloud_documents||[]){
      const file=r.resources?.find(x=>x.key===doc.resource);
      if(!doc.id||!doc.message_ids?.length||!file?.size||!file.data_url?.includes('base64,UEsDB')||
          !body.includes('data-gemini-resource="'+doc.resource+'"'))review.push('Docs bytes or download');
      if(row.id==='gem-agent'&&doc.message_ids?.some(id=>{
        const start=body.indexOf('id="ga-'+id+'"'),end=body.indexOf('</article>',start);
        return start<0||end<0||!body.slice(start,end).includes('data-gemini-resource="'+doc.resource+'"');
      }))review.push('Docs placement');
    }
  }
  return {blocked,review,counts,diagnostics:entries.length};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [, ,id,mode,...files]=process.argv,row=readCases().find(r=>r.id===id),target=row?.available.find(t=>t.profile===mode);
  if(!target||!files.length)throw Error('Usage: node scripts/check-bookmarklet-receipt.mjs case-id light|full|all-branches cold.html [repeat.html]');
  let first;
  for(const [i,file] of files.entries()){
    const bytes=fs.readFileSync(file),report=checkReceipt(bytes.toString('utf8'),row,target);
    if(first&&JSON.stringify(first)!==JSON.stringify(report.counts))report.review.push('different inventory');
    first??=report.counts;
    console.log(JSON.stringify({id,mode,order:i+1,sha256:createHash('sha256').update(bytes).digest('hex'),...report}));
    if(report.blocked.length||report.review.length)process.exitCode=1;
  }
}
