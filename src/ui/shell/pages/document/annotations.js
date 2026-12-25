// An optional reading layer. An older edition needs only its original HTML.
const copy = {
  'zh-CN': {
    values: { core: '核心', important: '重要', general: '常规', fold: '折叠' },
    view:'查看身份名片', contentTime:'内容时间', whenever:'无论何时', spoken:'发言日期',
    identity:'身份名片', mark:'标记', back:'‹ 返回', close:'关闭', identityJSON:'身份 JSON', markJSON:'标记 JSON',
    value:'标记内容', recorded:'标记时间', by:'标记者', name:'名字', unknown:'未记录',
    separator:'、', self:name=>(name || '自己')+'（自指）', claimers:'宣名者',
    world:'世界属性', terran:'此地 Terran', subject:'视角分类', human:'人 Human', ai:'人工智能 AI', id:'身份编号'
  },
  en: {
    values: { core: 'Core', important: 'Important', general: 'General', fold: 'Fold' },
    view:'View identity card', contentTime:'Content time', whenever:'Whenever', spoken:'Spoken on',
    identity:'Identity Card', mark:'Mark', back:'‹ Back', close:'Close ', identityJSON:'Identity JSON', markJSON:'Mark JSON',
    value:'Mark', recorded:'Recorded', by:'Marked by', name:'Name', unknown:'Not recorded',
    separator:', ', self:name=>name ? name+' (self-referential)' : 'Self', claimers:'Claimers',
    world:'World', terran:'Terran', subject:'Subject', human:'Human', ai:'AI', id:'Front ID'
  }
};
const displayName = front => front.names[front.display_name ? front.display_name - 1 : 0];
const nameOf = front => displayName(front).name;
const timeText = iso => iso.slice(0, 19).replace('T', ' ') + ' UTC';

// Keep short objects (for example a single Front reference) together so
// their braces don't consume two extra lines each in the hover surface.
function formatRecord(value, indent='') {
  const compact=JSON.stringify(value);
  if (value===null || typeof value!=='object' || compact.length<=50) return compact;
  const list=Array.isArray(value), next=indent+'  ';
  const rows=Object.entries(value).map(([key,child]) =>
    next+(list?'':JSON.stringify(key)+': ')+formatRecord(child,next));
  return (list?'[':'{')+'\n'+rows.join(',\n')+'\n'+indent+(list?']':'}');
}

