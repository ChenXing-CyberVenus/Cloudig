import { isJsonObject, type JsonObject } from "../../../core/contracts/types.mts";

const obj=(v:unknown):JsonObject=>isJsonObject(v)?v:{};
const list=(v:unknown):JsonObject[]=>Array.isArray(v)?v.filter(isJsonObject):[];
const text=(v:unknown)=>typeof v==="string"||typeof v==="number"?String(v):"";
const started="subagent_started",finished="subagent_finished";
const marker=(s:JsonObject)=>s["kind"]===started || s["kind"]===finished;
const actor=(s:JsonObject)=>text(s["agent_id"]) || (marker(s)?text(s["subject_id"]):"");
const join=(...items:string[])=>items.filter(Boolean).join(" · ");
type Fold = {root: HTMLDetailsElement;body: HTMLElement};
export type MuseContext = {
  doc:Document; en:boolean;
  fold:(title:string,closed:boolean)=>Fold;
  defer:(group:Fold,fill:()=>void)=>void;
  markdown:(value:string)=>HTMLElement;
  stamp:(value:string)=>string;
};

// Restore paragraph boundaries for flattened report outlines only. There
// is no evidence for where an inline heading ends, so never enlarge the
// whole paragraph. Leave code, standalone headings and normal prose intact.
export function reportLayout(value:string):string {
  if(!/^#{1,6} /u.test(value) || /^(?:\x60{3}|~{3})/mu.test(value))return value;
  return value.split("\n").map(line=>{
    const outline=/(?:^| )#{2,6} +(?=\d+[.)、]|[一二三四五六七八九十]+、)/gu;
    if((line.match(outline)?.length??0)<2 || line.includes("\x60\x60"))return line;
    const parts=line.split(/(\x60[^\x60]*\x60)/gu);
    if(parts.at(-1)?.includes("\x60"))return line;
    return parts.map((part,i)=>i%2?part:part.replace(outline,"\n\n")
      .replace(/ +(?=- \*\*)/gu,"\n")).join("").trim();
  }).join("\n");
}

function reportBody(value:unknown,ctx:MuseContext):HTMLElement {
  if(typeof value!=="string"){
    const pre=ctx.doc.createElement("pre");pre.textContent=JSON.stringify(value,null,2);return pre;
  }
  const source=reportLayout(value)
    .replace(/\[([^\]\n]+)\]\(sandbox:\/\/[^()\s]+\)/gu,"$1");
  const body=ctx.markdown(source);
  body.classList.add("cloudig-muse-report");
  return body;
}

/** A task receipt is a separate observation, never the full agent reply. */
export function museReceipt(ctx:MuseContext,value:JsonObject,closed:boolean):HTMLElement|undefined {
  const output=obj(value["output"]),tasks=list(obj(output["details"])["tasks"]);
  if (output["type"]!=="task_running" || !tasks.length) return;
  const fold=ctx.fold(join(ctx.en?"Background tasks":"后台任务回执",String(tasks.length)),closed);
  fold.root.classList.replace("cloudig-nested-process","cloudig-process");
  fold.root.classList.add("cloudig-tool","cloudig-muse-receipt");
  ctx.defer(fold,()=>{
    const note=text(output["subtitle"]);
    if(note)fold.body.append(ctx.markdown(note));
    for (const task of tasks) {
      const item=ctx.doc.createElement("div"),title=ctx.doc.createElement("strong");
      title.textContent=join(text(task["label"]) || (ctx.en?"Task":"任务"),text(task["status"]));
      item.append(title);
      const preview=text(task["response_preview"]);
      if(preview) {
        const p=ctx.doc.createElement("p");
        p.textContent=(ctx.en?"Preview · ":"预览 · ")+preview;
        item.append(p);
      }
      fold.body.append(item);
    }
    const raw=ctx.fold(ctx.en?"Source record":"原始记录",true);
    ctx.defer(raw,()=>raw.body.append(reportBody(output,ctx)));fold.body.append(raw.root);
  });
  return fold.root;
}

