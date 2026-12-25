// The session scanner has its own source folder. This control only ever names
// an existing directory inside the current library's Inbox.
export function importDestination(doc, english, getFolders, manage) {
  const tr = (zh, en) => english() ? en : zh;
  let selected = "Inbox", select, warning, manager;
  const refresh = () => {
    if (!select || select.disabled) return;
    const rows = (getFolders?.() ?? []).filter(f => /^Inbox(?:\/|$)/u.test(f.path));
    if (!rows.some(f => f.path === "Inbox")) rows.unshift({path:"Inbox",trust:"standard"});
    const names = {trusted:tr("信任","Trusted"), standard:tr("常规","Standard"), untrusted:tr("不信任","Untrusted")};
    select.replaceChildren();
    for (const row of rows) {
      const option = doc.createElement("option");
      option.value = row.path;
      option.textContent = row.path + "  ·  " + (names[row.trust] ?? names.standard);
      select.append(option);
    }
    if (!rows.some(row=>row.path===selected)) selected="Inbox";
    select.value=selected;
    select.title=selected;
    warning.hidden=rows.find(row=>row.path===selected)?.trust!=="trusted";
  };
  function render() {
    const bar=doc.createElement("div"),label=doc.createElement("label");
    bar.className="import-destination";
    select=doc.createElement("select");
    select.dataset.inboxTarget="";
    label.append(tr("导入到","Import to"),select);
    select.onchange=()=>{selected=select.value;refresh()};
    bar.append(label);
    if(manage){
      manager=doc.createElement("button");
      manager.type="button";
      manager.textContent=tr("管理目录","Manage folders");
      manager.onclick=()=>manage();
      bar.append(manager);
    }
    warning=doc.createElement("span");
    warning.textContent=tr("信任目录内的作品可能自动运行，请确认文件来源可靠。","Works in trusted folders may run automatically. Check the source first.");
    bar.append(warning);
    refresh();
    return bar;
  }
  return {render,refresh,get path(){return selected},disable(b){if(select)select.disabled=b;if(manager)manager.disabled=b}};
}
