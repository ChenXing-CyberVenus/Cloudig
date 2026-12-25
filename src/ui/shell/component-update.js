// The operation outlives its dialog. Only an explicit Cancel aborts a download.
let running = null;
let pendingView;
export function chromeSyncChanged(chrome) {
  if(pendingView && chrome) {
    pendingView={...pendingView,chrome};
    publish(pendingView);
  }
}
const observers = new Set();
function publish(view) { for (const observer of observers) observer(view); }
function summary(view, en) {
  const size = view.bytes === 0 ? (en ? 'Already downloaded' : '已下载') :
    view.bytes < 1048576 ? Math.ceil(view.bytes/1024)+' KiB' : (view.bytes/1048576).toFixed(2)+' MiB';
  const label = (en ? 'Batch ' : '第 ') + (view.sequence || view.active) + (en ? '' : ' 批');
  const groups = (view.groups || []).map(group=>({bookmarks: en?'Bookmarks':'书签',parser:'Parser',reader:'Reader'})[group]).join(' · ');
  const active = view.active ? (en?'Active batch ':'当前第 ')+view.active+(en?'':' 批') : (en?'Bundled version':'随包版');
  const reason = {
    COMPAT_HOST: en?'Requires a different Cloudig build.':'与当前程序不兼容，请检查完整版本。',
    COMPAT_NETWORK: en?'Could not connect. Retry to resume.':'连接失败，重试可继续下载。',
    COMPAT_TIMEOUT: en?'Connection timed out. Retry to resume.':'网络超时，重试可继续下载。',
    COMPAT_SPACE: en?'Not enough free space.':'可用空间不足。',
    COMPAT_STORAGE: en?'Check disk space and file access.':'请检查磁盘空间和写入权限。',
    COMPAT_ROLLBACK: en?'The previous working version was restored.':'已退回上一可用版本。',
    COMPAT_EXPIRED: en?'This update has expired.':'更新清单已过期。',
    COMPAT_CANCEL: en?'Stopped. Verified parts were saved.':'已取消，已验证的部分会保留。'
  }[view.code] || (en?'Could not verify this update.':'更新未通过校验。');
  switch(view.status) {
    case 'available': return [(en ? view.en : view.zh), [label,groups,size].filter(Boolean).join('   ·   ')];
    case 'ready': return [en?'Installed. Restart to use the new version.':'已安装，新版本重启后生效', label+'   ·   '+active];
    case 'verifying': return [en?'Verifying update…':'正在校验更新…',label];
    case 'installing': return [en?'Installing update…':'正在安装更新…',label];
    case 'installed': return [en?'Active in Cloudig':'已在采云中生效', label];
    case 'busy': case 'downloading': return [en?'Downloading and verifying…':'正在下载并校验…',en?'You can close this dialog and keep working.':'可以关闭此窗口，继续使用采云。'];
    case 'failed': return [reason, active+'   ·   '+view.code];
    default: return [en?'Bookmarks · Parser · Reader':'书签 · Parser · Reader', active];
  }
}

// Manual and startup updates share the same operation, cancellation and
// progress stream. Dismissing either surface never cancels the operation.
export async function applyComponentUpdate(view, sync, {install, done, en, report}) {
  if(running) return null;
  const controller = new AbortController();
  const session={controller,view};
  const update = ({phase='downloading',bytes=0,total=view.bytes})=>{
    if(running!==session || controller.signal.aborted) return;
    const status=['verifying','installing'].includes(phase)?phase:'downloading';
    session.view={...view,status,bytes,total};
    publish(session.view);
    report?.(session.view,controller);
  };
  pendingView=null;
  running=session;
  let result;
  try {
    update({});
    result=await install(view.ticket,sync,controller.signal,update);
  } catch {
    result={status:'failed',active:view.active,code:controller.signal.aborted?'COMPAT_CANCEL':'COMPAT_NETWORK'};
  } finally { running=null; }
  const final={...result,groups:view.groups};
  if(final.chrome==='pending' && final.status==='installed') pendingView=final;
  publish(final);
  await done?.(final,summary(final,en)[0],!observers.size && !report);
  const last=pendingView && pendingView.sequence===final.sequence?pendingView:final;
  report?.(last);
  return last;
}

