import { applyComponentUpdate } from './component-update.js';

// Discovery may fetch the small signed manifest. Only the explicit button for
// this particular offer can start a download, including in the rehearsal.
export function startupComponents({host, language, initial, components, open, checkAgain}) {
  const en=language==='en';
  const make=(tag,cls,text='')=>{
    const node=document.createElement(tag);node.className=cls;node.textContent=text;return node;
  };
  const notice=make('dialog','cloudig-auto-update');
  notice.setAttribute('aria-labelledby','startup-update-title');
  const title=make('strong','auto-update-title');
  title.id='startup-update-title';
  title.setAttribute('role','status');
  const stage=make('div','auto-update-step');
  const subtitle=make('div','auto-update-subtitle');
  const progress=make('progress','auto-update-progress');
  progress.setAttribute('aria-label',en?'Update progress':'更新进度');
  const bar=make('div','auto-update-bar');
  const detail=make('span','auto-update-detail');
  const action=make('button','auto-update-action');
  const later=make('button','auto-update-later cloudig-button cloudig-button-outline',en?'Later':'稍后');
  later.type='button';later.autofocus=true;
  const choice=make('label','auto-update-choice cloudig-choice cloudig-checkbox');
  const sync=make('input','');
  sync.type='checkbox';
  const syncText=make('span','');
  choice.append(sync,syncText);
  const hide=make('button','auto-update-close','×');
  action.type=hide.type='button';
  hide.setAttribute('aria-label',en?'Dismiss update notice':'收起更新提示');
  function dismiss(){
    notice.close?.();
    notice.remove();
  }
  hide.onclick=later.onclick=dismiss;
  notice.oncancel=event=>{event.preventDefault();dismiss();};
  bar.append(later,action);
  notice.append(hide,stage,title,subtitle,detail,choice,progress,bar);
  host.append(notice);
  let current=initial;
  function render(view,controller) {
    if(!notice.isConnected) return;
    const phase=view.status==='available'?'found':view.status;
    notice.dataset.autoUpdate=phase;
    const number=view.sequence??view.active;
    const batch=en?'Batch '+number:'第 '+number+' 批';
    stage.textContent=(initial.simulation?(en?'Online test':'联网验收'):initial.status==='rehearsal'?(en?'Local rehearsal':'本机演练'):(en?'Compatibility update':'兼容更新'))+' · '+batch;
    subtitle.textContent=(en?current.components.en:current.components.zh)||'';
    const titles={
      found:en?'Update found':'发现更新',
      downloading:en?'Downloading update…':'正在下载更新…',
      verifying:en?'Verifying files…':'正在校验文件…',
      installing:en?'Installing update…':'正在安装更新…',
      installed:en?'Update installed':'更新已生效',
      ready:en?'Update installed':'更新已安装',
      activated:en?'The new version is active':'新版本已生效',
      failed:view.code==='COMPAT_CANCEL'?(en?'Update cancelled':'已取消更新'):(en?'Update failed':'更新未完成')
    };
    title.textContent=titles[phase];
    if(phase==='found' && current!==initial)stage.textContent+=(en?' · Previous update installed':' · 上一批已生效');
    action.hidden=true;action.disabled=false;action.onclick=null;
    later.hidden=!['found','ready'].includes(phase);
    choice.hidden=true;
    action.classList.remove('cloudig-button','cloudig-button-filled');
    progress.hidden=!['downloading','verifying','installing'].includes(phase);
    if(phase==='downloading' && view.total>0) {
      progress.max=view.total; progress.value=view.bytes;
    } else progress.removeAttribute('value');
    const size=initialBytes=>initialBytes>=1048576?(initialBytes/1048576).toFixed(2)+' MiB':Math.ceil(initialBytes/1024)+' KiB';
    detail.textContent='';
    if(phase==='found'){
      const demo=current.status==='rehearsal';
      detail.textContent=view.bytes ? (en?'Download size · ':'下载大小 · ')+size(view.bytes)
        : (en?'Verified files are already on this device.':'已在本机找到更新文件。');
      choice.hidden=!['installed','automatic'].includes(view.chrome);
      sync.checked=view.chrome==='automatic'||(demo && view.chrome==='installed');
      syncText.textContent=demo||current.simulation?(en?'Also update simulated Chrome bookmarks':'同时更新模拟 Chrome 书签')
        :(en?'Also update installed Chrome bookmarks':'同时更新 Chrome 中已安装的书签');
      action.hidden=false;
      action.classList.add('cloudig-button','cloudig-button-filled');
      action.textContent=en?'Update now':'立即更新';
      action.onclick=async()=>{
        if(!notice.isConnected || current.components!==view || notice.dataset.autoUpdate!=='found')return;
        action.disabled=true;
        const result=await applyComponentUpdate(view,!choice.hidden && sync.checked,
          {...components,en,report:render});
        if(!result){dismiss();return;}
        if(!notice.isConnected || result.status!=='installed'||!checkAgain)return;
        // A second offer is a new decision. Never carry consent across batches.
        const discover=checkAgain;
        checkAgain=null;
        const next=await Promise.resolve().then(discover).catch(()=>null);
        if(!notice.isConnected || next?.components?.status!=='available' ||
            next.components.sequence<=view.sequence)return;
        current=next;
        renderOffer();
      };
    } else if(phase==='downloading'){
      detail.textContent=view.total>0 ? Math.floor(100*view.bytes/view.total)+'% · '+size(view.bytes)+' / '+size(view.total)
        : (en?'Reusing verified files':'正在复用本地文件');
      action.hidden=false;
      action.textContent=en?'Cancel download':'取消下载';
      action.onclick=()=>{action.disabled=true;controller.abort();};
    } else if(phase==='ready') {
      detail.textContent=en?'Restart to use the new version.':'新版本重启后生效。';
      action.hidden=false;
      action.classList.add('cloudig-button','cloudig-button-filled');
      action.textContent=en?'Restart now':'立刻重启';
      action.onclick=async()=>{
        action.disabled=true;
        try{
          const response=await components.restart();
          if(response?.busy) detail.textContent=en?'Finish the current operation first.':'请先完成当前操作。';
        }catch {detail.textContent=en?'Please close and reopen Cloudig.':'请关闭并重新打开采云。';}
        finally {action.disabled=false;}
      };
    } else if(phase==='installed'||phase==='activated'){
      detail.textContent=({
        current: initial.simulation?(en?'Simulated Chrome bookmarks are up to date.':'模拟 Chrome 书签已是最新。')
          :(en?'Chrome bookmarks are up to date.':'Chrome 书签已是最新。'),
        skipped: en?'Chrome bookmarks were left unchanged.':'未更改 Chrome 书签，可在档案馆更新。',
        waiting: en?'Bookmarks will sync after Chrome exits.':'等待退出 Chrome 后同步书签。',
        manual: en?'Check Chrome bookmarks in Archiver.':'请到档案馆核对已装书签。',
        changed: en?'Chrome selection changed. Check Archiver.':'Chrome 安装项已变化，请到档案馆核对。'
      })[view.chrome]||'';
      if(phase==='activated'||!checkAgain) host.ownerDocument.defaultView.setTimeout(dismiss,5500);
    } else if(phase==='failed'){
      detail.textContent=view.code==='COMPAT_CANCEL'?(en?'You can resume from Check for Updates.':'可在「检查更新」里继续。'):view.code;
      action.hidden=false; action.textContent=en?'View details':'查看详情';
      action.onclick=()=>{dismiss();open();};
    }
  }
  function renderOffer(){
    const view=current.components;
    render(view);
    if(!notice.open){
      if(view.status==='activated')notice.show?.();
      else notice.showModal?.();
    }
    if(!later.hidden)later.focus({preventScroll:true});
  }
  renderOffer();
}
