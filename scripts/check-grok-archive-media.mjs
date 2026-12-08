// Compare two exports of the SAME conversation, branch and profile against a
// known-good reading copy. Identical cold/repeat omissions are not a baseline.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {expandArchiveBytes} from './read-archive-byte-storage.mjs';
const digest=s=>createHash('sha256').update(s).digest('hex');
function media(file){
  const window=new JSDOM(expandArchiveBytes(fs.readFileSync(file,'utf8'))).window;
  try{
    const d=window.document,p=JSON.parse(d.getElementById('grok-export-data').textContent),body=d.querySelector('main');
    const owner=e=>{const id=e.closest('[data-source-id]')?.dataset.sourceId||e.closest('[data-node-id]')?.dataset.nodeId;assert(id,'media without message owner');return id};
    const blob=(e,attr)=>{const v=e.getAttribute(attr)||'';assert(v.startsWith('data:')&&v.includes(';base64,'),'not embedded');const b=Buffer.from(v.slice(v.indexOf(',')+1),'base64');assert(b.length>0,'empty resource');return digest(b)};
    const images=[...body.querySelectorAll('img')].map(e=>[owner(e),blob(e,'src')]);
    const files=[...body.querySelectorAll('a[download][href*=";base64,"]')].map(e=>[owner(e),e.download,blob(e,'href')]);
    const diagrams=[...body.querySelectorAll('.osis-mermaid-card')].map(e=>{const svg=e.querySelector('svg'),code=e.querySelector('pre,code')?.textContent.trim();assert(svg?.querySelector('path,rect,polygon,line')&&code,'missing Mermaid source or drawing');return [owner(e),digest(code)]});
    return {conversation:p.conversation_id,profile:p.exporter_version.replace(/^[\d.]+-/,''),path:p.current_path_response_ids||p.messages?.map(m=>m.response_id),images,files,diagrams};
  }finally{window.close()}
}
const [before,after]=process.argv.slice(2);assert(before&&after,'usage: node scripts/check-grok-archive-media.mjs known-good.html candidate.html');
const witness=media(before),current=media(after);assert(witness.conversation&&witness.images.length,'known-good case needs an identified conversation and images');
for(const key of Object.keys(witness))assert.deepEqual(current[key],witness[key],'Grok changed '+key+'; inspect the original before accepting');
console.log(JSON.stringify({ok:true,images:current.images.length,diagrams:current.diagrams.length,files:current.files.length}));
