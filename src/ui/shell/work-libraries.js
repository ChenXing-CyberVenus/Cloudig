// Desktop-only. Names, URLs, filenames and diagnostics are always text nodes.
const paths={
  layers:"M12 2 22 7 12 12 2 7Z M2 12l10 5 10-5 M2 17l10 5 10-5",
  graph:"M3 3v17h18 M7 15l4-5 4 3 6-8",
  orbit:"M12 2 21 7 21 17 12 22 3 17 3 7Z M3 7l9 5 9-5 M12 12v10",
  letters:"M4 19 10 4l6 15M6 14h8M17 11q5-3 5 2v6m0-4q-7-1-5 3 2 2 5-1",
  code:"M7 7 2 12 7 17 M17 7l5 5-5 5 M15 3l-6 18",
  model:"M3 8h18v11H3zM12 8V4m-1 0h2M8 12v2M16 12v2M9 17h6",
  media:"M4 4h16v16H4z M10 8l6 4-6 4Z",
  plus:"M12 4v16 M4 12h16",close:"M6 6l12 12 M6 18 18 6",search:"M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5",
  down:"M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  shield:"M12 2 21 6v5q0 7-9 11-9-4-9-11V6Z M8 12l3 3 5-6",
  bin:"M4 6h16M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7",
  local:"M2 6h7l3 3h10l-2 11H4Z M2 6v12",
  cloud:"M7 18a5 5 0 1 1 0-10 6 6 0 0 1 11 2 4 4 0 1 1 0 8Z"
};
function el(tag,cls,text){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(text)n.textContent=text;
  return n;
}
function icon(key){
  const node=document.createElementNS("http://www.w3.org/2000/svg","svg");
  node.setAttribute("aria-hidden","true");node.setAttribute("viewBox","0 0 24 24");
  const path=document.createElementNS(node.namespaceURI,"path");path.setAttribute("d",paths[key]);node.append(path);return node;
}
function button(text,action,cls,glyph){
  const b=el("button",cls,text);b.type="button";if(glyph)b.prepend(icon(glyph));
  b.addEventListener("click",action);return b;
}
function bytes(n){
  if(n<1024)return n+" B";
  return n<1048576?(n/1024).toFixed(1)+" KiB":(n/1048576).toFixed(1)+" MiB";
}
function info(row,t){
  const name=row.name;
  if(row.group==="runtimes")return row.id==="react-work.js"
    ?["layers",t("React 作品可直接引用下列模块。","React works can import these modules directly.")]
    :["layers",t("采云在预览这类作品时使用下列组件。","Cloudig uses these components to preview saved works.")];
  if(name==="gsap")return ["orbit",t("控制动画、时间轴与缓动效果。","Animations, timelines and easing.")];
  if(name==="mathjs")return ["graph",t("计算数学表达式、矩阵与单位。","Evaluate expressions, matrices and units.")];
  if(name==="papaparse")return ["layers",t("读取和生成 CSV 表格。","Read and write CSV tables.")];
  if(name==="jszip")return ["layers",t("读取和生成 ZIP 压缩包。","Read and create ZIP files.")];
  if(name==="html2canvas")return ["media",t("将作品中的页面元素绘制为图像。","Draw page elements on a canvas.")];
  if(name==="katex")return ["letters",t("在作品中排版数学公式。","Typeset mathematical formulas.")];
  if(name==="marked")return ["letters",t("将 Markdown 文稿转换为网页。","Convert Markdown to HTML.")];
  if(row.kind==="personal")return ["code",t("你为作品指定的文件。只匹配下方的完整引用地址。","Your file is used only for the exact reference below.")];
  if(row.group==="fonts"||/sans|playfair|chill-|jetbrains/.test(row.id))return ["letters",t("为文稿、图表与界面提供离线字体。","Offline type for documents, charts and interfaces.")];
  if(/tfjs|mobilenet/.test(row.id))return ["model",/mobilenet/.test(row.id)?t("识别图片中的常见物体。运行时还需要 TensorFlow.js。","Recognizes common objects in images. Requires TensorFlow.js."):t("让作品在本机运行机器学习模型。","Run machine learning models on this device.")];
  if(/^(three|matter-js)$/.test(name))return ["orbit",name==="three"?t("绘制三维场景，支持旋转、缩放和光影效果。","Interactive 3D scenes, camera controls and lighting."):t("模拟二维物体的运动与碰撞。","Simulate motion and collisions in 2D.")];
  if(/chart|plotly|topojson|^d3$/.test(name))return ["graph",t("按作品中的数据绘制图表和可视化内容。","Render charts and visualizations from the work’s data.")];
  if(/pyodide/.test(row.id))return ["code",t("在作品内离线运行 Python 程序。","Run Python code offline inside a work.")];
  if(/libmedia/.test(row.id))return ["media",t("为本地视频提供补充解码能力。","Additional codecs for local video playback.")];
  if(/tabler|lucide|font-awesome/.test(row.id))return ["layers",t("为作品提供可缩放的图标。","Scalable icons for embedded works.")];
  if(/jspdf/.test(name))return ["code",t("用于生成 PDF 文档。","Create PDF documents.")];
  if(/tailwind/.test(row.id))return ["layers",t("为作品生成排版和配色样式。","Layout and color styles for works.")];
  if(name==="crypto-js")return ["shield",t("为作品提供常用的加密与摘要计算。","Cryptography and digest utilities for works.")];
  if(name.startsWith("@floating-ui"))return ["layers",t("定位菜单、浮层与工具提示。","Position popovers, menus and tooltips.")];
  return ["code",t("支持作品的界面和交互逻辑。","Render the interface and interactions of a work.")];
}
function label(r){
  if(r.group==="runtimes")return document.documentElement.lang==="en"?r.name:r.zh;
  if(r.id.includes("auto-render.min.js"))return "KaTeX · Auto-render";
  if(r.id.includes("orbit-controls"))return "OrbitControls";
  const names={gsap:"GSAP",mathjs:"Math.js",papaparse:"Papa Parse",jszip:"JSZip",marked:"Marked",katex:"KaTeX","three":"Three.js",react:"React","react-dom":"React DOM","chart.js":"Chart.js",echarts:"ECharts",jspdf:"jsPDF","plotly.js-dist-min":"Plotly.js","matter-js":"Matter.js","lucide":"Lucide","d3":"D3.js","@tabler/icons":"Tabler Icons","@babel/standalone":"Babel Standalone","@tailwindcss/browser":"Tailwind CSS"};
  return Object.hasOwn(names,r.name)?names[r.name]:r.name;
}
function emblem(key){
  const image=el("span","lib-emblem");image.dataset.icon=key;image.append(icon(key));return image;
}
export async function openWorkLibraries(request,en,missing="",preferred=""){
  if(document.querySelector("dialog.lib-manager[open]"))return false;
  const t=(zh,english)=>en?english:zh;
  const category={all:t("全部","All"),bundled:t("随包","Built-in"),optional:t("可选","Optional"),personal:t("我添加的","My libraries")};
  const status={builtIn:t("随包提供","Built-in"),installed:t("已保存","Saved"),available:t("按需下载","Available"),partial:t("部分下载","Incomplete"),session:t("仅本次","This session")};
  const errors={
    LIBRARY_CHANGED:t("文件已变化，校验未通过。","The file has changed. Verification failed."),
    LIBRARY_INPUT:t("请填写名称和完整的引用地址。","Enter a name and the full reference URL."),
    LIBRARY_DUPLICATE:t("已添加该地址，可在名单中搜索。","This reference is already listed."),
    LIBRARY_RESERVED:t("采云已提供这个地址的依赖。","Cloudig already provides this reference."),
    LIBRARY_URL:t("请填写完整的 HTTPS 文件地址。","Enter a full HTTPS file URL."),
    LIBRARY_NETWORK:t("无法获取该文件，请检查网络或从本地添加。","Could not fetch the file. Check your connection or add a local copy."),
    LIBRARY_TYPE:t("请选择可直接在浏览器中使用的 JS、MJS 或 CSS 文件。","Choose a browser-ready JS, MJS or CSS file."),
    LIBRARY_SIZE:t("文件应非空且不超过 32 MiB。","Choose a non-empty file up to 32 MiB."),
    LIBRARY_STATE:t("无法验证本机名单，原记录已保留。","Cannot verify the local list. Existing records have been preserved."),
    LIBRARY_DEVICE:t("本机无法保存授权，请选择仅本次使用。","This device cannot save approval. Choose this session only."),
    LIBRARY_BUSY:t("文件正在下载，请稍后再试。","Download in progress. Try again shortly.")
  };
  const dialog=el("dialog","lib-manager"), hero=el("header","lib-hero"), word=el("div","lib-heading");
  dialog.setAttribute("aria-labelledby","lib-heading");
  const title=el("h2","",t("可信任依赖","Trusted libraries"));title.id="lib-heading";
  word.append(title,el("p","",t("管理作品使用的程序库、字体和模型。","Manage the libraries, fonts and models used by your works.")));
  const exit=button("",()=>dialog.close(),"lib-close","close");exit.setAttribute("aria-label",t("关闭","Close"));
  const add=button(t("添加依赖","Add library"),()=>edit(),"lib-primary","plus");
  const ornament=el("div","lib-art");ornament.setAttribute("aria-hidden","true");
  ornament.innerHTML='<svg viewBox="0 0 265 112" fill="none"><g stroke="currentColor" stroke-width="1.2"><path d="M1 87Q55 58 97 91T220 82T279 89M-8 99Q41 60 94 99T223 89T279 94M21 104Q42 84 83 103T180 109M94 30Q122 10 153 28M87 20Q127 -1 156 19"/><circle cx="134" cy="59" r="48" stroke-dasharray="1 5"/><circle cx="134" cy="59" r="42" opacity=".42"/><path d="m193 20 2 8 8 2-8 2-2 8-2-8-8-2 8-2ZM60 44l1.5 5 5 1.5-5 1.5-1.5 5-1.5-5-5-1.5 5-1.5Z" fill="currentColor"/></g><g stroke="currentColor" fill="var(--book)" stroke-width="2" stroke-linejoin="round"><path d="m87 60 45-16 48 16v10l-47 18-46-17q-4-5 0-11Z"/><path d="m87 60 46 17 47-17m-47 17v10"/><path d="m92 46 44-14 40 13q5 6 0 11l-41 16-43-15Z"/><path d="m92 46 43 15 41-16m-41 16v11"/><path d="m90 35 43-14 45 13v10l-44 16-44-15q-5-5 0-10Z"/><path d="m90 35 44 15 44-16m-44 16v10m-31-27 30-9 31 9-30 11Z"/><path fill="var(--ribbon)" d="m149 45 10-4v20l-5-3-5 6Z"/></g></svg>';
  hero.append(ornament,word,add,exit);
  const tools=el("div","lib-tools"),find=el("label","lib-search"),q=el("input"),tabs=el("div","lib-tabs");
  q.type="search";q.placeholder=t("搜索名称、版本或来源","Search name, version or source");q.setAttribute("aria-label",q.placeholder);
  find.append(icon("search"),q);tools.append(find,tabs);
  const grid=el("div","lib-grid"),list=el("div","lib-list"),detail=el("section","lib-detail");
  list.dataset.scrollRegion="";detail.dataset.scrollRegion="";
  grid.append(list,detail);
  const foot=el("footer","lib-foot"),notice=el("div","lib-notice"),total=el("span","lib-total");
  notice.setAttribute("role","status");foot.append(notice,total);
  dialog.append(hero,tools,grid,foot);
  let changed=false,rows=[],selected=preferred,kind="all",busy=false,editing=false;
  const tell=(msg,error=false)=>{notice.classList.toggle("lib-error",error);notice.textContent=msg};
  const hint=()=>tell(t("更改在作品下次运行时生效。","Changes apply the next time a work starts."));
  const choose=r=>{selected=r.id;editing=false;hint();renderRows(false);show(r)};
  const visible=()=>rows.filter(r=>(kind==="all"||kind===r.kind)&&[label(r),r.name,r.zh,r.id,r.version,...r.sources,...(r.modules??[]).flatMap(m=>[m.name,m.version])].join(" ").toLowerCase().includes(q.value.trim().toLowerCase()));
  function renderRows(scroll=true){
    const filtered=visible(),prev=list.scrollTop;
    for(const b of tabs.children)b.setAttribute("aria-pressed",String(b.dataset.kind===kind));
    list.replaceChildren();
    if(!filtered.length){list.append(el("p","lib-empty",q.value?t("没有匹配的依赖","No matching libraries"):t("还没有自选依赖","No personal libraries yet")));return}
    for(const r of filtered){
      const selectedRow=r.id===selected&&!editing;
      const b=button("",()=>choose(r),"lib-row");b.dataset.row=r.id;b.setAttribute("aria-pressed",String(selectedRow));
      const group=el("span","lib-row-copy");
      group.append(el("strong","",label(r)),el("small","",[r.version,category[r.kind]].filter(Boolean).join("  ·  ")));
      b.title=label(r)+" "+(r.version||"");
      const flag=el("span","lib-flag",r.enabled?r.status==="builtIn"?bytes(r.bytes):status[r.status]:t("已停用","Disabled"));
      flag.dataset.flag=r.enabled?r.status:"off";b.append(emblem(info(r,t)[0]),group,flag);list.append(b);
    }
    list.scrollTop=scroll?0:prev;
    if(scroll)list.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest"});
  }
  function filter(){
    editing=false;const first=visible()[0];selected=first?.id??"";renderRows();show(first);hint();
  }
  q.addEventListener("input",filter);
  function refresh(){
    tabs.replaceChildren();
    for(const [k,v] of Object.entries(category)){
      const b=button(v,()=>{kind=k;q.value="";filter()});
      b.append(el("span","",String(rows.filter(r=>k==="all"||r.kind===k).length)));b.dataset.kind=k;tabs.append(b);
    }
    const saved=rows.reduce((s,r)=>s+(r.kind==="personal"&&r.status==="installed"?r.bytes:r.stored??0),0);
    total.textContent=t("额外占用 ","Extra storage ")+bytes(saved);
    const r=visible().find(r=>r.id===selected)??visible()[0];selected=r?.id??"";
    editing=false;renderRows();show(r);
  }
  async function perform(data){
    if(busy)return;busy=true;
    dialog.setAttribute("aria-busy","true");
    tell(data.action==="list"?t("读取名单…","Reading libraries…"):["online","keep","preview"].includes(data.action)?t("正在获取并校验组件…","Preparing and verifying…"):t("处理中…","Working…"));
    try{
      const response=await request("shell.workLibraries",data);
      if(response.cancelled){hint();return}
      if(response.error){
        const code=response.error;
        tell((errors[code]??(code.startsWith("LIBRARY_HTTP")?t("获取文件失败。请检查来源或网络。","Download failed. Check source and network."):t("操作失败，请检查文件或目录权限。","Check the file and folder permissions.")))+" · "+code,true);
        return;
      }
      rows=response.rows;
      if(response.selected)selected=response.selected;
      const rank=r=>r.kind==="personal"?1:r.kind==="optional"?2:3;
      rows.sort((a,b)=>rank(a)-rank(b));
      if(data.action==="list"){
        if(preferred)kind=rows.find(r=>r.id===preferred)?.kind??"all";
      }else{
        changed=true;
        if(data.alias){kind="personal";q.value=""}
      }
      if(response.unreadable)tell(errors.LIBRARY_STATE,true);
      else if(data.action==="list")hint();
      else tell(t("已更新，下次运行作品时生效。","Updated. Changes apply on the next run."));
      refresh();
    }catch(e){tell(t("操作未完成","Operation failed")+" · "+String(e.message||e),true)}
    finally{busy=false;dialog.removeAttribute("aria-busy")}
  }

  function show(r){
    detail.replaceChildren();detail.scrollTop=0;
    if(!r){
      const empty=el("div","lib-blank");
      empty.append(emblem("layers"),el("h3","",t("自选依赖","Your own libraries")),el("p","",t("添加作品引用的 JavaScript 或 CSS 文件。","Add a JavaScript or CSS file referenced by a work.")),button(add.textContent,()=>edit(),"lib-primary","plus"));detail.append(empty);return;
    }
    const [glyph,usage]=info(r,t);
    const header=el("div","lib-identity"),copy=el("div");
    copy.append(el("span","lib-kicker",category[r.kind]+(r.version?"   /   "+r.version:"")),el("h3","",label(r)));
    header.append(emblem(glyph),copy);
    const facts=el("dl","lib-facts");
    const line=(a,b)=>facts.append(el("dt","",a),el("dd","",b));
    line(t("当前状态","Status"),(r.enabled?"":t("已停用 · ","Disabled · "))+status[r.status]);
    line(t("文件大小","Size"),bytes(r.bytes)+"   ·   "+r.files+t(" 个文件",r.files===1?" file":" files"));
    if(r.kind==="personal")line(t("添加方式","Added via"),r.local?t("本地文件","Local file"):t("联网获取","Online"));
    const sites=[...new Set(r.sources.map(s=>{try{return new URL(s).hostname}catch{return ""}}).filter(Boolean))];
    line(t("来源","Source"),r.local?t("用户提供","Provided by you"):sites.join(" · ")||t("采云安装包","Cloudig package"));
    const addresses=el("details","lib-addresses");
    addresses.append(el("summary","",t("查看地址与文件信息","View addresses and file info")));
    for(const s of r.sources)addresses.append(el("code","",s));
    if(r.kind!=="personal")addresses.append(el("code","",r.id));
    if(r.hash)addresses.append(el("code","","SHA-256  "+r.hash));
    const controls=el("div","lib-operations");
    const cmd=(label,action,cls="",ico)=>{
      const b=button(label,()=>perform({action,id:r.id}),cls,ico);b.dataset.change=action;controls.append(b);
    };
    if(r.kind==="bundled"){
      const msg=el("div","lib-fixed",t("随采云更新，始终可离线使用。","Included with Cloudig. Available offline."));msg.prepend(icon("shield"));controls.append(msg);
    }else{
      if(r.enabled&&r.kind==="optional"&&["available","partial"].includes(r.status))cmd(t("仅本次加载","Load for session"),"preview","","cloud");
      if(r.enabled&&r.status!=="installed")cmd(r.status==="session"?t("保存到本机","Keep offline"):t("下载并保存","Download"),"keep","lib-primary","down");
      cmd(r.enabled?t("停用","Disable"):t("启用","Enable"),r.enabled?"disable":"enable");
      if(r.status!=="available"){
        const trash=button(t("移除","Remove"),()=>{
          const msg=el("p","",t("移除采云内的副本？原文件和对话不受影响。","Remove Cloudig’s copy? Originals and conversations stay intact."));
          controls.replaceChildren(msg,button(t("取消","Cancel"),()=>show(r)));
          cmd(t("确认移除","Remove copy"),"remove","lib-primary");
        },"lib-danger","bin");trash.dataset.remove="";controls.append(trash);
      }
    }
    detail.append(header,el("p","lib-description",usage));
    if(r.modules?.length){
      const members=el("details","lib-modules");
      const search=q.value.trim().toLowerCase();
      const matches=m=>!!search && (m.name+" "+m.version).toLowerCase().includes(search);
      members.open=!!r.modules.find(matches) || r.modules.length<=6;
      members.append(el("summary","",t("包含组件","Included modules")+" · "+r.modules.length));
      const grid=el("ul","");
      for(const m of [...r.modules].sort((a,b)=>Number(matches(b))-Number(matches(a)))){
        const row=el("li","");
        row.dataset.match=String(matches(m));
        row.append(el("span","",m.name),el("small","",m.version));
        grid.append(row);
      }
      members.append(grid);detail.append(members);
    }
    detail.append(facts,addresses,controls);
  }
  function edit(reference=""){
    if(busy)return;
    editing=true;renderRows(false);detail.scrollTop=0;
    const head=el("h3","",t("添加自选依赖","Add a library"));
    const field=(caption,input)=>{
      const group=el("label","lib-field",caption);
      group.append(input);return group;
    };
    const alias=el("input"),name=el("input"),mime=el("select");
    name.placeholder=t("例如：我的绘图库","e.g. My charts");name.maxLength=100;
    alias.type="url";alias.maxLength=2048;alias.placeholder="https://…/library.js";alias.spellcheck=false;
    mime.add(new Option("JavaScript · JS / MJS","text/javascript"));mime.add(new Option("CSS","text/css"));
    alias.value=reference;
    const auto=()=>{
      try{
        const uri=new URL(alias.value),leaf=uri.pathname.split("/").pop()||uri.hostname;
        if(!name.dataset.typed)name.value=decodeURIComponent(leaf).slice(0,100);
        mime.value=/\.css$/i.test(leaf)?"text/css":"text/javascript";
      }catch{}
    };
    name.oninput=()=>name.dataset.typed=name.value?"1":"";alias.oninput=auto;auto();
    const pair=el("div","lib-pair");pair.append(field(t("名称","Name"),name),field(t("文件类型","File type"),mime));
    const warning=el("div","lib-warning");warning.append(icon("shield"),el("span","",t("仅添加你信任的文件。它会在引用此地址的作品内运行。联网获取会连接上方网站。","Add only files you trust. Works referencing this URL can run the file. Fetching contacts the site above.")));
    const approve=el("label","lib-approve"),save=el("input");save.type="checkbox";
    approve.append(save,el("span","",t("保存并加入名单，今后可离线使用","Keep this file for future offline use")));
    const send=action=>{
      if(!name.value.trim()||!alias.value.trim()){tell(errors.LIBRARY_INPUT,true);return}
      void perform({action,name:name.value.trim(),alias:alias.value.trim(),mime:mime.value,temporary:!save.checked});
    };
    const ops=el("div","lib-operations");
    ops.append(button(t("取消","Cancel"),()=>{refresh();hint()}),button(t("选择本地文件","Local file"),()=>send("local"),"","local"),button(t("联网获取","Fetch online"),()=>send("online"),"lib-primary","cloud"));
    detail.replaceChildren(head,field(t("作品引用的完整地址","Exact URL in the work"),alias),pair,warning,approve,ops);
    tell(t("支持单个 JS、MJS 或 CSS 文件，最大 32 MiB。","Single JS, MJS or CSS file up to 32 MiB."));
    alias.focus({preventScroll:true});
  }
  dialog.addEventListener("keydown",event=>event.stopPropagation());
  dialog.addEventListener("click",event=>{if(busy){event.preventDefault();event.stopImmediatePropagation()}},true);
  dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault()});
  const done=new Promise(resolve=>dialog.addEventListener("close",()=>{dialog.remove();resolve(changed)},{once:true}));
  document.body.append(dialog);dialog.showModal();
  await perform({action:"list"});
  if(missing){
    if(/^https:\/\//i.test(missing)){
      const existing=rows.find(r=>r.sources.includes(missing));
      if(existing)choose(existing);else edit(missing);
    }else{q.value=missing;filter();tell(t("这是包名，请核对作品需要的浏览器文件。","This is a package name. Check which browser file the work needs."))}
  }else q.focus();
  return done;
}