export function mountAnnotations(root, data, iconPath, language='zh-CN') {
  const doc = root.ownerDocument;
  const text = copy[language], values = text.values;
  const chapter = [...root.querySelectorAll('.standard-prose h3')].find(h => h.textContent === data.section)?.closest('section');
  if (!chapter || !Array.isArray(data.identities) || !Array.isArray(data.marks) || !Array.isArray(data.groups)) return null;
  const fronts = new Map(data.identities.filter(f => f?.front_id && f.kind && Array.isArray(f.names) &&
    f.names[f.display_name ? f.display_name-1 : 0]?.name &&
    f.names.every(n=>typeof n?.name==='string'&&Array.isArray(n.claimers)&&n.claimers.every(c=>c?.name||c?.front))
  ).map(f => [f.front_id, f]));
  const groups = new Map(data.groups.filter(g=>g?.target).map(g => [g.target,g]));
  const author = fronts.get(data.author), source = groups.get('chapter');
  const valid = m => m && Object.hasOwn(values,m.value) && fronts.has(m.identity) && typeof m.recorded_at === 'string';
  if (!author || !valid(source) || !chapter.querySelector('.standard-glossary') || !['inquiry','exchange'].every(k =>
    valid(groups.get(k)) && fronts.has(data.speakers?.[k]) && chapter.querySelector('.standard-'+k))) return null;

  const make = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const button = (cls,text) => {
    const b = make('button',cls,text);
    b.type = 'button';
    return b;
  };
  // Model names in the quoted introduction can recur in several places.
  // Resolve an exact, unambiguous name only. The annotator has a separate Front.
  const named = new Map();
  for (const front of fronts.values()) {
    const name=nameOf(front);
    named.set(name,named.has(name)?null:front);
  }
  const platformIcons=new Map([['ChatGPT','chatgpt'],['Claude','claude']]);
  const platformIcon=front=>{
    const claims=displayName(front).claimers;
    const platform=claims.length===1 && fronts.get(claims[0].front);
    return platformIcons.get(nameOf(front)) || (platform && platformIcons.get(nameOf(platform)));
  };
  const portrait = front => {
    const role = front === author ? 'author' : platformIcon(front) || (front.front_id === data.speakers.exchange ? 'chatgpt' : 'osis');
    const image = make('span','standard-portrait portrait-'+role);
    image.setAttribute('aria-hidden','true');
    return image;
  };
  const viewer = createViewer(root, { doc, make, button, fronts, portrait, iconPath, text, language });
  const identity = (front,cls,inline=false) => {
    const trigger=button('standard-person '+cls);
    if (!inline) trigger.append(portrait(front));
    trigger.append(make('span','',nameOf(front)));
    trigger.setAttribute('aria-label',text.view+' · '+nameOf(front));
    viewer.bind(trigger,{front});
    return trigger;
  };
  const byline=make('div','standard-chapter-meta');
  byline.append(identity(author,'chapter-author'));
  if (source.content_time?.range?.start?.kind === 'whenever') {
    const time=button('standard-content-time',text.contentTime+' · '+text.whenever);
    viewer.bind(time,{mark:source});
    byline.append(time);
  }
  chapter.querySelector('.standard-glossary').before(byline);

  // Bind only a recorded selection whose original words still match. A colour
  // on a heading or a neighbouring passage is never evidence of a Mark.
  for (const node of chapter.querySelectorAll('[data-standard-mark]')) {
    const mark=data.marks[Number(node.dataset.standardMark)];
    if (!valid(mark) || mark.target?.section !== data.section || mark.target.quote !== node.textContent) continue;
    node.classList.add('standard-selection');
    node.dataset.value=mark.value;
    node.setAttribute('role','button'); node.tabIndex=0;
    viewer.bind(node,{mark});
  }

  const sections=new Map([[chapter,source]]);
  function speech(p,front) {
    // Hide only the redundant attribution. The authored words and inline
    // selections remain in their original text nodes, including punctuation.
    const attribution=p.querySelector(':scope > strong:first-child');
    if (!attribution) return;
    attribution.hidden=true;
    const head=make('div','standard-speech-head');
    const time=make('time','',data.speech_date);
    time.dateTime=data.speech_date;
    time.setAttribute('aria-label',text.spoken+' '+data.speech_date);
    head.append(identity(front,'speech-person'),time);
    const turn=make('div','standard-speech');
    p.replaceWith(turn); turn.append(head,p);
    if (attribution.nextSibling?.nodeType === 3) attribution.nextSibling.data = attribution.nextSibling.data.trimStart();
  }
  for (const kind of ['inquiry','exchange']) {
    const group=groups.get(kind), body=chapter.querySelector('.standard-'+kind);
    const section=make('section','standard-section standard-annotated-group');
    section.id=chapter.id+'-'+kind;
    section.dataset.sectionId=section.id; section.dataset.infovalue=group.value;
    const h=make('h4','',group.title); h.dataset.sectionHeading='';
    body.replaceWith(section);
    body.classList.add('standard-section-body');body.id=section.id+'-body';
    section.append(h,body); sections.set(section,group);
    const partner=fronts.get(data.speakers[kind]);
    if (kind==='inquiry') {
      for (const node of [...body.children]) {
        if (node.matches('blockquote')) {
          const p=node.querySelector('p');
          if (p) { node.replaceWith(p); speech(p,partner); }
        } else if (node.matches('p')) speech(node,author);
      }
    } else {
      const first=body.querySelector('.standard-turn-author strong');
      if (first) {
        const lead=make('p','standard-speech-lead');
        for (const part of first.textContent.split(/\b((?:GPT|Claude)-[\w.-]+)\b/u)) {
          if (part.startsWith('GPT-') || part.startsWith('Claude-')) {
            const model=named.get(part);
            const vendor=(model && platformIcon(model)) || (part.startsWith('GPT-')?'chatgpt':'claude');
            const cls='standard-model standard-model-'+vendor;
            lead.append(model ? identity(model,cls,true) : make('span',cls,part));
          } else lead.append(part);
        }
        body.prepend(lead);
      }
      for (const turn of body.querySelectorAll('.standard-turn')) {
        const p=turn.querySelector('p');
        if (!p) continue;
        turn.replaceWith(p);
        speech(p,turn.classList.contains('standard-turn-author')?author:partner);
      }
    }
  }
  return {
    attachValue(section,b) {
      const mark=sections.get(section);
      if (mark) { b.dataset.signed=''; viewer.bind(b,{mark},true); }
    },
    dispose: viewer.dispose
  };
}

