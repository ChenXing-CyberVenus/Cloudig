// Non-executing consumer reference. 'body' is original HTML source, NOT
// normalized DOM/outerHTML. Old files do not need this storage transform.
export function restoreUiProjections(body,data,mode='gpt') {
  if (data.cloudig_ui_storage===undefined) return data;
  if (data.cloudig_ui_storage!==1) throw Error('Unsupported UI storage version');
  if (data.cloudig_css_storage!==undefined) {
    if(mode!=='gpt'||data.cloudig_css_storage!==1)throw Error('Unsupported CSS storage version');
    const pool=[...body.matchAll(/<style id="cloudig-css-v1">([^<]+)<\/style>/g)];
    if(pool.length!==1)throw Error('Missing or ambiguous CSS dictionary');
    const css=pool[0][1].split('\n').map((rule,i)=>{
      const m=rule.match(/^\[data-cg-s="(\d+)"\]\{([^{}<>]+)\}$/);
      if(!m||m[1]!==String(i))throw Error('Invalid CSS dictionary');
      return m[2].replaceAll('"','&quot;');
    });
    const restore=s=>s.replace(/ data-cg-s="(\d+)"/g,(_,n)=>{
      if(!Object.hasOwn(css,n))throw Error('Missing CSS definition '+n);
      return ' style="'+css[n]+'"';
    });
    body=restore(body);
    for(const group of [data.rendered_nodes,data.rendered_turns])if(group)
      for(const k of Object.keys(group))if(typeof group[k]==='string')group[k]=restore(group[k]);
    delete data.cloudig_css_storage;
  }
  const seen=new Set();
  function expand(source,items) {
    const ranges=new Map(); let open;
    for(const m of source.matchAll(/<!--(\/?)cloudig-ui-v1:([1-9]\d*)-->/g)) {
      const n=Number(m[2]);
      if (!m[1]) {
        if (open || ranges.has(n)) throw Error('Ambiguous UI reference '+n);
        open={n,at:m.index+m[0].length};
      } else {
        if (!open || open.n!==n) throw Error('Broken UI reference '+n);
        ranges.set(n,source.slice(open.at,m.index)); open=null;
      }
    }
    if(open) throw Error('Unclosed UI reference');
    for (const item of items) for(const part of mode==='gpt'?(item.parts||[]):[item]) {
      const field=mode==='yuanbao'?'public_reasoning_html':mode==='mistral'?'preview_html':'html',key=field+'_ref';
      if (!Object.hasOwn(part,key)) continue;
      const ref=part[key], value=ranges.get(ref),id=mode==='yuanbao'?item.id:item.message_id;
      const start=source.indexOf('<!--cloudig-ui-v1:'+ref+'-->');
      const article=source.lastIndexOf('<article ',start),tag=source.slice(article,source.indexOf('>',article)+1);
      if (Object.hasOwn(part,field) || seen.has(ref) || !value || article<0 || !tag.includes(' data-message-id="'+id+'"') ||
          mode==='gpt'&&(part.intelligent_ui?.record_id!==id || !value.startsWith('<section class="osis-intelligent-ui" data-osis-ui-owner="'+id+'">'))||
          mode==='yuanbao'&&!tag.includes(' data-message-index="'+item.index+'"')||
          mode==='mistral'&&(!tag.includes(' data-message-version="'+item.message_version+'"')||
            !source.startsWith('<section class="osis-work-canvas" data-osis-canvas-id="'+item.native?.id+'" data-osis-canvas-version="'+item.version+'">',source.lastIndexOf('<section class="osis-work-canvas"',start))))
        throw Error('Missing or foreign UI reference '+ref);
      seen.add(ref);part[field]=value;delete part[key];
    }
  }
  const items=mode==='yuanbao'?data.messages:mode==='mistral'?data.canvases:data.items;
  if(Array.isArray(items))expand(body,items);
  for (const [key,items] of Object.entries(data.items_by_node||{})) {
    if(!Object.hasOwn(data.rendered_nodes||{},key)) {
      if(items.some(it=>it.parts?.some(p=>Object.hasOwn(p,'html_ref')))) throw Error('Missing branch projection');
      continue;
    }
    const src=data.rendered_nodes[key];
    if(typeof src!=='string') continue;
    expand(src,items);
    data.rendered_nodes[key]=src.replace(/<!--\/?cloudig-ui-v1:([1-9]\d*)-->/g,(m,id)=>seen.has(Number(id))?'':m);
  }
  delete data.cloudig_ui_storage;
  return data;
}
