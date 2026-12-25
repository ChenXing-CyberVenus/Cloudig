// A picker session owns only opaque keys. Filesystem paths never come from page input.
export function showLocalAgentSessions({
  host,
  language,
  platform,
  sessions,
  importSession,
  pickAgentDirectory,
  refreshAgents,
  destination,
  revealInbox,
  showImported,
  manual,
  back,
  signal,
}) {
  const doc = host.ownerDocument,
    en = language === "en",
    t = (zh, eng) => (en ? eng : zh);
  const make = (tag, cls = "", copy = "") => {
    const n = doc.createElement(tag);
    n.className = cls;
    n.textContent = copy;
    return n;
  };
  const button = (copy, fn, cls = "local-session-action") => {
    const b = make("button", cls, copy);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  };
  const head = make("header", "archiver-json-heading"),
    intro = make("div", "archiver-json-intro");
  const h = make("h1", "", platform.name),
    caption = make(
      "p",
      "",
      t(
        "选择本机对话导入解析区，原文件保留在原处。",
        "Select local sessions to copy into Inbox. The originals stay in place.",
      ),
    );
  intro.append(h, caption);
  head.append(intro);
  const toolbar = make("div", "local-session-tools"),
    search = make("input"),
    scope = make("select"),
    filter = make("select"),
    all = make("input"),
    allLabel = make("label");
  search.type = "search";
  search.placeholder = t("搜索对话", "Search sessions");
  search.setAttribute("aria-label", search.placeholder);
  const scopes={main:t("主会话","Main"),archived:t("已归档","Archived"),subagent:t("子代理","Subagents"),review:t("后台审批","Background reviews")};
  const kind=row=>row.kind||(row.parent?"subagent":"main");
  scope.setAttribute("aria-label",t("会话类型","Session type"));
  scope.hidden=true;
  function groupRows(){
    const prior=scope.value;
    scope.replaceChildren();
    for(const [key,name] of Object.entries(scopes)){
      const size=rows.filter(r=>kind(r)===key).length;
      if(!size)continue;
      const option=make("option","",name+" · "+size);
      option.value=key;scope.append(option);
    }
    if([...scope.options].some(o=>o.value===prior))scope.value=prior;
    scope.hidden=scope.options.length===0||scope.options.length===1&&scope.value==="main";
  }
  const states = {
    all: t("全部状态", "All statuses"),
    new: t("未导入", "New"),
    imported: t("已导入", "Imported"),
    updated: t("有更新", "Updated"),
    parsed: t("已解析", "Parsed"),
  };
  filter.setAttribute("aria-label", t("导入状态", "Import status"));
  for (const [value, copy] of Object.entries(states)) {
    const option = make("option", "", copy);
    option.value = value;
    filter.append(option);
  }
  all.type = "checkbox";
  allLabel.append(all, doc.createTextNode(t("全选", "Select all")));
  const body = make("div", "archiver-json-groups ag-session-list"),
    notice = make("p", "local-session-status"),
    count = make("span", "local-session-count");
  body.dataset.scrollRegion = "";
  notice.setAttribute("role", "status");
  const meter=make("progress","local-session-progress");
  meter.setAttribute("aria-label",t("本机会话处理进度","Local session progress"));
  meter.hidden=true;
  const phases={
    discover:t("查找会话","Finding sessions"),snapshot:t("读取会话快照","Reading snapshot"),
    collect:t("收集步骤和附件","Collecting steps and files"),compress:t("打包会话","Packing files"),
    validate:t("校验并合并分片","Checking and joining parts"),read:t("读取原件","Reading file"),
    save:t("写入解析区","Saving to Inbox"),verify:t("核对写入内容","Verifying copy"),
    finish:t("登记导入结果","Recording import"),refresh:t("刷新解析区","Refreshing Inbox")
  };
  const amount=n=>n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.ceil(n/1024)+" KiB";
  function advance({phase,completed=0,total=0},prefix=""){
    if(!busy||signal.aborted||controller?.signal.aborted||!Object.hasOwn(phases,phase))return;
    const display=["read","validate","save"].includes(phase)?amount:String;
    const detail=total>0?" · "+display(Math.min(total,completed))+" / "+display(total):completed>0?" · "+completed:"…";
    status(prefix+phases[phase]+detail);
    meter.setAttribute("aria-valuetext",notice.textContent);
    if(total>0){meter.max=total;meter.value=Math.min(total,completed)}
    else meter.removeAttribute("value");
  }
  const selected = new Set();
  let rows = [],
    visible = [],
    shown = 100,
    busy = false,
    rev = 0,
    controller;
  const footer = make("footer", "local-session-footer"),
    prev = button(t("← 返回平台列表", "← Back to platforms"), back,"session-back"),
    file = button(t("手动选择文件", "Choose files"), manual);
  const apply = button(t("导入所选", "Import selected"), submit, "cloudig-button cloudig-button-filled");
  const folder = button(t("选择来源目录", "Source folder"), () => choose(false)),
    reset = button(t("恢复默认目录", "Default folder"), () => choose(true));
  const reload = button(t("刷新", "Refresh"), () => load());
  reset.hidden = true;
  toolbar.append(search, scope, filter, allLabel, reload);
  const result=make("div","local-session-feedback");
  const view=button(t("查看本次导入","Show in Inbox"),()=>showImported?.(lastImport,titles),"session-show-import");
  let lastImport=[],titles=new Map();
  view.hidden=true;
  result.append(notice,view);
  head.append(prev);
  footer.append(file, folder, reset, count, apply);
  host.replaceChildren(head,...(destination?[destination.render()]:[]),toolbar,result,meter,body,footer);
  function update() {
    const n = selected.size,
      eligible = visible.filter((r) => !r.error).length;
    all.checked = eligible > 0 && n === eligible;
    all.indeterminate = n > 0 && n < eligible;
    all.disabled = busy || !eligible;
    apply.disabled = busy || !selected.size;
    count.textContent = en
      ? selected.size + " / " + visible.length + " selected"
      : "已选 " + selected.size + " / " + visible.length;
  }
  function setBusy(b) {
    busy = b;
    body.inert = b;
    prev.disabled=b&&!!footer.querySelector(".session-stop");
    destination?.disable(b);
    if(!b)destination?.refresh();
    meter.hidden=!b;
    meter.removeAttribute("value");
    body.setAttribute("aria-busy",String(b));
    for (const x of [search,scope, filter, reload, folder, reset, file]) x.disabled = b;
    update();
  }
  function status(msg) {
    notice.textContent = msg;
    notice.hidden = !msg;
  }
  function draw(append = false) {
    const q = search.value.trim().toLowerCase();
    if (!append) {
      visible = rows.filter(
        (r) => (!scope.value||kind(r)===scope.value)&&(filter.value === "all" || filter.value === r.status) && r.title.toLowerCase().includes(q),
      );
      shown = 100;
      body.replaceChildren();
      body.scrollTop = 0;
    }
    const frag = doc.createDocumentFragment();
    for (const item of visible.slice(append ? shown - 100 : 0, shown)) {
      const fallback = item.parent ? scopes[kind(item)] : t("对话", "Session");
      const readable = /^[\da-f]{8}(?:-[\da-f]+){4}$/iu.test(item.title)
        ? fallback + " · " + item.title.slice(0, 8)
        : item.title;
      const row = make("article", "ag-session-row"),
        box = make("input"),
        title = make("strong", "", readable),
        detail = make("small"),
        badge = make("span", "local-session-badge");
      row.dataset.agSession = item.key;
      box.type = "checkbox";
      box.checked = selected.has(item.key);
      box.disabled = !!item.error;
      title.title = item.title;
      box.setAttribute("aria-label",item.title);
      row.addEventListener("click",e=>{if(!e.target.closest("input,button"))box.click()});
      box.addEventListener("change", () => {
        if (box.checked) selected.add(item.key);
        else selected.delete(item.key);
        update();
      });
      const dt = new Date(item.modified);
      detail.textContent = [
        item.parent ? scopes[kind(item)] : "",
        item.parts>1?(en?item.parts+" parts":item.parts+" 个分片"):"",
        item.complete ? "" : t("简版", "Compact"),
        Number.isFinite(+dt)
          ? dt.toLocaleString(en ? "en-US" : "zh-CN", { dateStyle: "medium", timeStyle: "short" })
          : "",
        item.bytes
          ? item.bytes >= 1048576
            ? (item.bytes / 1048576).toFixed(1) + " MiB"
            : Math.ceil(item.bytes / 1024) + " KiB"
          : "",
      ]
        .filter(Boolean)
        .join(" · ");
      badge.textContent = item.error ? t("缺片", "Incomplete") : states[item.status];
      badge.dataset.status = item.status;
      row.append(box, title, detail, badge);
      if(item.savedPath&&revealInbox){
        const path=make("span","session-path",item.savedPath);
        const locate=button(t("定位文件","Show in folder"),async()=>{
          try{await revealInbox(item.savedPath)}
          catch{status(t("文件已移动或无法打开所在目录，请刷新。","File moved or folder unavailable. Refresh the list."))}
        },"session-locate");
        path.title=item.savedPath;
        locate.setAttribute("aria-label",locate.textContent+" · "+item.savedPath);
        row.append(path,locate);
      }
      if (item.error) row.append(make("small", "local-session-error", item.error));
      frag.append(row);
    }
    if (visible.length > shown) {
      const more = button(t("显示更多", "Show more"), () => {
        more.remove();
        shown += 100;
        draw(true);
      });
      frag.append(more);
    }
    if (!visible.length && !busy)
      frag.append(
        make(
          "p",
          "local-session-empty",
          rows.length
            ? t("没有匹配的对话", "No matching sessions.")
            : t(
                "未找到本机对话。可选择对话目录或手动选择文件。",
                "No sessions found. Choose a sessions folder or select files manually.",
              ),
        ),
      );
    body.append(frag);
    update();
  }
  search.oninput = filter.onchange = scope.onchange = () => {selected.clear();draw()};
  all.onchange = () => {
    for (const item of visible)
      if (!item.error) {
        if (all.checked) selected.add(item.key);
        else selected.delete(item.key);
      }
    draw();
  };
  async function choose(clear) {
    try {
      const result = await pickAgentDirectory(platform.id, clear);
      if (!signal.aborted && !result?.cancelled) await load();
    } catch (e) {
      status(e.message);
    }
  }
  signal.addEventListener("abort", () => controller?.abort(), { once: true });
  async function load() {
    const id = ++rev;
    controller?.abort();
    controller = new AbortController();
    rows = [];
    selected.clear();
    body.replaceChildren();
    setBusy(true);
    status(t("正在查找本机对话…", "Finding local sessions…"));
    try {
      let snapshot,
        total,
        problems = [];
      do {
        const page = await sessions(
          { platform: platform.id, offset: rows.length, limit: 100, ...(snapshot ? { snapshot } : {}) },
          controller.signal,
          event=>{if(id===rev)advance(event)},
        );
        if (signal.aborted || id !== rev) return;
        snapshot = page.snapshot;
        total = page.total;
        reset.hidden = !page.custom;
        problems = page.problems ?? problems;
        rows.push(...page.items);
        if(total>rows.length)advance({phase:"discover",completed:rows.length,total});
        if (!page.items.length) break;
      } while (rows.length < total);
      status(problems.join(" · "));
    } catch (e) {
      if (!signal.aborted && id === rev) status(e.message);
    } finally {
      if (!signal.aborted && id === rev) {
        groupRows();
        setBusy(false);
        draw();
      }
    }
  }
  async function submit() {
    if (busy || !selected.size) return;
    const batch = rows.filter((r) => selected.has(r.key));
    setBusy(true);
    const errors = [];
    const inbox=destination?.path??"Inbox";
    lastImport=[];titles=new Map();view.hidden=true;
    let success = 0;
    let snapshots=0;
    const stop = button(t("停止", "Stop"), () => {
      stop.disabled=true;
      controller.abort();
      meter.removeAttribute("value");
      status(t("正在停止，已完成的文件会保留…","Stopping. Completed imports will be kept…"));
    });
    stop.classList.add("session-stop");
    footer.prepend(stop);prev.disabled=true;
    try {
      for (const [index, item] of batch.entries()) {
        if (signal.aborted || controller.signal.aborted) break;
        const prefix=t("正在导入 ", "Importing ")+(index+1)+" / "+batch.length+" · ";
        status(prefix+item.title);
        meter.removeAttribute("value");
        try {
          const result=await importSession(item.key,controller.signal,false,event=>advance(event,prefix),inbox);
          if(result?.savedPath){
            item.savedPath=result.savedPath;
            lastImport.push(item.savedPath);
            titles.set(item.savedPath,item.title);
          }
          if(result?.snapshot)snapshots++;
          item.status=result?.snapshot?"updated":"imported";
          selected.delete(item.key);
          success++;
        } catch (e) {
          if (!controller.signal.aborted) errors.push(item.title + " · " + e.message);
        }
      }
      if(!signal.aborted&&success){
        stop.disabled=true;
        advance({phase:"refresh"});
        await refreshAgents?.(lastImport);
      }
    } catch (e) {
      errors.push(e.message);
    } finally {
      if (!signal.aborted) {
        const interrupted = controller.signal.aborted;
        controller = new AbortController();
        stop.remove();
        view.hidden=!lastImport.length||!showImported;
        setBusy(false);
        draw();
        status(
          (interrupted ? t("已停止。", "Stopped. ") : "") +
            t("已导入 ", "Imported ") +
            success +
            " / " +
            batch.length +
            (success?" · "+inbox:"")+
            (snapshots?t(" · 已保存导入开始时的内容，之后有新消息。"," · Saved at the start of import. Newer messages are available."):"")+
            (errors.length ? " · " + errors.join(" · ") : ""),
        );
      }
    }
  }
  void load();
}
