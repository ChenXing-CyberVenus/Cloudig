// Reference for parsers: return exact pre-storage file source without running
// a single archive script, resolving online links, or normalizing authored HTML.
import {parse} from 'parse5';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {osisRestoreClaude} from './restore-claude-payload.mjs';
const v2='application/vnd.cloudig.bytes-v2+json';
export function restoreClaudeStorage(section, limit=512*1024*1024){
  const o=JSON.parse(section),z=o.cloudig_section;
  if(!z||z.codec!=='claude-json-gzip/1'||![z.bytes,z.packed].every(n=>Number.isSafeInteger(n)&&n>0&&n<=limit)
     ||typeof z.data!=='string'||z.data.length>limit*2) throw Error('Invalid Claude storage');
  const decode=s=>{const b=Buffer.from(s,'base64');if(b.toString('base64')!==s)throw Error('Invalid Base64');return b};
  const plain=gunzipSync(decode(z.data),{maxOutputLength:z.packed});
  const payload=osisRestoreClaude(o,plain,b=>Buffer.from(b).toString('base64'),decode);
  const text=JSON.stringify(payload).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  if(Buffer.byteLength(text)!==z.bytes||createHash('sha256').update(text).digest('hex')!==z.sha256)throw Error('Claude payload mismatch');
  return text;
}
import {restoreArchiveRefs} from './restore-archive-refs.mjs';
export function expandArchiveBytes(html) {
  html=restoreArchiveRefs(html);
  const type='application/vnd.cloudig.bytes-v1+json';
  if(!html.includes(type)&&!html.includes(v2))return html;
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
    if(node.tagName==='script'&&attrs.type===v2) {
      if(attrs.id!=='claude-export-data')throw Error('Unexpected Claude section');
      const a=loc.startTag.endOffset,b=loc.endTag.startOffset,p=loc.attrs.type;
      edits.push([p.startOffset,p.endOffset,html.slice(p.startOffset,p.endOffset).replace(v2,'application/json')],[a,b,restoreClaudeStorage(html.slice(a,b))]);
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