export function mountComponents({box, en, install, restart, done, busy, details}) {
  const make = (name,text,cls) => {
    const node=document.createElement(name); node.textContent=text;
    if (cls) node.className=cls;
    return node;
  };
  const action = (text, click, primary=false) => {
    const node=make('button',text,'cloudig-button cloudig-button-'+(primary?'filled':'outline'));
    node.type='button'; node.onclick=click;
    return node;
  };
  const start=(view,sync)=>applyComponentUpdate(view,sync,{install,done,en});
  function show(view) {
    const progress=box.querySelector('progress');
    if(progress && view?.status==='downloading' && view.total>0) {
      progress.max=view.total; progress.value=view.bytes; return;
    }
    const focused=box.contains(document.activeElement);
    box.replaceChildren();
    box.hidden=!view;
    busy(Boolean(running));
    if(!view) return;
    box.dataset.componentStatus=view.status;
    if(view.status==="installed" && view.chrome==="current") box.dataset.componentSynced="true";
    const [title,line]=summary(view,en);
    const heading=make('div',en?'Compatibility updates':'兼容更新','component-heading');
    const content=make('strong',title);
    box.append(heading,content,make('small',line));
    if(view.status==='failed'||view.status==='available') box.classList.add('is-highlight');
    else box.classList.remove('is-highlight');
    const state = {
      manual: en?'Check installed bookmarks in Archiver.':'请到档案馆核对已装书签。',
      skipped: en?'Chrome bookmarks were left unchanged.':'未更改 Chrome 书签。',
      waiting: en?'Chrome bookmarks will update after Chrome exits.':'等待退出 Chrome 后同步书签。',
      changed: en?'Chrome bookmarks changed. Check them in Archiver.':'安装项已变化，请到档案馆核对。',
      automatic: en?'Your installed Chrome bookmarks will also update.':'同时自动更新 Chrome 中已安装的书签。',
      pending: view.status==='ready' ? (en?'Chrome sync follows activation.':'生效后再同步 Chrome 书签。') : (en?'Chrome sync pending.':'Chrome 书签待同步。'),
      current: en?'Chrome bookmarks are up to date.':'Chrome 书签已是最新。'
    }[view.chrome];
    if(state) box.append(make('small',state));
    if(view.status==='available') {
      const canSync=view.chrome==='installed';
      const actions=make('div','','component-actions');
      if(canSync) actions.append(action(en?'Cloudig only':'仅更新采云',()=>start(view,false)));
      const primary=action(canSync?(en?'Update both':'更新采云和已装书签'):(en?'Update':'更新'),()=>start(view,canSync||view.chrome==="automatic"),true);
      primary.dataset.componentInstall='';actions.append(primary);box.append(actions);
    } else if(view.status==='ready') {
      const actions=make('div','','component-actions');
      actions.append(action(en?'Restart now':'立刻重启',async()=>{
        if((await restart().catch(()=>({busy:true}))).busy)
          actions.replaceChildren(make('small',en?'Finish other tasks before restarting.':'请先完成其他操作再重启。'));
      },true));box.append(actions);
    } else if(view.status==='downloading'){
      const meter=make('progress','');
      meter.setAttribute('aria-label',title);
      if(view.total>0) { meter.max=view.total;meter.value=view.bytes; }
      box.append(meter);
      const cancel=action(en?'Cancel update':'取消更新',()=>running?.controller.abort());
      cancel.className='component-stop'; heading.append(cancel);
    }
    if(details && !['downloading','busy','verifying','installing'].includes(view.status)){
      const more=make('details','','component-versions');
      const versions=make('div','');
      more.append(make('summary',en?'Versions and installed bookmarks':'查看版本与已装书签'),versions);
      more.addEventListener('toggle',async()=>{
        if(!more.open || versions.childElementCount) return;
        versions.textContent=en?'Checking…':'正在读取…';
        try {
          const info=await details();
          versions.replaceChildren(make('div',[(en?'Bookmarks ':'书签 ')+info.bookmarks,'Parser '+info.parser,
            (en?'Reader build ':'Reader 构建标识 ')+info.reader].join(' · ')));
          if(!info.chrome?.length) {
            versions.append(make('div',info.chrome?(en?'No managed Chrome bookmarks.':'暂无采云管理的 Chrome 书签。'):(en?'Cannot read Chrome bookmarks.':'无法读取 Chrome 书签。')));
            return;
          }
          const table=make('table','');
          const row=(tag,values)=>{const tr=make('tr','');for(const v of values)tr.append(make(tag,v));table.append(tr);};
          row('th',[en?'Platform':'平台','Chrome',en?'Cloudig':'采云']);
          for(const slot of info.chrome) {
            const profile={light:en?'Light':'轻装',full:en?'Full':'全量',all_branches:en?'Tree':'整树'}[slot.profile];
            row('td',[slot.name+' · '+profile,slot.installed||(en?'Modified':'已改动'),slot.available]);
          }
          versions.append(table);
        } catch {versions.textContent=en?'Could not read version details.':'无法读取版本信息。';}
      });
      box.append(more);
    }
    if(focused) (box.querySelector('button')??box.parentNode.querySelector('[data-update-close]'))?.focus();
  }
  observers.add(show);
  return { render:view=>show(running?.view??view), close:()=>observers.delete(show) };
}
