// Desktop only. All authority for network access, filenames, cache and
// activation stays in the host. The browser never imports remote scripts.
const endpoint='/document-editions/';
const enabled=()=>globalThis.location?.hostname==='cloudig.local'&&!!globalThis.chrome?.webview;
const topics={bookmark:'bookmark',platforms:'platforms',archive:'features',roadmap:'history',json:'standard',standard:'standard'};
const names=t=>[t+'-en',t+'-zh-CN',...(t==='platforms'?['examples']:t==='history'?['history-dialogues']:[])];
const expected=(ok)=>{if(!ok)throw Error('Unsupported document edition')};
async function read(path,post=false){
  const r=await fetch(endpoint+path,post?{method:'POST',headers:{'X-Cloudig-Documents':'1'}}:{cache:'no-store'});
  expected(r.ok);return r.json();
}
export function checkPublication(key,p){
  expected(p&&typeof p==='object');
  if(key==='examples'){
    expected(p.format==='cloudig/public-examples/1'&&p.examples?.length>0);
    const rows=new Set();
    for(const e of p.examples){
      expected(/^[a-z0-9_-]+$/.test(e.platform)&&/^example-[a-f0-9]{20}$/.test(e.id)&&typeof e.platform_name==='string'&&
        typeof e.scenario==='string'&&['light','full','tree'].includes(e.profile)&&e.parser?.adapter?.version&&e.parser.version&&
        Number.isSafeInteger(e.messages)&&Number.isSafeInteger(e.resources)&&Number.isSafeInteger(e.html?.bytes)&&Number.isSafeInteger(e.record?.bytes));
      rows.add(JSON.stringify([e.platform,e.scenario,e.profile]));
    }
    expected(rows.size===p.examples.length);
  }else if(key==='history-dialogues')expected(p.notes&&typeof p.notes==='object');
  else if(key.startsWith('history-'))expected(p.volumes?.length&&p.preface?.html&&p.volumes.every(v=>v.html&&v.id&&v.label));
  else if(key.startsWith('standard-'))expected(p.html&&p.toc?.length);
  else {
    const ids=new Set();
    for(const s of p.sections){
      expected(s.id&&!ids.has(s.id)&&s.label&&typeof s.html==='string'&&(!s.parent||ids.has(s.parent)));
      if(key.startsWith('features-'))expected([2,3,4,5,6].includes(s.rank));
      ids.add(s.id);
    }
    expected(ids.size);
  }
}
// Only publication vocabulary survives a download. Application commands
// and controls are created by the local renderer, never by guide markup.
const documentAttributes = [
  'platform-directory','scroll-region','document-target','feature-figure','example-file',
  'speaker','history-date','history-gap','name','message-author-role','section-id','section-heading',
  'history-note','history-art','infovalue','information-value','history-sources','record-kind',
  'source-marker','standard-mark','standard-flow','standard-layout','standard-pair','cloudig-resource'
].map(key=>'data-'+key);

export function isolateDocument(element){
  for(const event of ['click','dblclick','change','input','submit'])element.addEventListener(event,e=>e.stopPropagation());
}

// The same production renderer must accept both editions before the host
// changes the pointer. Use a detached reading surface, without host commands.
export async function checkDocumentMount(mount,topic,edition){
  for(const language of ['zh-CN','en']){
    const page=document.createElement('section');
    page.innerHTML='<main class="reader-main"></main>';
    const view=await mount({page,language,topic,edition,onClose:()=>{},onError:error=>{throw error}});
    try{
      expected(view?.element?.querySelector('.standard-scroll')?.textContent.trim());
    }finally{view?.close()}
  }
}

