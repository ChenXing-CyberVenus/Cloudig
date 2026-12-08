// Reference for parsers: return exact pre-storage file source without running
// a single archive script, resolving online links, or normalizing authored HTML.
import {parse} from 'parse5';
export function expandArchiveBytes(html) {
  const type='application/vnd.cloudig.bytes-v1+json';
  if(!html.includes(type))return html;
  const doc=parse(html,{sourceCodeLocationInfo:true}), pool=new Map(), edits=[];
  const visit=node=>{
    const attrs=Object.fromEntries((node.attrs||[]).map(a=>[a.name,a.value])),loc=node.sourceCodeLocation;
    for(const [k,field] of Object.entries(attrs)){
      const m=/^data-cloudig-b(\d+)$/.exec(k);if(!m)continue;
      const val=attrs[field], comma=val?.indexOf(',');
      if(!['src','href'].includes(field)||!val?.startsWith('data:')||comma<0||
          !val.slice(0,comma).endsWith(';base64')||pool.has(m[1]))throw Error('Invalid byte source '+m[1]);
      pool.set(m[1],val.slice(comma+1));const p=loc.attrs[k];
      if(html[p.startOffset-1]!==' ')throw Error('Malformed storage attribute');
      edits.push([p.startOffset-1,p.endOffset,'']);
    }
    if(node.tagName==='script'&&attrs.type===type) {
      const start=loc.startTag.endOffset,end=loc.endTag.startOffset,local=new Map(),p=loc.attrs.type;
      const data=html.slice(start,end).replace(/~cgB(\d+)=~([A-Za-z0-9+/]+={0,2})/g,(_,id,v)=>{
        if(local.has(id)||pool.has(id))throw Error('Duplicate byte source '+id);local.set(id,v);return v;
      }).replace(/~cgB(\d+)~/g,(_,id)=>{
        const v=local.get(id)??pool.get(id);if(v===undefined)throw Error('Unresolved byte reference '+id);return v;
      });
      edits.push([p.startOffset,p.endOffset,html.slice(p.startOffset,p.endOffset).replace(type,'application/json')],[start,end,data]);
      const nodes=node.parentNode.childNodes,next=nodes[nodes.indexOf(node)+1];
      if(next?.tagName!=='script'||!next.attrs.some(a=>a.name==='data-cloudig-bytes-reader'))throw Error('Missing archive bootstrap');
      edits.push([next.sourceCodeLocation.startOffset,next.sourceCodeLocation.endOffset,'']);
    }
    for(const c of node.childNodes||[])visit(c);
  };visit(doc);
  const out=[];let pos=0;
  for(const [a,b,v] of edits.sort((x,y)=>x[0]-y[0])){if(a<pos)throw Error('Overlapping storage instructions');out.push(html.slice(pos,a),v);pos=b}
  out.push(html.slice(pos));return out.join('');
}
