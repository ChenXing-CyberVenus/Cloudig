import {expandArchiveBytes} from './read-archive-byte-storage.mjs';
import {expandReadingPaint} from './read-archive-paint.mjs';
import {restoreUiProjections} from './read-archive-ui-projections.mjs';
import {parse} from 'parse5';

// Reference handoff, not a change to the installed Parser. No browser, script
// execution, network or filesystem access. Accepts old and new HTML source.
export function readBookmarkStorage(source) {
  const html=expandArchiveBytes(expandReadingPaint(source)), sections=new Map();
  function visit(node){
    const attrs=node.tagName==='script'?Object.fromEntries(node.attrs.map(a=>[a.name,a.value])):null;
    if(attrs?.type!=='application/json'||!attrs.id){for(const c of node.childNodes||[])visit(c);return}
    const id=attrs.id,loc=node.sourceCodeLocation;
    if(sections.has(id))throw Error('Duplicate machine section: '+id);
    const data=JSON.parse(html.slice(loc.startTag.endOffset,loc.endTag.startOffset));
    if(data&&typeof data==='object'&&Object.hasOwn(data,'cloudig_ui_storage')){
      const mode=new Map([['chatgpt-export-data','gpt'],['mistral-work-data','mistral'],['yuanbao-export-data','yuanbao']]).get(id);
      if(!mode)throw Error('Unknown projection owner: '+id);
      restoreUiProjections(html.slice(0,loc.startOffset),data,mode);
    }
    sections.set(id,data);
  }visit(parse(html,{sourceCodeLocationInfo:true}));
  return sections;
}