type Group = {no:number; steps:JsonObject[]; fold?:Fold; label:string; depth?:number};
type Row = {node:HTMLElement; group?:Group};
export function museActivity(ctx:MuseContext, blocks:JsonObject[], open:boolean):HTMLElement|undefined {
  const entries=blocks.map(b=>obj(b["value"]));
  const first=entries.findIndex(v=>v["type"]==="tool"), last=entries.findLastIndex(v=>v["type"]==="tool");
  if(first<0 || entries.some((v,i)=>i<first||i>last?v["type"]!=="markdown":
    v["type"]!=="tool" || v["kind"]!=="activity" || !obj(v["output"])["kind"]))return;
  const steps=entries.slice(first,last+1).map(v=>obj(v["output"]));
  if(!steps.some(s=>"action_index" in s || "agent_id" in s || marker(s)))return;
  const {doc,en}=ctx;
  const root=doc.createElement("div"), panel=doc.createElement("div");
  root.className="cloudig-muse-activity";
  root.dataset["steps"]=String(steps.length);
  const groups=new Map<string,Group>();
  for(const s of steps){
    const id=actor(s);
    if(!id || groups.has(id) || !(marker(s) || Number(s["agent_depth"])>0))continue;
    const no=groups.size+1;
    groups.set(id,{no,steps:[],label:(en?"Subagent ":"子智能体 ")+String(no).padStart(2,"0")});
  }
  for(const s of steps) groups.get(actor(s))?.steps.push(s);
  for(const v of entries.slice(0,first))root.append(ctx.markdown(text(v["text"])));
  const bar=doc.createElement("div"), meta=doc.createElement("span");
  bar.className="cloudig-muse-order";
  meta.textContent=join(en?steps.length+" steps":steps.length+" 步",groups.size?(en?groups.size+" subagents":groups.size+" 个子智能体"):"");
  bar.append(meta);
  for(const g of groups.values()){
    const start=g.steps.find(s=>s["kind"]===started), end=g.steps.findLast(s=>s["kind"]===finished);
    const depth=new Set(g.steps.map(s=>s["agent_depth"]).filter((n):n is number=>typeof n==="number" && n>0 && Number.isInteger(n)));
    const level=depth.size===1?[...depth][0]:undefined;
    if(level)g.depth=level;
    const name=text(start?.["agent_name"] || start?.["title"] || end?.["title"]);
    const tools=g.steps.filter(s=>s["kind"]==="tool_call").length;
    const state=end?.["status"]==="SUCCESS"?(en?"Report received":"已回交"):text(end?.["status"]);
    const fold=g.fold=ctx.fold(join(g.label,name),!open);
    fold.root.classList.add("cloudig-muse-delegate");
    fold.root.dataset["agent"]=String(g.no);
    const badge=doc.createElement("small");
    badge.textContent=join(level?(en?"Level "+level:"第 "+level+" 层"):"",en?tools+" tool calls":tools+" 次工具调用",state);
    fold.root.querySelector("summary")!.append(badge);
  }
  const rows:Row[]=steps.map((s,i)=>{
    const group=groups.get(actor(s));
    const heading= s["kind"]===started?(en?"Assigned task":"委派任务"):s["kind"]===finished?(en?"Report":"回交报告"):text(s["title"]||s["kind"]);
    const fold=ctx.fold(join(heading, s["status"]==="SUCCESS"?"":text(s["status"])),!open);
    const who=group?.label ?? (s["agent_depth"]===0?(en?"Main agent":"主代理"):"");
    const idx=doc.createElement("span");idx.className="cloudig-muse-step-index";idx.textContent=text(s["action_index"]) || String(i+1);
    const label=doc.createElement("span");label.className="cloudig-muse-actor";label.textContent=who;
    fold.root.querySelector("summary")!.prepend(idx,label);
    fold.root.dataset["step"]=String(i);
    fold.root.classList.add("cloudig-muse-step");
    if(group)fold.root.dataset["owner"]=String(group.no);
    ctx.defer(fold,()=>{
      const at=text(s["created_at"]);
      const extra=join(at && Number.isFinite(Date.parse(at))?ctx.stamp(at):at,marker(s)?text(s["title"]):"");
      if(extra){const tag=doc.createElement("small");tag.textContent=extra;fold.body.append(tag);}
      if(s["subtitle"])fold.body.append(ctx.markdown(text(s["subtitle"])));
      if(s["report"])fold.body.append(reportBody(s["report"],ctx));
    });
    return {node:fold.root,...(group?{group}:{})};
  });
  const button=doc.createElement("button");
  const display=(ordered:boolean)=>{
    root.dataset["order"]=ordered?"original":"grouped";
    button.textContent=ordered?(en?"Group by agent":"按执行者分组"):(en?"Original order":"原始顺序");
    // Move, do not copy, the same disclosure nodes. A report may precede
    // further calls by the same agent. Only an explicit parent can nest it.
    const placed=new Set<Group>();
    panel.replaceChildren();
    if(!ordered)for(const g of groups.values())g.fold!.body.replaceChildren();
    for(const {node,group} of rows){
      if(ordered || !group){panel.append(node);continue;}
      if(!placed.has(group)){
        placed.add(group);
        const parents=new Set(group.steps.map(s=>text(s["parent_agent_id"])).filter(Boolean));
        const parent=parents.size===1?groups.get([...parents][0]!):undefined;
        const host=parent && group.depth && parent.depth===group.depth-1 ? parent.fold!.body : panel;
        host.append(group.fold!.root);
      }
      group.fold!.body.append(node);
    }
  };
  if(groups.size){
    button.type="button";button.addEventListener("click",()=>display(root.dataset["order"]!=="original"));
    bar.append(button);
  }
  root.append(bar,panel);
  display(false);
  for (const v of entries.slice(last+1))root.append(ctx.markdown(text(v["text"])));
  return root;
}