async function retrieve(topic,id){
  if(!id)return null;
  expected(/^[0-9a-f]{64}$/.test(id));
  const prefix=endpoint+topic+'/'+id;
  const {default:purify}=await import('./purify.js');
  const data=new Map();
  function sanitize(text){
    // Offline KaTeX positions spans in em. Keep its numeric geometry only.
    // Hooks are installed synchronously for this fragment, never across awaits.
    const metrics=new WeakMap();
    function remember(node){
      if(node.localName!=="span"||!node.hasAttribute("style")||!node.closest(".katex"))return;
      const values=node.getAttribute("style").split(";").map(v=>v.trim()).filter(v=>{
        const m=/^(height|min-width|margin-left|margin-right|vertical-align|top):\s*(-?\d+(?:\.\d+)?)em$/.exec(v);
        return m&&Math.abs(Number(m[2]))<=20;
      });
      if(values.length)metrics.set(node,values.join(";")+";");
    }
    function position(node){if(metrics.has(node))node.setAttribute("style",metrics.get(node))}
    purify.addHook("beforeSanitizeAttributes",remember);
    purify.addHook("afterSanitizeAttributes",position);
    let body;
    try{body=purify.sanitize(text,{RETURN_DOM_FRAGMENT:true,ALLOW_DATA_ATTR:false,ADD_ATTR:documentAttributes,ADD_TAGS:['eq','eqn'],FORBID_TAGS:['button','style','form','video','audio','iframe','object','embed','input','script','foreignObject','use','image','animate','set'],FORBID_ATTR:['style','srcset','action','formaction','name','xlink:href','autofocus']});
    }finally{
      purify.removeHook("afterSanitizeAttributes");purify.removeHook("beforeSanitizeAttributes");
    }
    for(const img of body.querySelectorAll('[src]')){
      const src=img.getAttribute('src')?.replace(/^\/Cloudig\/pages\/document\//,'/Cloudig/pages/document/');
      expected(img.localName==='img'&&/^\/pages\/document\/assets\/[\w/-]+\.(png|webp|jpg)$/.test(src));
      img.setAttribute('src',prefix+src.slice('/Cloudig/pages/document'.length));
    }
    for(const link of body.querySelectorAll('[href]')){
      const href=link.getAttribute('href');
      if(link.localName!=='a'||!(/^(?:https:\/\/|#|mailto:)/i.test(href)))link.removeAttribute('href');
      else link.setAttribute('rel','noopener noreferrer');
    }
    const box=document.createElement('div');box.append(body);return box.innerHTML;
  }
  function clean(obj,marks){
    for(const [k,v] of Object.entries(obj)){
      expected(!['__proto__','constructor','prototype'].includes(k)&&!/[<>"']/u.test(k));
      if(v&&typeof v==='object')clean(v,marks);
      else if(typeof v==='string'){
        if(k==='html')obj[k]=sanitize(v);
        else {
          expected(!/[<>]/u.test(v));
          // A note can quote dialogue. Only these two fields on actual
          // Standard marks are used as plain text, never as HTML attributes.
          if(k!=='label'&&k!=='title'&&v.includes('"')){
            expected((k==='note'&&marks?.includes(obj)) ||
              (k==='quote'&&marks?.some(mark=>mark?.target===obj)));
          }
          if(k==='id'||k==='parent')expected(/^[\w-]+$/.test(v));
          if(k==='file'&&topic==='features')expected(/^[\w/-]+\.(png|webp|jpg)$/.test(v));
        }
      }
    }
  }
  await Promise.all(names(topic).map(async key=>{
    const value=await read(topic+'/'+id+'/content/'+key+'.json');
    checkPublication(key,value);
    const marks=topic==='standard'?value.annotations?.marks:undefined;
    clean(value,Array.isArray(marks)?marks:undefined);
    data.set(key,value);
  }));
  if(topic==='platforms'){
    const listed=new Set(data.get('examples').examples.map(e=>e.html.file));
    for(const l of ['en','zh-CN']){
      const links=new Set();
      for(const section of data.get('platforms-'+l).sections){
        const box=document.createElement('template');box.innerHTML=section.html;
        for(const a of box.content.querySelectorAll('[data-example-file]'))links.add(a.dataset.exampleFile);
      }
      expected(links.size===listed.size&&[...links].every(f=>listed.has(f)));
    }
  }
  return {id,prefix,get:key=>data.get(key)};
}
export async function rejectEdition(page,id){
  if(id && topics[page] && enabled()) await read(topics[page]+'/reject/'+id,true).catch(()=>{});
}
export async function localEdition(page){
  const topic=topics[page];
  if(!topic||!enabled())return null;
  let id;
  try { id=(await read(topic+'/local')).id; return await retrieve(topic,id); }
  catch { await rejectEdition(page,id);return null; }
}

// Updating a guide is explicit. Only the small platform list refreshes on open.
// Do not replace the page while a reader is using the old catalog.
export function watchEdition(page,instance,edition,language,reopen,updated=false,validate){
  const topic=topics[page],container=instance?.element;
  if(!enabled()||!topic||!container)return;
  let stopped=false,busy=false,touched=false,ready;
  const used=()=>{touched=true};
  container.addEventListener('pointerdown',used,true);container.addEventListener('keydown',used,true);
  container.addEventListener('wheel',used,{passive:true});
  const button=document.createElement('button');
  button.type='button';button.className='document-refresh';
  button.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17H5a4 4 0 0 1-.5-8A7 7 0 0 1 18 8a4.5 4.5 0 0 1 1 9h-2M12 11v10m-3.5-3.5L12 21l3.5-3.5"/></svg>';
  const note=document.createElement('span');note.className='document-refresh-note';note.setAttribute('role','status');note.hidden=true;
  let timer, status='';
  const labels={
    bundled:['更新文档','Update guide'],active:['已下载 · 检查更新','Saved · Check for updates'],
    updated:['已更新，离线可读','Updated · Available offline'],current:['已是最新版','Up to date'],working:['正在检查并下载…','Checking for updates…'],
    ready:['新版已下载，点击切换','Update ready · Click to open'],
    offline:['更新未完成，继续使用本地版本','Update unavailable. Using the local copy.']
  };
  const text=k=>labels[k][language()==='en'?1:0];
  function message(k){
    status=k;clearTimeout(timer);
    button.title=text(k|| (edition?'active':'bundled'));button.setAttribute('aria-label',button.title);
    button.dataset.state=k;note.hidden=!k;note.textContent=k?text(k):'';
    if(k==='offline'||k==='current'||k==='updated')timer=setTimeout(()=>message(''),3600);
  }
  function attach(){
    const title=container.querySelector('.standard-bar-title');
    if(title&&!title.contains(button)){title.append(button,note);message(status)}
  }
  const observer=new MutationObserver(attach);observer.observe(container,{childList:true,subtree:true});attach();
  const close=instance.close;
  instance.close=()=>{stopped=true;clearTimeout(timer);observer.disconnect();close()};
  async function update(auto){
    if(stopped||busy)return;
    busy=true;button.disabled=true;
    try{
      if(!auto)message('working');
      if(!ready){
        const {id}=await read(topic+'/stage',true);
        if(stopped)return;
        if(id===(edition?.id??'')){if(!auto)message('current');return}
        const content=await retrieve(topic,id);
        if(stopped)return;
        await validate(content);
        ready={id,content};
      }
      if(stopped)return;
      if(auto&&touched){message('ready');return}
      await read(topic+'/use/'+(ready.id||'bundled'),true);
      if(!stopped)await reopen(ready.content);
    }catch{if(!stopped){ready=null;if(!auto)message('offline')}}
    finally{busy=false;button.disabled=false}
  }
  button.onclick=()=>update(false);
  if(updated)message('updated');
  else if(topic==='platforms')void update(true);
}
