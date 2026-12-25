// Trusted, non-executing entry for repackers, audit and fixtures. Restore this
// outer layer first; do not parse or reserialize the original JSON or HTML.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const shared = ['byte-storage','refs'].map(name=>readFileSync(new URL('../bookmarklets/vendor/osis-archive-'+name+'.js',import.meta.url),'utf8')).join('\n').replace('const refs=false;','const refs=true;');
const {osisShareArchiveBytes,osisSpanCheck,osisByteTags} = vm.runInNewContext(shared+'\n;({osisShareArchiveBytes,osisSpanCheck,osisByteTags})');
export {osisShareArchiveBytes as shareArchiveBytes};
export function restoreArchiveRefs(html,limit=1024**3){
  if(!html.includes('data-cgx-'))return html;
  const saved=new Map(),count=new Map();
  function add(k,v){
    if(!/^\d+_[a-z0-9]+_[1-9]\d*$/.test(k)||saved.has(k)||!v||!/^[a-zA-Z0-9+/]+={0,2}$/.test(v)||v.length%4||osisSpanCheck(v)!==k.split('_')[1])
      throw Error('Invalid shared resource '+k);
    if((limit-=v.length*Number(k.split('_')[2]))<0)throw Error('Shared resource expansion limit');
    saved.set(k,v);
  }
  let init=0,identified=false;
  osisByteTags(html,(tag,attrs,start,end,close)=>{
    if(tag==='script'&&('data-cgx-init' in attrs||'data-cgx-step' in attrs||'data-cgx-t' in attrs))identified=true;
    if(attrs['data-cgx-pool']){
      if(tag!=='script'||++init!==1)throw Error('Invalid resource pool');
      const s=html.slice(end,close);
      if(s)for(const item of s.split(',')){
        const i=item.indexOf(':');add(item.slice(0,i),item.slice(i+1));
      }
    }
    for(const k in attrs)if(k.startsWith('data-cgx-b')){
      const source=attrs[attrs[k].val]?.val;
      if(!/^data:[^,]{0,240};base64,/i.test(source))throw Error('Missing source '+k);
      add(k.slice(10),source.slice(source.indexOf(',')+1));
    }
  });
  if(!init&&!identified&&!saved.size)return html;
  if(!init||!saved.size||!html.includes('<script data-cgx-init="'))throw Error('Missing resource table');
  const restored=html.replace(/<span data-cgx-note role="alert">[^<]*<\/span><script type="application\/octet-stream" data-cgx-pool>[^<]*<\/script><script data-cgx-init="\d+">[\s\S]*?<\/script>/g,'')
    .replace(/<script data-cgx-step>[^<]*<\/script>/g,'')
    .replace(/ data-cgx-leaf=""/g,'')
    .replace(/ data-cgx-b\d+_\w+="\w+"/g,'')
    .replace(/ type="application\/vnd\.cloudig\.refs\+json" data-cgx-t=""/g,'')
    .replace(/data-cgx-(?=(?:src|href|srcdoc|poster|style|type)\s*=)/g,'')
    .replace(/~cgX(\d+_\w+)~/g,(_,id)=>{
      if(!saved.has(id))throw Error('Unresolved shared resource '+id);
      const n=(count.get(id)||0)+1;
      if(n>Number(id.split('_')[2]))throw Error('Excess shared references');
      count.set(id,n);return saved.get(id);
    });
  if(count.size!==saved.size||[...count].some(([k,n])=>n!==Number(k.split('_')[2]))||/~cgX|data-cgx-|cloudig\.refs/i.test(restored))throw Error('Incomplete resource references');
  return restored;
}
