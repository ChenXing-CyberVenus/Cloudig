#!/usr/bin/env node
// No network or private identifiers in the report. URLs are returned only
// to local callers using readCases(), never written into the tracked tree.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {currentBookmarkletBuildTargets as targets} from './build-current-bookmarklets.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const names=['轻装','全量','整树'],profiles=['light','full','all-branches'];
const platforms={Muse:'muse',ChatGPT:'chatgpt',Claude:'claude',Gemini:'gemini',DeepSeek:'deepseek',Grok:'grok','豆包':'doubao',Mistral:'mistral',Kimi:'kimi',Qwen:'qwen','ChatGLM.cn':'chatglm','Z.ai':'zai','腾讯元宝':'yuanbao'};
export function readCases(reg=fs.readFileSync(path.join(root,'tests/private/2026-12-05_书签安装后逐页代下载标准-GPT-6.2-Astra.md'),'utf8'),cards=fs.readFileSync(path.join(root,'bookmarklets/WEEKLY_CASES.md'),'utf8')){
  const rows=[],keys=new Set(),urls=new Set();
  const links=[...reg.matchAll(/\[([^\]]+)\]\([^)]*WEEKLY_CASES\.md#([\w-]+)\)/g)];
  const anchors=[...cards.matchAll(/<a id="([\w-]+)"/g)].map(m=>m[1]);
  let targeted=false;
  for(const line of reg.split('## 判定依据')[0].split(/\r?\n/)){
    if(line==='### 定向回归（不轮值）'){targeted=true;continue}
    if(!line.startsWith('| ')||!line.includes(']('))continue;
    const [,site,cell,which]=line.split('|').map(x=>x.trim()),platform=platforms[site], [,title,url]=/^\[(.*?)\]\((https:\/\/[^)]+)\)$/.exec(cell)||[];
    if(!platform||!url||urls.has(url))throw Error('Invalid/duplicate case on '+site);
    const match=links.filter(m=>title===m[1]||title.startsWith(m[1]+' · '));
    const id=match[0]?.[2],available=targets.filter(t=>t.platform===platform);
    const picks=which.split('、').map(x=>profiles[names.indexOf(x)]);
    if(match.length!==1||anchors.filter(x=>x===id).length!==1||keys.has(id)||!picks.length||new Set(picks).size!==picks.length||picks.some(p=>!available.some(t=>t.profile===p)))throw Error('Review mapping: '+site+' '+title);
    urls.add(url);keys.add(id);rows.push({id,platform,title,url,picks:targeted?[]:picks,available,...(targeted?{targeted:picks}:{})});
  }
  if(rows.length!==anchors.length||rows.length!==links.length||targets.some(t=>!rows.some(r=>r.platform===t.platform&&r.picks.includes(t.profile))))throw Error('Case table, cards or target coverage not in sync');
  return rows;
}
export function inspect(rows,round){
  const grid=rows.flatMap(r=>r.available.filter(t=>r.picks.includes(t.profile)).map(t=>({id:r.id,slot:t.id,version:t.version})));
  const sets=new Map();
  for(const cell of grid)if(!cell.slot.startsWith('claude:')){
    if(!sets.has(cell.slot))sets.set(cell.slot,[]);sets.get(cell.slot).push(cell);
  }
  const regular=rows.filter(r=>r.picks.length);
  const result={pages:regular.length,samples:grid.length,engineering:regular.reduce((a,b)=>a+b.available.length,0),targeted:rows.reduce((a,b)=>a+(b.targeted?.length||0),0),weeklyPages:regular.filter(r=>r.platform!=='claude').length,weeklyCells:[...sets.values()].flat().length,cycles:Math.max(...Array.from(sets.values(),v=>v.length))};
  if(round){
    const m=/^([ABC])([1-9]\d*)$/i.exec(round);
    if(!m||!Number.isSafeInteger(+m[2]))throw Error('Expected A1, B1, C1, A2, ...');
    result.plan=[...sets].filter(([k])=>k.endsWith(':'+profiles['ABC'.indexOf(m[1].toUpperCase())])).map(([,a])=>a[(+m[2]-1)%a.length]);
  }
  return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))console.log(JSON.stringify(inspect(readCases(),process.argv[2]),null,2));