function createViewer(root,{ doc, make, button, fronts, portrait, iconPath, text, language }) {
  const win=doc.defaultView, scroll=root.querySelector('.standard-scroll');
  const panel=make('aside','standard-annotation-panel');
  panel.lang=language;
  panel.hidden=true;panel.setAttribute('role','dialog');panel.id='standard-annotation-panel';
  panel.dataset.scrollRegion='';
  root.append(panel);
  const lifetime=new win.AbortController();
  const listen=(node,key,fn)=>node.addEventListener(key,fn,{signal:lifetime.signal});
  let active=null, pinned=false, timer, delayed, markerTimer, returning=false;
  const history=[];
  function cancel() { win.clearTimeout(timer);win.clearTimeout(delayed);win.clearTimeout(markerTimer); }
  function dismiss(focus=false) {
    cancel();
    const anchor=active;
    if (!anchor) return;
    if(!anchor.hasAttribute('aria-expanded')) anchor.removeAttribute('aria-controls');
    active=null;pinned=false;history.length=0;panel.hidden=true;panel.replaceChildren();
    if (focus) { returning=true;anchor.focus({preventScroll:true});returning=false; }
  }
  function leave() {
    cancel();
    if (!pinned) timer=win.setTimeout(()=>dismiss(),240);
  }
  function position() {
    if (!active) return;
    const bounds=root.getBoundingClientRect(), view=scroll.getBoundingClientRect();
    const sx=bounds.width/root.offsetWidth||1,sy=bounds.height/root.offsetHeight||1;
    const rect=active.getBoundingClientRect();
    const pad=10, top=(view.top-bounds.top)/sy+pad;
    const above=(rect.top-bounds.top)/sy-8, below=(rect.bottom-bounds.top)/sy+8;
    const bottom=root.clientHeight-pad;
    const space=Math.max(above-top,bottom-below,1);
    // Keep the same side of the anchor when browsing Marks and linked Fronts.
    // Both use the available width before the panel needs to scroll.
    panel.classList.remove('annotation-wide');
    panel.style.maxHeight=space+'px';
    if (panel.scrollHeight>panel.clientHeight+1) panel.classList.add('annotation-wide');
    const x=(rect.left-bounds.left)/sx;
    const y=bottom-below>=above-top ? below : above-panel.offsetHeight;
    panel.style.left=Math.max(pad,Math.min(x,root.clientWidth-panel.offsetWidth-pad))+'px';
    panel.style.top=Math.max(top,Math.min(y,bottom-panel.offsetHeight))+'px';
  }
  function personLink(front,hover=false) {
    const b=button('annotation-link',nameOf(front));
    const visit=()=>{ if (panel.contains(b)) draw({front}); };
    b.onclick=()=>{ pinned=true;visit(); };
    if (hover) {
      b.onpointerenter=e=>{ if (e.pointerType!=='touch') markerTimer=win.setTimeout(visit,350); };
      b.onpointerleave=()=>win.clearTimeout(markerTimer);
    }
    return b;
  }
  function draw(item, back=false) {
    cancel();
    if (!back) history.push(item);
    const {mark,front}=item;
    const title=front?text.identity:text.mark;
    const head=make('header','annotation-head');
    if (history.length>1) {
      const previous=button('annotation-link',text.back);
      previous.onclick=()=>{history.pop();draw(history.at(-1),true);};
      head.append(previous);
    }
    head.append(make('strong','',title));
    const close=button('annotation-close','×');close.setAttribute('aria-label',text.close+title);
    close.onclick=()=>dismiss(true);head.append(close);
    panel.setAttribute('aria-label',title);
    const body=make('div','annotation-body'), fields=make('div','annotation-fields');
    const raw=make('div','annotation-data');
    const json=make('pre','',formatRecord(front??mark));
    json.setAttribute('aria-label',front?text.identityJSON:text.markJSON);
    raw.append(json);
    body.append(fields,raw);
    panel.replaceChildren(head,body);panel.hidden=false;
    function row(label,value) {
      const line=make('div','annotation-line');
      line.append(make('span','annotation-key',label),typeof value==='string'?make('span','',value):value);
      fields.append(line);
    }
    if (mark) {
      const summary=make('div','annotation-value');
      const icon=make('img');icon.alt='';icon.src=iconPath(mark.value);
      summary.append(icon,make('strong','',text.values[mark.value]));
      if (mark.content_time?.range?.start?.kind==='whenever') summary.append(make('span','','· '+text.whenever));
      if (mark.note) summary.append(make('p','',mark.note));
      row(text.value,summary);
      row(text.recorded,timeText(mark.recorded_at));
      row(text.by,personLink(fronts.get(mark.identity),true));
    } else {
      const name=make('div','annotation-name');
      name.append(portrait(front),make('strong','',nameOf(front)));fields.append(name);
      for (const entry of front.names) {
        if (front.names.length>1) row(text.name,entry.name);
        const claims=make('div','annotation-claims');
        if (!entry.claimers.length) claims.textContent=text.unknown;
        for (const who of entry.claimers) {
          const person=fronts.get(who.front);
          if (claims.childNodes.length) claims.append(text.separator);
          if (person===front) claims.append(text.self(entry.claimers.length>1 ? entry.name : ''));
          else if (person) claims.append(personLink(person));
          else claims.append(who.name||text.unknown);
        }
        row(text.claimers,claims);
      }
      row(text.world,front.kind.world==='terran'?text.terran:front.kind.world);
      row(text.subject,front.kind.subject==='human'?text.human:front.kind.subject==='ai'?text.ai:front.kind.subject);
      row(text.id,make('code','',front.front_id));
      row('Schema',make('code','',front.schema));
    }
    panel.scrollTop=0;position();
    if (pinned) head.querySelector('button')?.focus({preventScroll:true});
  }
  function show(node,item,pin) {
    cancel();
    if (active===node) {
      if (pin) { pinned=true;panel.querySelector('button')?.focus({preventScroll:true}); }
      return;
    }
    if (pinned&&!pin) return;
    dismiss();
    active=node;pinned=pin;
    if(!node.hasAttribute('aria-expanded')) node.setAttribute('aria-controls',panel.id);
    draw(item);
  }
  function bind(node,item,disclosure=false) {
    node.addEventListener('pointerenter',e=>{
      if (e.pointerType==='touch') return;
      cancel();delayed=win.setTimeout(()=>show(node,item,false),180);
    });
    node.addEventListener('pointerleave',leave);
    node.addEventListener('focus',()=>{if (!returning && !disclosure) show(node,item,false);});
    node.addEventListener('blur',e=>{if (!panel.contains(e.relatedTarget)) leave();});
    if (!disclosure) {
      node.setAttribute('aria-haspopup','dialog');
      node.addEventListener('click',()=>{ if (node.tagName==='BUTTON'||doc.getSelection()?.isCollapsed!==false) show(node,item,true); });
      node.addEventListener('keydown',e=>{
        if (node.tagName!=='BUTTON' && (e.key==='Enter'||e.key===' ')) { e.preventDefault();show(node,item,true); }
      });
    } else {
      // Retain the ordinary click/Enter fold action. Keyboard and touch users
      // can inspect the same note as a mouse hover without toggling the section.
      node.setAttribute('aria-keyshortcuts','Alt+Enter');
      node.title=language==='en'?'View mark · Hold or Alt+Enter':'查看标记 · 长按或 Alt+Enter';
      let hold,held=false;
      const stop=()=>win.clearTimeout(hold);
      lifetime.signal.addEventListener('abort',stop,{once:true});
      node.addEventListener('keydown',e=>{
        if(e.key==='Enter' && e.altKey) { e.preventDefault();show(node,item,true); }
      });
      node.addEventListener('pointerdown',e=>{
        held=false;stop();
        if(e.pointerType==='touch'||e.pointerType==='pen')
          hold=win.setTimeout(()=>{held=true;show(node,item,true);},480);
      });
      for(const type of ['pointerup','pointercancel','pointerleave'])node.addEventListener(type,stop);
      node.addEventListener('contextmenu',e=>{if(held)e.preventDefault();});
      node.addEventListener('click',e=>{
        if(held && e.detail!==0){held=false;e.preventDefault();e.stopImmediatePropagation();return;}
        dismiss();
      });
    }
  }
  listen(panel,'pointerenter',cancel);listen(panel,'pointerleave',leave);
  listen(panel,'focusout',e=>{ if (e.relatedTarget&&!panel.contains(e.relatedTarget)&&e.relatedTarget!==active) dismiss(); });
  listen(doc,'pointerdown',e=>{ if (active&&!panel.contains(e.target)&&!active.contains(e.target)) dismiss(); });
  listen(doc,'keydown',e=>{
    if(!active||e.defaultPrevented||doc.querySelector('dialog[open]'))return;
    if(e.key==='Escape') { e.preventDefault();dismiss(pinned);return; }
    if(pinned&&e.key==='Tab'&&panel.contains(e.target)){
      const keys=[...panel.querySelectorAll('button:not(:disabled),a[href],[tabindex="0"]')];
      if(e.target===keys[e.shiftKey?0:keys.length-1]){e.preventDefault();dismiss(true);}
    }
  });
  listen(scroll,'scroll',()=>dismiss());
  listen(win,'resize',position);
  return {bind,dispose(){dismiss();lifetime.abort();panel.remove();}};
}
