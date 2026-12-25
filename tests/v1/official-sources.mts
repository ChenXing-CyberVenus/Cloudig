import assert from 'node:assert/strict';
import { copyFile, readFile, readdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import type { JsonObject } from '../../src/core/contracts/types.mts';
import { locateConversationMessage } from '../../src/app/reader/message-location.mts';
import { readingOccurrences, selectedSequence } from '../../src/core/records/reading-sequence.mts';
import { OfficialZip } from '../../src/adapters/parser/official-zip.mts';
import { inspectOfficialJson } from '../../src/adapters/parser/official-json-layout.mts';

// The public snapshot intentionally omits private Sample inventories. Only
// real-archive tests need the local default; an explicit directory wins.
export async function recordSampleDirectory(): Promise<string> {
  const supplied=process.env["CLOUDIG_RECORD_SAMPLE"];
  if(supplied)return path.resolve(supplied);
  const manifest=new URL("../../src/adapters/parser/contracts/sample-waterline.json",import.meta.url);
  const {batch}=JSON.parse(await readFile(manifest,"utf8"));
  assert(typeof batch==="string" && batch.length>0);
  return path.resolve("../Organized/Sample",batch);
}

// The private regression lives outside the product. No account IDs, dated
// filenames, downloads or mutations under the source directory.
type Kind = 'grok'|'mistral'|'deepseek'|'deepseekLegacy'|'qwen'|'chatgpt'|'claude'|'claudeCode'|'muse'|'gemini';
const directory=path.resolve(process.env['CLOUDIG_OFFICIAL_ROOT'] || '../Organized/各网站导出会话记录');
const overrides: Record<Kind,string> = {
  grok:'CLOUDIG_GROK_ZIP',mistral:'CLOUDIG_MISTRAL_ZIP',deepseek:'CLOUDIG_DEEPSEEK_ZIP',
  deepseekLegacy:'CLOUDIG_DEEPSEEK_OFFICIAL',qwen:'CLOUDIG_QWEN_OFFICIAL',chatgpt:'CLOUDIG_CHATGPT_ZIP',
  claude:'CLOUDIG_CLAUDE_ZIP',claudeCode:'CLOUDIG_CLAUDE_CODE_ZIP',gemini:'CLOUDIG_GEMINI_ZIP',muse:'CLOUDIG_MUSE_ZIP'
};
const files=async (dir:string)=> (await readdir(dir,{withFileTypes:true})).filter(f=>f.isFile()).map(f=>path.join(dir,f.name));
async function inventory(){
  const paths=new Map<string,string[]>();
  const push=(key:string,file:string)=>paths.set(key,[...paths.get(key)??[],file]);
  for(const file of await files(directory)){
    if(/\.json$/iu.test(file)){
      const info=await inspectOfficialJson(file).catch(()=>undefined);
      if(info?.platform==='qwen')push('qwen',file);
      if(info?.platform==='deepseek')push('deepseekLegacy',file);
    }else if(/\.zip$/iu.test(file)){
      const zip=await OfficialZip.open(file);
      try{
        // Standalone third-party archives may be stored alongside official exports.
        let layout;
        try {layout=zip.layout();}catch{continue;}
        if(layout.platform==='chatgpt'||layout.platform==='claude')layout=await zip.validatedLayout();
        push(layout.platform==='claude'&&layout.jsonEntries.some(n=>n.includes('claude_code_cloud/'))?'claudeCode':layout.platform,file);
      }finally{await zip.close();}
    }
  }
  return paths;
}
let discovery:ReturnType<typeof inventory>|undefined;
export async function officialFile(kind:Kind):Promise<string>{
  const override=process.env[overrides[kind]];
  if(override)return path.resolve(override);
  const matches=(await (discovery??=inventory())).get(kind)??[];
  if(kind==='deepseekLegacy'&&!matches.length){
    const legacy=path.join(directory,'legacy');
    const dirs=await readdir(legacy,{withFileTypes:true});
    for(const d of dirs.filter(d=>d.isDirectory()&&/^deepseek/iu.test(d.name))){
      for(const f of await files(path.join(legacy,d.name))){
        if(path.basename(f)==='conversations.json' && (await inspectOfficialJson(f)).platform==='deepseek')matches.push(f);
      }
    }
  }
  assert.equal(matches.length,1,'Need one '+kind+' original under '+directory+' or set '+overrides[kind]+' (found '+matches.length+')');
  return matches[0]!;
}

export async function withOfficialZip<T>(kind:Kind,run:(zip:OfficialZip,entries:readonly string[])=>Promise<T>):Promise<T>{
  const zip=await OfficialZip.open(await officialFile(kind));
  try{
    const layout=await zip.validatedLayout();
    assert.equal(layout.platform,kind==='claudeCode'?'claude':kind);
    assert(layout.jsonEntries.length>0);
    return await run(zip,layout.jsonEntries);
  }finally{await zip.close();}
}

export async function copyClaudeJson(root:string) {
  const file=process.env['CLOUDIG_RECORD_CLAUDE_ALL']||process.env['CLOUDIG_RECORD_CLAUDE'];
  const target=path.join(root,'Inbox','conversations.json');
  if(file)await copyFile(file,target);
  else await withOfficialZip('claude',async(zip,entries)=>{
    assert.equal(entries.length,1);
    await pipeline(zip.chunks(entries[0]!),createWriteStream(target,{flags:'wx'}));
  });
  return target;
}

/** Compare the native graph with what Reader actually traverses. A missing
 * parent stays a separate start. Never infer an edge from array offsets. */
export function assertOfficialGraph(record:JsonObject,edges:Map<string,string|undefined>,choice?:string){
  const rows=readingOccurrences(record['messages'] as JsonObject[]);
  assert.equal(rows.length,edges.size);
  assert.deepEqual(new Set(rows.map(m=>String(m['id']))),new Set(edges.keys()));
  let missing=0;
  const parents=new Set<string>();
  for(const row of rows){
    const parent=edges.get(String(row['id']));
    if(parent&&!edges.has(parent))missing++;
    if(parent)parents.add(parent);
    assert.equal(row['parent'],parent&&edges.has(parent)?parent:undefined,'Predecessor of '+row['id']);
  }
  if(missing)assert((record['limitations'] as JsonObject[]).some(l=>l['code']==='source_parent_omitted'));
  const roots=Array.from(edges.keys()).filter(id=>!edges.has(edges.get(id)!));
  if(roots.length>1){
    const entry=(record['messages'] as JsonObject[])[0]!;
    const routes=entry["branches"] as JsonObject[][];
    assert.deepEqual(routes.map(route=>route[0]!["id"]),roots);
    if(!choice||!edges.has(choice))assert.equal(entry['selected'],undefined);
    for(const id of roots){
      const jump=locateConversationMessage({messages:rows,ordered_sequence:true},id);
      const path=selectedSequence(rows,jump.selectedLeaf).path;
      assert.equal(rows[path[0]!]!['id'],id);
    }
    for(const leaf of edges.keys()){
      if(parents.has(leaf))continue;
      const path:string[]=[];
      for(let id:string|undefined=leaf;id&&edges.has(id);id=edges.get(id)){
        assert(path.length<edges.size,"Cycle in original source");
        path.push(id);
      }
      assert.deepEqual(selectedSequence(rows,leaf).path.map(i=>rows[i]!['id']),path.reverse());
    }
  }
  if(choice&&edges.has(choice)){
    const branch=selectedSequence(rows);
    if(!parents.has(choice))assert.equal(branch.current,choice);
    // Some exports nominate an intermediate node. Only its path is evidenced.
    assert(branch.path.some(i=>rows[i]!['id']===choice));
  }
  return rows;
}
