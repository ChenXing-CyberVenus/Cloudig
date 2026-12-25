// The shell supplies trust decisions. Untrusted archive markup never creates a decision.
let app;
const grants = new Set();
export function configureWorkTrust(shell) { app = shell; }
const tr = (zh, en) => app?.english() ? en : zh;
const levels = ["trusted","standard","untrusted"];
const name = level => ({
  trusted:tr("信任","Trusted"), standard:tr("常规","Standard"), untrusted:tr("不信任","Untrusted")
})[level] ?? tr("常规","Standard");
const detail = level => ({
  trusted:tr("自动运行代码作品，联网须确认。","Code runs automatically. Going online requires confirmation."),
  standard:tr("手动运行代码作品，联网须确认。","Run code manually. Going online requires confirmation."),
  untrusted:tr("只读静态内容与源码，禁止代码运行与联网。","View static content and source code only. No code execution or network access.")
})[level];
function explainTrust(){
  const d=modal("guide",tr("文件信任等级说明","File trust levels"));
  for(const level of levels){
    const row=el("section","trust-level-info"),copy=el("div");
    copy.append(el("strong","",name(level)),el("p","",detail(level)));row.append(shield(level),copy);d.body.append(row);
  }
  const rules=el("section","trust-rules");
  for(const [heading,copy] of [
    [tr("等级跟着文件走","Files keep their level"),tr("新文件初次加入时采用所在目录的默认等级。首次解析时，对话沿用来源文件当前生效的等级。移动文件不会改变它自身的等级。","New files take their folder’s default. On first parse, conversations take the source’s effective level. Moving a file preserves its own level.")],
    [tr("不信任目录强制隔离","Untrusted folders isolate their contents"),tr("本目录和所有子目录中的文件一律按“不信任”处理。把信任文件移入后，不能运行代码或联网。移出隔离范围后，恢复文件自身的等级。","All files in an untrusted folder and its subfolders are read-only. Even trusted files cannot run code or go online there. Move them outside isolation to restore their own level.")],
    [tr("盾牌显示当前等级","The shield shows the effective level"),tr("点文件盾牌可查看和修改文件自身等级。更改目录设置时，只有勾选“同时修改”才会改写已有文件的等级。","Select a file’s shield to check or change its own level. Folder settings change existing files only when you choose to apply them to those files.")]
  ]){
    rules.append(el("strong","",heading),el("p","",copy));
  }
  d.body.append(rules);
  d.body.append(el("p","trust-guide-tip",tr("点击“在线地图”“联网播放”或“联网查看”，即确认此次联网。","Choosing Load map, Play online or Preview online confirms that connection.")));
  d.cancel.textContent=tr("知道了","Got it");d.cancel.className="trust-primary";d.show();
}
function el(tag,cls,text) {
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text)e.textContent=text;
  return e;
}
function button(label,act,cls="") {
  const b=el("button",cls,label);b.type="button";
  b.addEventListener("click",e=>{e.preventDefault();e.stopPropagation();act(e)});return b;
}
export function directoryShield(level){
  const icon=shield(level);
  icon.title=name(level);
  return icon;
}
function shield(level){
  const host=el("span","trust-shield");
  host.dataset.level=level;
  const ns="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(ns,"svg");svg.setAttribute("viewBox","0 0 24 24");svg.setAttribute("aria-hidden","true");
  const path=(d,cls)=>{const p=document.createElementNS(ns,"path");p.setAttribute("d",d);p.setAttribute("class",cls);svg.append(p)};
  path("M12 2 21 5.6V12Q20 18.7 12 22 4 18.7 3 12V5.6Z","outline");
  path(level==="trusted"?"m7.5 11.5 3.1 3 6-6":level==="untrusted"?"M8 11h8v5H8z M9.5 11V9a2.5 2.5 0 1 1 5 0v2":"M12 6v11","mark");
  host.append(svg);return host;
}
function modal(type,title,sub){
  const dialog=el("dialog","work-trust-dialog");
  dialog.dataset.trustDialog=type;
  const h=el("h2","",title), head=el("header"), body=el("div","trust-form"), footer=el("footer");
  const error=el("p","trust-error");error.setAttribute("role","alert");
  const cancel=button(tr("取消","Cancel"),()=>dialog.close());
  const close=button("×",()=>dialog.close(),"trust-dismiss");close.setAttribute("aria-label",tr("关闭","Close"));
  head.append(h);
  if(["file","batch","directory","run"].includes(type)){
    const help=button("",explainTrust,"trust-help");
    const icon=el("span","","?");icon.setAttribute("aria-hidden","true");
    help.append(icon,el("span","",tr("信任规则","Trust rules")));
    help.setAttribute("aria-label",tr("文件信任等级说明","File trust levels"));
    help.setAttribute("aria-haspopup","dialog");head.append(help);
  }
  head.append(close);footer.append(cancel);dialog.append(head);
  if(sub)dialog.append(el("p","trust-sub",sub));dialog.append(body,error,footer);
  dialog.setAttribute("aria-label",title);
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  dialog.addEventListener("keydown",e=>e.stopPropagation());
  const commit=(label,fn)=>{
    const save=button(label,async()=>{
      if(dialog.inert)return;
      dialog.inert=true;error.textContent="";
      if(type==="batch")save.textContent=tr("正在核对文件…","Checking files…");
      try{await fn();dialog.close("saved")}
      catch(e){error.textContent=e.message||String(e)}
      finally{dialog.inert=false;save.textContent=label}
    },"trust-primary");
    footer.append(save);return save;
  };
  return {dialog,body,footer,cancel,commit,show:()=>{document.body.append(dialog);dialog.showModal();cancel.focus()}};
}
function check(host,label){
  const line=el("label","trust-check"), input=el("input");input.type="checkbox";line.append(input,el("span","",label));host.append(line);return input;
}
function trustWarning(scope) {
  const copy = scope === "folder"
    ? tr("新加入的文件可能在阅读时自动运行代码。请勿将来源不明的文件放入此目录。","New files may run code automatically when opened. Only put files from trusted sources in this folder.")
    : scope === "batch"
    ? tr("请逐一核对所选文件的来源。作品可能仿冒登录页面，请勿输入密码或密钥。","Check the source of every selected file. A work could imitate a sign-in page. Never enter passwords or keys.")
    : tr("请确认文件来源可靠。作品可能仿冒登录页面，请勿输入密码或密钥。","Check that you trust the file’s source. A work could imitate a sign-in page. Never enter passwords or keys.");
  const warning=el("span","trust-warning",copy);
  warning.setAttribute("role","note");
  warning.hidden=true;
  return warning;
}
function choices(host,initial,scope,onChange){
  const set=el("div","trust-choices");let current=initial;
  const warning=trustWarning(scope);
  const select=value=>{
    current=value;
    warning.hidden=value!=="trusted";
    for(const item of set.children)item.setAttribute("aria-pressed",String(item.dataset.level===value));
  };
  for(const level of levels){
    const b=button("",()=>{select(level);onChange?.(level)});b.dataset.level=level;
    const copy=el("span");copy.append(el("strong","",name(level)),el("small","",detail(level)));
    b.append(shield(level),copy);set.append(b);
  }
  select(current);host.append(set,warning);
  return {get:()=>current,set:select,allowTrusted(value){
    const trusted=set.querySelector('button[data-level="trusted"]');
    trusted.hidden=trusted.disabled=!value;
    if(!value&&current==="trusted")select("standard");
  }};
}
async function changeTrust(source,keys,level){
  await app.request(source?"archiver.trust.set":"reader.trust.set",{[source?"sources":"archives"]:keys,level});
  grants.clear();await app.refresh(source?"source":"archive",keys,level);
}
export function batchTrustButton(kind,root,signal){
  const source=kind==="source";
  let selected=[];
  const open=()=>{
    const rows=selected.filter(row=>row.status!=="missing");
    if(!rows.length)return;
    if(rows.length===1&&selected.length===1){edit(rows[0],kind);return;}
    const count=rows.length, skipped=selected.length-count;
    const scope=source?tr("已选 "+count+" 个来源文件","Selected "+count+" source files"):tr("已选 "+count+" 篇对话","Selected "+count+" conversations");
    const d=modal("batch",tr("信任设置","Set trust for selection"),scope);
    // One atomic operation: never elevate just a prefix if the next request fails.
    const keys=rows.map(row=>row.capability);
    if(count>(source?1000:2000)){
      d.body.append(el("p","trust-note",tr("所选条目过多，请减少数量后分批设置。尚未修改任何文件。","Select fewer items and apply in batches. No files changed.")));
      d.show();return;
    }
    const summary=el("details","trust-selected");
    summary.append(el("summary","",tr("核对所选条目","Review selection")));
    const items=el("div","trust-selected-items");items.dataset.scrollRegion="";
    const showRows=()=>{
      if(!summary.open||items.childElementCount)return;
      const fragment=document.createDocumentFragment();
      for(const row of rows){
        const entry=el("p","");entry.append(shield(row.trust),el("span","",row.title||row.filename));fragment.append(entry);
      }
      items.append(fragment);
    };
    summary.addEventListener("toggle",showRows);
    summary.append(items);d.body.append(summary);
    if(skipped)d.body.append(el("p","trust-note",tr("已跳过 "+skipped+" 个缺失的文件。","Skipped "+skipped+" missing files.")));
    const locked=rows.filter(row=>row.isolated_by).length;
    if(locked)d.body.append(el("p","trust-isolation",tr("其中 "+locked+" 项处于目录隔离中。更改文件等级后，移出隔离范围才会生效。",locked+" item(s) are isolated. Their new levels take effect outside isolation.")));
    const select=choices(d.body,null,"batch",()=>{save.disabled=false});
    d.body.append(el("p","trust-note",source?tr("仅影响新解析的对话。已有对话不变。","New conversations from these files use this level. Existing conversations keep theirs."):tr("只调整所选对话，来源文件和目录的等级不变。","Only selected conversations change. Sources and folders keep their levels.")));
    const save=d.commit(tr("应用到 "+count+" 项","Apply to "+count),()=>changeTrust(source,keys,select.get()));
    save.disabled=true;d.show();
  };
  const action=root.querySelector('[data-trust-batch="'+kind+'"]');
  action.addEventListener("click",e=>{e.stopPropagation();open()},{signal});
  return {render(selection,known,busy){
    selected=[...selection].map(k=>known.get(k)).filter(Boolean);
    const count=selected.filter(r=>r.status!=="missing").length;
    action.disabled=busy||!count;
    action.title=count?tr("设置信任等级","Set trust level")+" · "+count:tr("请先勾选条目","Select items first");
  }};
}
function edit(row,kind){
  const source=kind==="source", level=row.file_trust??row.trust??"standard";
  const d=modal("file",tr("文件信任等级","File trust level"),row.title||row.filename);
  if(row.isolated_by){
    const info=el("div","trust-isolation");
    const title=el("strong","",tr("当前生效：不信任","Effective level: Untrusted"));
    title.prepend(shield("untrusted"));
    info.append(title,el("p","",tr("隔离目录","Isolation folder")+" · "+row.isolated_by),
      el("p","",tr("下方是文件自身的等级。移出隔离范围后生效。","The level below applies once the file leaves isolation.")));
    d.body.append(info);
  }
  const select=choices(d.body,level,"file");
  d.body.append(el("p","trust-note",source?tr("仅影响新解析的对话。已有对话请在档案区设置。","New conversations from this file use this level. Set existing conversations separately in Archiver."):tr("移动对话后，等级不变。","Applies to the whole conversation, even after moving it.")));
  d.commit(tr("保存","Save"),()=>changeTrust(source,[row.capability],select.get()));d.show();
}
export function trustBadge(row,kind="archive",wide=false){
  const level=row.trust??"standard",label=tr("设置信任等级","Set trust level")+" · "+name(level);
  const badge=button("",()=>{if(!row.example)edit(row,kind)},"work-trust-badge");
  const hint=row.isolated_by ? tr("文件等级","File level")+" · "+name(row.file_trust)+"\n"+tr("当前生效","Effective")+" · "+name(level)+"\n"+tr("隔离目录","Isolation folder")+" · "+row.isolated_by : label+" · "+detail(level);
  badge.dataset.level=level;badge.title=hint;badge.setAttribute("aria-label",hint);
  badge.addEventListener("keydown",e=>e.stopPropagation());
  badge.append(shield(level));if(wide)badge.append(el("span","",name(level)));
  if(row.example)badge.disabled=true;
  return badge;
}
export function readingTrust(row,receipt={}){
  const level=receipt.isolated_by ? "untrusted" : receipt.level ?? "standard";
  const key=JSON.stringify([row.capability,receipt.key]);
  const policy={
    level,isolated:Boolean(receipt.isolated_by),manage:app?.libraries,badge:()=>trustBadge({...row,trust:level,isolated_by:receipt.isolated_by,file_trust:receipt.file_trust},"archive",true),
    request:async(title,signal)=>{
      if(signal.aborted||level==="untrusted")return false;
      if(level==="trusted"||grants.has(key))return true;
      const d=modal("run",tr("运行这件作品？","Run this work?"),title);
      const info=el("strong","trust-scope");info.append(shield(level),el("span","",name(level)));d.body.append(info);
      d.body.append(el("p","",tr("继续会运行文件里的代码。作品可能仿冒登录页面或诱导下载。请勿在作品中输入密码或密钥。","Continuing runs code from this file. It could imitate a login page or prompt a download. Never enter passwords or keys in a work.")));
      d.body.append(el("p","trust-note",detail(level)));
      const skip=check(d.body,tr("本次使用期间，本篇对话不再提示运行","Skip run prompts for this conversation until you close Cloudig"));
      d.commit(tr("运行作品","Run work"),async()=>{
        if(signal.aborted)return;
        if(skip.checked)grants.add(key);
      });
      const abort=()=>d.dialog.close();
      signal.addEventListener("abort",abort,{once:true});
      const outcome=new Promise(resolve=>d.dialog.addEventListener("close",()=>{
        signal.removeEventListener("abort",abort);resolve(!signal.aborted&&d.dialog.returnValue==="saved");
      },{once:true}));
      d.show();return outcome;
    }
  };
  return policy;
}
function directorySelect(host,dirs){
  const sel=el("select");sel.setAttribute("aria-label",tr("目录","Directory"));
  for(const {path,trust,level} of dirs)sel.add(new Option(path+"   ·   "+name(trust??level),path));
  host.append(sel);return sel;
}
export async function chooseInbox(){
  const dirs=(await app.request("trust.directories",{})).directories.filter(d=>/^Inbox(?:\/|$)/u.test(d.path));
  if(dirs.length<2)return "Inbox";
  const d=modal("import",tr("导入到哪个目录？","Import destination"),tr("新文件会使用所选目录的信任等级。","New files use the selected folder’s trust level."));
  const sel=directorySelect(d.body,dirs);sel.value="Inbox";
  const warning=trustWarning("folder");d.body.append(warning);
  const update=()=>{warning.hidden=dirs.find(dir=>dir.path===sel.value)?.trust!=="trusted"};
  sel.addEventListener("change",update);update();
  d.commit(tr("导入","Import"),async()=>{});d.show();
  return new Promise(resolve=>d.dialog.addEventListener("close",()=>resolve(d.dialog.returnValue==="saved"?sel.value:null),{once:true}));
}
// Shared by both directory creators. Empty means inherit, not an explicit
// Standard override, including beneath an Untrusted folder.
export function directoryTrustPicker(parentLevel="standard"){
  const field=el("label","directory-trust-field");
  const label=el("span","",tr("信任等级","Trust level")),warning=trustWarning("folder");
  const control=el("span","directory-trust-control"),select=el("select","");
  select.dataset.newDirectoryTrust="";
  for(const value of ["",...levels]){
    const option=el("option","",value?name(value):tr("沿用上级目录","Inherit from parent"));
    option.value=value;select.append(option);
  }
  const paint=()=>{
    const level=select.value||parentLevel;
    const icon=shield(level);
    warning.hidden=level!=="trusted";
    control.replaceChild(icon,control.firstElementChild);
    select.title=select.value?detail(select.value):tr("新目录跟随上级目录的信任等级。","Use the parent folder’s trust level.");
  };
  control.append(shield("standard"),select);field.append(label,control,warning);
  select.addEventListener("change",paint);paint();
  return {field,get:()=>select.value||null,reset(){select.value="";paint()}};
}
export function directoryTrustBadge(directory,onSaved){
  const path="Conversations/"+directory.name;
  const level=directory.trust??"standard";
  const action=button(name(level),()=>openDirectoryTrust(path,{single:true,onSaved}).catch(app.error),"directory-row-trust");
  action.dataset.level=level;
  action.prepend(shield(level));
  action.title=directory.name+" · "+tr("设置信任等级","Set trust level")+" · "+name(level);
  action.setAttribute("aria-label",action.title);
  action.setAttribute("aria-haspopup","dialog");
  return action;
}
export function trustManagerButton(getName,onSaved){
  const action=button(tr("目录信任等级","Folder trust"),()=>{
    const selected=getName?.();
    openDirectoryTrust(selected?"Conversations/"+selected:"Conversations",{onSaved}).catch(app.error);
  },"trust-link");
  action.setAttribute("aria-haspopup","dialog");return action;
}
const folderName=path=>({
  Inbox:tr("解析文件夹","Inbox"),
  Conversations:tr("档案文件夹","Conversations"),
  Archives:tr("归档文件夹","Archives")
})[path]??path.split("/").at(-1);
export async function openDirectoryTrust(initial="Inbox",{single=false,onSaved}={}){
  const dirs=(await app.request("trust.directories",{})).directories;
  const folders=new Map(dirs.map(info=>[info.path,info]));
  if(!folders.has(initial))throw Error(tr("找不到所选目录，请刷新后再试。","Folder not found. Refresh and try again."));
  const inbox=initial==="Inbox"||initial.startsWith("Inbox/");
  const d=modal("directory",inbox?tr("管理目录 · 解析区","Manage Inbox folders"):tr("目录信任等级","Folder trust"));
  const layout=el("div","trust-layout"),side=el("div","trust-tree"),panel=el("section","trust-panel");
  const list=el("div","trust-folders");
  list.dataset.scrollRegion="";
  side.append(el("strong","trust-tree-label",tr("选择目录","Choose a folder")),list);
  const heading=el("div","trust-folder-heading"),title=el("strong",""),bar=el("div","trust-folder-actions");
  heading.append(title,bar);
  if(single){
    d.dialog.dataset.single="";
    d.body.append(panel);
  }else{
    layout.append(side,panel);d.body.append(layout);
  }
  const note=el("p","trust-note"),guide=el("p","trust-note");
  panel.append(heading,note);
  const isolation=el("p","trust-isolation");
  panel.append(isolation);
  const showRule=()=>{
    const parent=current.path.slice(0,Math.max(0,current.path.lastIndexOf("/")));
    const blocker=folders.get(parent)?.isolated_by;
    isolation.hidden=!blocker&&select.get()!=="untrusted";
    isolation.textContent=blocker
      ?tr("上级目录 "+blocker+" 已隔离。此处设置的默认等级不能解除隔离。","Isolated by "+blocker+". This default cannot override the parent folder.")
      :tr("本目录及子目录内禁止运行代码和联网。移出后恢复文件自身等级。","No code or network access in this folder or its subfolders. Files regain their own level when moved out.");
  };
  const select=choices(panel,"standard","folder",()=>{inherit.checked=false;showRule()});
  const inherit=check(panel,tr("跟上级目录使用相同的等级","Use the parent folder’s level"));
  const apply=check(panel,tr("同时修改这个目录和子目录中已有的文件","Also change existing files in this folder and its subfolders"));
  const group=new Map(),buttons=new Map();
  for(const info of dirs){
    const parent=info.path.slice(0,Math.max(0,info.path.lastIndexOf("/")));
    if(!group.has(parent))group.set(parent,[]);
    group.get(parent).push(info);
  }
  const pick=(info,depth=0)=>{
    const b=button("",()=>{if(current!==info)refresh(info)},"trust-folder");
    b.dataset.folder=info.path;
    b.title=info.path+" · "+name(info.trust??info.level);
    const caption=el("span","trust-folder-name",folderName(info.path));
    const level=el("span","trust-folder-level",name(info.trust??info.level));level.prepend(shield(info.trust??info.level));level.title=tr("设置信任等级","Set trust level");
    if(depth){
      b.classList.add("trust-subfolder");
      caption.style.paddingInlineStart=Math.min(depth,4)*12+"px";
    }
    b.append(caption,level);buttons.set(info.path,b);list.append(b);
    for(const child of group.get(info.path)??[])pick(child,depth+1);
  };
  let current;
  const refresh=info=>{
    if(current)buttons.get(current.path)?.setAttribute("aria-pressed","false");
    current=info;
    buttons.get(info.path)?.setAttribute("aria-pressed","true");
    const [root,...parts]=info.path.split("/");
    title.textContent=parts.length?[folderName(root),...parts].join(" / "):tr(folderName(root)+" · "+root,root);
    guide.textContent=root==="Inbox"
      ?tr("新导入的文件及首次解析出的对话沿用所选等级。","New imports use this level. Conversations first parsed from them keep that level.")
      :tr("新文件采用目录默认等级。解析时沿用来源等级，移动时保留文件自身等级。","New files take this default. Parsed conversations inherit the source level. Moved files keep their own.");
    title.title=info.path;
    inherit.parentElement.hidden=!info.allowTrusted;
    inherit.checked=info.allowTrusted&&!info.own;apply.checked=false;
    select.allowTrusted(info.allowTrusted);select.set(info.level);
    showRule();
    inherit.onchange=()=>{if(inherit.checked)select.set(folders.get(info.path.slice(0,info.path.lastIndexOf("/"))).level);showRule()};
    note.textContent=!info.allowTrusted
      ?tr("最外层目录最高只能选“常规”。如需信任，请新建或选择一个子目录，或点文件旁的盾牌单独设置。","Root folders allow Standard or Untrusted. To trust files, create or choose a subfolder, or select the shield beside an individual file.")
      :info.pending?tr("请在这台电脑上重新确认是否信任此目录。","Confirm on this device before trusting this folder."):"";
    bar.replaceChildren();
    const action=(code,label)=>{
      const path=info.path;
      const edit=modal("folder",label,path);
      const picker=code==="create"?directoryTrustPicker(info.level):null;
      const field=el("input");field.type="text";field.maxLength=120;field.placeholder=tr("目录名称","Directory name");
      if(code==="rename")field.value=path.split("/").pop();
      if(code!=="delete")edit.body.append(field);
      if(picker)edit.body.append(picker.field);
      edit.commit(label,async()=>{
        const name=field.value.trim();
        if(code!=="delete"&&!name)throw Error(field.placeholder);
        await app.request("trust.directory.update",{action:code,path,...(code!=="delete"?{name}:{}),...(picker?{level:picker.get()}:{})});
        const parent=path.slice(0,path.lastIndexOf("/"));
        d.dialog.close();await app.refresh("source");await openDirectoryTrust(code==="create"?path+"/"+name:code==="rename"?parent+"/"+name:parent);
      });edit.show();if(code!=="delete")field.focus();
    };
    if(/^Inbox(?:\/|$)/u.test(info.path)){
      for(const [code,label] of [["create",info.path==="Inbox"?tr("新建目录","New folder"):tr("新建子目录","New subfolder")],["rename",tr("重命名","Rename")],["delete",tr("删除空目录","Remove empty folder")]]){
        if(code==="create"||info.path!=="Inbox")bar.append(button(label,()=>action(code,label),"trust-link"));
      }
    }
  };
  if(!single){
    for(const key of inbox?["Inbox"]:["Conversations","Archives"])if(folders.has(key))pick(folders.get(key));
  }
  refresh(folders.get(initial));
  (single?panel:side).append(guide);
  d.commit(tr("保存","Save"),async()=>{
    await app.request("trust.directory.update",{action:"level",path:current.path,level:inherit.checked?null:select.get(),apply:apply.checked});
    grants.clear();
    if(onSaved)onSaved((await app.request("trust.directories",{})).directories);
    await app.refresh(inbox?"source":"archive");
  });d.show();
  buttons.get(initial)?.scrollIntoView({block:"nearest"});
}
