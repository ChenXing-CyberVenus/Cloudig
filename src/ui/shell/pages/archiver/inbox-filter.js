import { directoryShield } from "../../work-trust.js";

const parent = path => path.slice(0,path.lastIndexOf("/"));
const leaf = path => path.slice(path.lastIndexOf("/")+1);

export function inboxCaption(scope, english) {
  if (!scope) return english ? "All folders" : "全部目录";
  const count = scope.trees.length + scope.direct.length;
  if (count > 1) return english ? count+" folders" : "已选 "+count+" 项";
  if (scope.trees.length) return leaf(scope.trees[0]);
  return scope.direct[0] === "Inbox" ? (english ? "Root files" : "根目录文件")
    : leaf(scope.direct[0]) + (english ? " · files" : " · 本层");
}

// A tree covers future children too. A direct choice never includes subfolders.
// Preserve the exact scope on reopen, including a folder that was moved or removed.
export function inboxChoices(host, folders, scope, english, groupName) {
  const trees = new Set(scope?.trees), direct = new Set(scope?.direct);
  const nodes = new Map();
  function ensure(path) {
    if (!nodes.has(path)) {
      const node = { path, count:0, children:[] };
      nodes.set(path,node);
      if (path !== "Inbox") ensure(parent(path)).children.push(node);
    }
    return nodes.get(path);
  }
  const root = ensure("Inbox");
  for (const info of folders) Object.assign(ensure(info.path),info);
  for (const path of [...trees,...direct]) ensure(path);
  const all = document.createElement("input");
  all.type="radio"; all.name=groupName; all.value="all";
  const allLabel = document.createElement("label"), allCopy = document.createElement("span");
  allLabel.className="cloudig-choice inbox-all";
  allCopy.textContent=inboxCaption(null,english);
  allLabel.append(all,allCopy);
  host.append(allLabel);
  const entries = [];
  function render(node, holder, depth, own=false) {
    const branch = !own && node.children.length>0;
    const row = document.createElement("div"), label = document.createElement("label");
    const check = document.createElement("input"), copy = document.createElement("span");
    const path = node.path;
    row.className="inbox-choice";
    row.style.paddingInlineStart=Math.min(5,depth)*15+"px";
    label.className="cloudig-choice cloudig-checkbox";
    label.title=path; check.type="checkbox"; check.value=path;
    check.dataset.scope=own?"direct":"tree";
    const title = path==="Inbox" ? (english?"Inbox root files":"Inbox 根目录文件")
      : own ? (english?"Files here only":"仅本层文件") : leaf(path);
    const text = document.createElement("b");
    text.textContent=title;
    copy.append(text);
    label.append(check,copy);
    if (node.trust && (!own || path==="Inbox")) copy.append(directoryShield(node.trust));
    const count = document.createElement("small");
    copy.append(count);
    row.append(label); holder.append(row);
    const entry={path,own,check,children:[],whole:false};
    const inside = document.createElement("div");
    if (branch) {
      const expand = document.createElement("button");
      expand.type="button"; expand.setAttribute("aria-expanded","true");
      expand.setAttribute("aria-label",(english?"Toggle subfolders of ":"展开或收起子目录 ")+path);
      expand.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 5.5 8 10.5 13 5.5"/></svg>';
      expand.addEventListener("click",()=>{
        inside.hidden=!inside.hidden;
        expand.setAttribute("aria-expanded",String(!inside.hidden));
      });
      row.prepend(expand);
      holder.append(inside);
      if (node.count || direct.has(path)) entry.children.push(render(node,inside,depth+1,true));
      for (const child of node.children) entry.children.push(render(child,inside,depth+1));
    }
    entry.total = branch ? entry.children.reduce((n,c)=>n+c.total,0) : node.count;
    count.textContent=String(entry.total);
    check.addEventListener("change",()=>{ set(entry,check.checked); sync(); });
    return entry;
  }
  for (const node of nodes.values()) node.children.sort((a,b)=>a.path.localeCompare(b.path));
  // Direct-only selections on folders that have become leaves stay direct.
  entries.push(render(root,host,0,true));
  for (const node of root.children) entries.push(render(node,host,0));
  function set(entry,checked) {
    entry.whole=checked;
    entry.check.checked=checked;
    entry.check.indeterminate=false;
    for (const child of entry.children) set(child,checked);
  }
  function restore(entry) {
    if (entry.own ? direct.has(entry.path) : trees.has(entry.path)) set(entry,true);
    else if (!entry.children.length && direct.has(entry.path)) {
      entry.check.checked=true;
    } else entry.children.forEach(restore);
  }
  function update(entry) {
    if (!entry.children.length) return;
    entry.children.forEach(update);
    entry.check.checked=entry.children.every(c=>c.check.checked);
    entry.check.indeterminate=!entry.check.checked && entry.children.some(c=>c.check.checked||c.check.indeterminate);
    if (!entry.check.checked) entry.whole=false;
  }
  function sync() {
    entries.forEach(update);
    all.checked=!entries.some(e=>e.check.checked||e.check.indeterminate);
  }
  all.addEventListener("change",()=>{entries.forEach(e=>set(e,false));sync();});
  entries.forEach(restore);
  sync();
  return () => {
    const next={trees:[],direct:[]};
    function collect(entry) {
      if (entry.whole && entry.check.checked && !entry.own) next.trees.push(entry.path);
      else if (!entry.children.length && entry.check.checked) next.direct.push(entry.path);
      else entry.children.forEach(collect);
    }
    entries.forEach(collect);
    return next.trees.length || next.direct.length ? next : null;
  };
}
