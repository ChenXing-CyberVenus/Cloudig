import { pluginPresentation } from "./claude-duet-recommendations.mts";
import { mergeTimed } from "./timed-messages.mts";
import { duetExecution } from "./claude-duet-execution.mts";
import { duetMarks } from "./source-marks.mts";
import { inferImageMime } from "./embedded-data.mts";
import { createHash } from "node:crypto";
import type { JsonObject, JsonValue } from "../../core/contracts/types.mts";
import type { AdapterParseContext, SourceAdapter } from "../../app/parser/adapter.mts";
import { projectMarkdownWithDiagrams as markdown } from "./markdown-diagrams.mts";
import { workContainer } from "./work-container.mts";
import { SurfaceRecord, iso, list, obj, str, web } from "./surface-record.mts";

const ids = (s: unknown): string[] => Array.isArray(s) ? s.map(str).filter(Boolean) : [];
const compact = (...parts: unknown[]) => parts.map(str).filter(Boolean).join("\n\n");
const dataString = (v: JsonValue | undefined) => str(v) || (v && typeof v === "object" ? JSON.stringify(v, null, 2) : "");
function parsedBody(text: string): JsonObject {
  if (text.trimStart().startsWith("{")) try { return obj(JSON.parse(text)); } catch { /* ordinary prose */ }
  return {};
}
function resource(out: SurfaceRecord, raw: JsonObject, profile: string): string {
  const name = str(raw["filename"] || raw["name"]), mime = str(raw["mime_type"]) || "application/octet-stream";
  const url = str(raw["data_url"]), digest = str(raw["sha256"]), kind = mime.startsWith("image/") ? "image" : "file";
  if (url.startsWith("data:")) return out.dataUri(url, kind, name, digest || undefined);
  if (typeof raw["content"] === "string") {
    const body = raw["content"];
    if (digest && createHash("sha256").update(body).digest("hex") !== digest) throw new TypeError("Claude exported file checksum mismatch");
    return out.file(body, name || "document", /\.html?$/iu.test(name) ? "text/html" : mime);
  }
  return out.unavailable(kind, name, mime, profile === "light" ? "metadata_only" : "missing", str(raw["href"]),
    digest ? { sha256: digest, ...(typeof raw["size"] === "number" ? { bytes: raw["size"] } : {}) } : undefined);
}
const status = (title: string, text: string): JsonObject => ({ type: "status", title, ...(text ? { text, format: "markdown" } : {}) });
function codeMessages(ctx: AdapterParseContext, out: SurfaceRecord, profile: string, models: Set<string>) {
  const rows = list(ctx.payload["messages"]), resources = new Map(list(ctx.payload["resources"]).map(r => [str(r["id"]), r]));
  const reports = new Map<string,JsonObject>(), tools = new Map<string,string>();
  for (const item of rows) for (const b of list(item["content"])) {
    const delegation = obj(b["delegation"]);
    if (delegation["call_id"] && delegation["report"]) reports.set(str(delegation["call_id"]), delegation);
    if (b["type"] === "tool_use" && b["id"]) tools.set(str(b["id"]),str(b["name"]));
  }
  for (const item of rows) {
    const rawRole = str(item["role"]), parts = list(item["content"]), id = str(item["id"]);
    const synthetic = item["model"] === "<synthetic>";
    const role = synthetic ? "system" : rawRole === "subagent" ? "assistant" : ["user","assistant","tool"].includes(rawRole) ? rawRole : "system";
    const actor = str(item["executing_agent_id"] || item["agent_id"]), model = synthetic ? "" : str(item["model"]);
    const peer = reports.get(str(item["report_ref"]));
    const blocks: JsonObject[] = [];
    if (peer) blocks.push({ type: "tool", kind: "activity", title: str(item["author"]) || "Report", name: "handoff", call: str(item["report_ref"]), status: "delivered" });
    else for (const part of parts) {
      const type = str(part["type"]), call = str(part["tool_use_id"] || part["id"]);
      if (type === "text") {
        if (role === "system" || item["attribution"] === "generated_input") blocks.push(status(str(item["author"]) || "Claude Code",str(part["text"])));
        else blocks.push(...markdown(str(part["text"])));
      } else if (type === "notice") {
        const n = obj(part["notice"]);
        blocks.push(status(str(part["label"] || n["title"] || n["kind"]) || "Claude Code",dataString(n["summary"] || n["description"] || n["body"] || n["suggestion"] || n["title"] || n)));
      } else if (type === "tool_use") {
        const name = str(part["name"]) || "Claude Code";
        blocks.push({ type:"tool",kind:"call",name,title:str(obj(part["input"])["description"]) || name,
          ...(call ? {call}:{}), input:part["input"] ?? {} });
      } else if (type === "tool_result") {
        const name = tools.get(call) || "Claude Code", delegation = obj(part["delegation"]);
        const { report: assignedReport, ...delegationInfo } = delegation;
        const content = part["content"], output: JsonValue = typeof content === "string" ? content :
          list(content).map(v=>v["type"]==="text" ? str(v["text"]) : v["type"]==="image" ? "[image]" : dataString(v)).join("\n");
        const result: JsonObject = { type:"tool",kind:"result",name,title:name,...(call ? {call}:{}),
          success: !part["is_error"], output: (part["change"] || part["delegation"]) ? {
            ...(part["change"] ? { change:part["change"] } : {}), ...(part["delegation"] ? { delegation:assignedReport && delegation["agentId"] ? delegationInfo : delegation } : {}),
            ...(!delegation["report"] ? { result:output } : {})
          } : output };
        blocks.push(result);
        if (delegation["agentId"] && delegation["report"]) {
          const report = status(str(delegation["label"]) || name, dataString(delegation["report"]));
          const resolved = str(delegation["resolvedModel"]);
          out.observe(report,{role:"assistant", sourceId:"agent-thread:"+str(delegation["agentId"]), ...(resolved ? {model:resolved}:{})});
          blocks.push(report);
        }
        for (const n of ids(part["file_ids"])) {
          const f = resources.get(n);
          if (f) blocks.push({ type:"attachment", resource:resource(out,f,profile) });
        }
      } else if (type !== "image") blocks.push(status(str(item["author"]) || type || "Claude Code", dataString(part)));
      for (const img of [part,...list(part["content"])].filter(p=>p["type"]==="image")) {
        const src = obj(img["source"]);
        if (str(src["data"])) {
          const data = str(src["data"]), mime = str(src["media_type"]) || inferImageMime(data);
          const resource = out.dataUri("data:"+(mime || "application/octet-stream")+";base64,"+data,mime?"image":"file");
          blocks.push({type:mime?"image":"attachment",resource});
        }
      }
    }
    if (model) models.add(model);
    const tool = role === "tool" && tools.get(str(parts[0]?.["tool_use_id"]));
    const other = rawRole === "subagent" && actor;
    out.push(id,role,iso(item["time"]),blocks,{
      ...(other ? {sourceId:"agent-thread:"+actor} : {}),
      ...(tool ? {name:tool} : other && !model ? {name:str(item["author"])} : {}), ...(model ? {model} : {})
    });
  }
}

function duetMessages(ctx: AdapterParseContext, out: SurfaceRecord, profile: string):JsonObject {
  const x=ctx.payload, scope=obj(x["scope"]), rows=list(x["messages"]);
  const fragments = new Map<string,string>();
  for (const f of ctx.reading?.fragments ?? []) {
    if (!f.html.includes("duet-native")) continue;
    fragments.set(f.messageId, fragments.has(f.messageId) ? "" : f.html);
  }
  const byId=new Map(rows.map(row=>[str(row["id"]),row]));
  if (byId.size!==rows.length) throw new TypeError("Duplicate Duet message id");
  const assets=new Map(list(x["resources"]).map(r=>[str(r["id"]),r]));
  const projects=list(x["projects"]), tasks=list(x["task_threads"]);
  const timeline = ids(scope["reading_ids"]).length ? ids(scope["reading_ids"]) : ids(x["timeline_ids"]);
  const order=new Set<string>(), process=new Set<string>(), roots=new Map<string,string>();
  // Threads coexist. Insert an owned task at its first recorded reference.
  // They are never competing assistant answers on a private branch.
  const tasksById = new Map(tasks.flatMap(t => ids(t["task_ids"]).map(id=>[id,t] as const)));
  const visitedTasks = new Set<JsonObject>();
  const place = (id:string) => {
    if (!byId.has(id) || order.has(id)) return;
    order.add(id);
    const m=byId.get(id)!, reading=obj(m["reading"]);
    for (const member of ids(reading["member_ids"])) if (member!==id && byId.has(member)) { order.add(member); process.add(member); }
    for (const reply of ids(obj(m["thread"])["reply_ids"])) if (byId.has(reply) && !timelineSet.has(reply)) {
      if (!order.has(reply)) roots.set(reply,id); order.add(reply);
    }
    for (const key of ids(reading["task_ids"])) {
      const task=tasksById.get(key); if (!task || visitedTasks.has(task)) continue;
      visitedTasks.add(task);
      for (const past of ids(task["process_ids"])) process.add(past);
      for (const member of ids(task["message_ids"])) if (!order.has(member) && !timelineSet.has(member)) {
        if (byId.has(member)) { roots.set(member,str(task["root_id"])); order.add(member); }
      }
    }
  };
  const timelineSet=new Set(timeline);
  for(const id of timeline) place(id);
  for(const t of tasks) {
    for(const id of ids(t["process_ids"])) process.add(id);
    for(const id of ids(t["message_ids"])) if(!order.has(id)) {roots.set(id,str(t["root_id"])); place(id);}
  }
  for(const row of rows) place(str(row["id"]));
  const execution=duetExecution(x,byId,out);
  const suggestions=new Map<string,JsonObject[]>();
  for(const notice of list(x["notices"])){
    const data=parsedBody(str(notice["body"])),root=str(data["root"]||notice["thread_root_id"]);
    if(data["kind"]!=="suggested_replies"||!byId.has(root)||byId.has(str(notice["id"])))continue;
    const entries=suggestions.get(root)??[]; entries.push(data); suggestions.set(root,entries);
  }
  const emittedFiles=new Set<string>();
  for(const id of order) {
    const m=byId.get(id)!, reading=obj(m["reading"]), raw=str(m["body"]), body=parsedBody(raw);
    const blocks:JsonObject[]=[], inputs=obj(body["input"]), widget = str(body["widget"]), kind=str(body["kind"]);
    const choice=str(reading["choice_label"]), author=str(m["author"]), group=roots.get(id);
    const isOperation=!!choice || m["composed"] === false && !!m["began_composed"];
    const role=process.has(id) || m["role"]==="notice" || isOperation ? "system" : m["role"]==="user" ? "user" : "assistant";
    const intro=str(obj(reading["presentation"])["intro"] || body["text"]);
    const delivery=execution.deliveries.get(id);
    if(delivery?.length)blocks.push({type:"reasoning",title:"Claude Duet",content:delivery});
    const fileIds = ids(m["resources"]);
    const media = fileIds.map(k=>assets.get(k)).filter((a):a is JsonObject=>!!a);
    const files:JsonObject[]=[], pictures:JsonObject[]=[];
    for (const a of media) {
      if (a["kind"]==="native_icon_font") continue;
      const rid=resource(out,a,profile), name=str(a["name"]), mime=str(a["mime_type"]);
      if (!choice && (kind==="widget" || kind==="connector_suggestion") && role!=="user" && a["kind"] && (mime.startsWith("image/") || a["kind"]==="place_photo")) {
        const path="media/"+pictures.length;
        files.push({path,resource:rid});
        const camera=a["kind"]==="place_map"?Object.fromEntries(["width","height","left","top","zoom","provider"].flatMap(k=>a[k]!==undefined?[[k,a[k]]]:[])):{};
        pictures.push({path,kind:a["kind"],...camera,...(a["day_index"]!==undefined?{day:a["day_index"]}:{}),...(a["id"]?{id:a["id"]}:{})});
      } else blocks.push(mime.startsWith("image/")?{type:"image",resource:rid,...(name?{alt:name}:{})}:{type:"attachment",resource:rid});
    }
    if (choice) blocks.push({type:"box",source:"claude.ai_duet_choice",format:"structured",data:{choice,action:raw}});
    else if (kind==="widget" && role!=="user") {
      if (intro) blocks.push(...markdown(intro));
      const code=str(inputs["widget_code"]);
      if (code) blocks.push({type:workContainer({role:"component",source:code}),source:"claude.ai_visualize",format:"html",
        title:str(inputs["title"])||"Claude",entry:"index.html",files:[{path:"index.html",resource:out.file(code,"index.html")},...files]});
      else blocks.push({type:"box",source:"claude.ai_duet_"+(widget||"widget").replace(/\s+/gu,"-"),format:"structured",
        data:{input:inputs,images:pictures, presentation: reading["presentation"] ?? {}, ...(body["sends"] ? {sends:body["sends"]}:{})},
        ...(files.length?{files}:{})});
    } else if (["connector_suggestion","location_request","browser_window","aibo_task_thread","session_card","plugin_suggestion","standing_rule"].includes(kind)) {
      const expired=iso(body["expires_at"]),captured=iso(x["exported_at"]);
      const fragment = fragments.get(id);
      const presentation = kind === "plugin_suggestion" && fragment
        ? {...obj(reading["presentation"]), ...pluginPresentation(fragment, body, ids(reading["vectors"]), out, files, pictures)}
        : reading["presentation"] ?? {};
      blocks.push({type:"box",source:"claude.ai_duet_notice",format:"structured",
        data:{input:body,images:pictures,presentation,
        ...(expired&&captured&&expired<=captured?{expired_at_capture:true}:{})},...(files.length?{files}:{})});
    } else if (role==="system") {
      const label=str(body["title"]||body["action"]||body["name"]||body["tool"]||author||kind) || "Claude";
      const note = compact(body["text"],body["summary"],body["description"]);
      if (kind && !note) blocks.push({ type:"tool",kind:"activity",name:kind,title:label,output:body });
      else blocks.push(status(label,note||raw));
    } else if(raw) blocks.push(...markdown(raw));
    const cited = list(m["sources"]).flatMap(entry=>{
      const url=web(entry["url"]||entry["href"]); return url ? [out.source(url,str(entry["title"]||entry["name"]))] : [];
    });
    if (cited.length) blocks.push({type:"citations",references:cited});
    for (const f of list(m["outputs"])) {
      if (f["kind"]==="link" && web(f["href"])) {
        blocks.push({type:"citations", references:[out.source(web(f["href"]),str(f["filename"]))]}); continue;
      }
      if (f["kind"]==="file") {
        const file=resource(out,f,profile); blocks.push({type:"attachment",resource:file}); emittedFiles.add(id+":"+file);
      }
    }
    for (const project of projects) if(ids(project["owners"]).includes(id)) for(const f of list(project["exports"])) {
      const name=str(f["filename"]), rid=resource(out,f,profile);
      if (emittedFiles.has(id+":"+rid)) continue;
      emittedFiles.add(id+":"+rid);
      if (/\.html?$/iu.test(name) && (f["content"] || f["data_url"])) blocks.push({type:"window",format:"html",source:"claude.ai_duet_project",
        title:str(project["title"])||name,entry:"index.html",files:[{path:"index.html",resource:rid}],data:{version:project["ver"]??""}});
      else blocks.push({type:"attachment",resource:rid});
    }
    for (const data of suggestions.get(id)??[]) if(Array.isArray(data["answers"])&&data["answers"].length)
      blocks.push({type:"box",format:"structured",source:"claude.ai_duet_notice",data:{input:data}});
    const channel=obj(x["channel"]), agent=str(m["author_agent_id"]);
    const sender=role==="assistant"?agent:role==="user"?str(m["author_account_id"]||m["author_account_uuid"]||m["author_id"]):"";
    out.push(id,role,iso(m["time"]||m["created_at"]),blocks,{
      ...(sender?{sourceId:sender}:{}), ...(sender&&author&&author!=="Claude"?{name:author}:{})});
    const saved=out.messages.at(-1)!, marks=duetMarks(m,channel), reply=str(m["in_reply_to_message_id"]);
    if(marks.length)saved["marks"]=marks;
    if(reply&&reply!==id)saved["refs"]=[{kind:"reply_to",id:reply}];
  }
  // The task table owns the host. A mere link to a task is not a creation event.
  const inside=new Map<string,string[]>(), add=(host:string,id:string)=>{
    if(!host||host===id||!byId.has(host)||!byId.has(id))return;
    const group=inside.get(host)??[];group.push(id);inside.set(host,group);
  };
  for(const task of list(x["tasks"])){
    const data=obj(task["data"]), root=str(data["threadRootId"]), host=str(data["originMessageId"]);
    if(tasks.some(t=>t["root_id"]===root&&ids(t["task_ids"]).includes(str(task["id"]))))add(host,root);
  }
  for(const t of tasks)for(const id of ids(t["message_ids"]))add(str(t["root_id"]),id);
  for(const row of rows)for(const id of ids(obj(row["thread"])["reply_ids"]))add(str(row["id"]),id);
  for(const m of rows)add(str(m["thread_root_id"]),str(m["id"]));
  const fromSource=ids(x["timeline_ids"]).filter(id=>byId.has(id));
  const main=fromSource.length?fromSource:timeline.filter(id=>byId.has(id));
  const clock=new Map(out.messages.map(m=>[str(m["id"]),Date.parse(str(m["timestamp"]))]));
  for(const [scope,events] of execution.timed){
    for (const item of events) {
      const person=item.actor?rows.find(m=>m["author_agent_id"]===item.actor&&m["role"]==="assistant"):undefined;
      const who=str(person?.["author"]);
      out.push(item.id,item.role,item.at||undefined,item.content,{...(item.actor?{sourceId:item.actor}:{}),...(item.name?{name:item.name}:who&&who!=="Claude"?{name:who}:{})});
    }
    if(scope)inside.set(scope,mergeTimed(inside.get(scope)??[],id=>clock.get(id)??NaN,events));
  }
  const groups=[...inside].map(([host,members])=>({host,members:[...new Set(members)]}));
  return {main:mergeTimed([...new Set(main)],id=>clock.get(id)??NaN,execution.timed.get("")??[]),groups};
}
export const claudeWorkAdapter:SourceAdapter={
  manifest:{id:"claude-work-surfaces-v1",version:"1.0.5",family:"claude",target: "cloudig/conversation/1.0.5",update_from:["1.0.0","1.0.1", "1.0.2","1.0.3", "1.0.4"].map(version=>({adapter:"claude-work-surfaces-v1",version,action:"reparse_source" as const})),
    routes:(["light","full","tree"] as const).map(profile=>({format:"exporter-html",platform:"claude",payload:"osis.claude.work-surfaces/1",profile}))},
  readingEvidence: payload => obj(payload["source"])["entry_surface"] === "duet"
    && list(payload["messages"]).some(m => str(m["body"]).includes("plugin_suggestion")),
  parse(ctx) {
    const source=obj(ctx.payload["source"]), exporter=obj(ctx.manifest["exporter"]), mode=str(exporter["mode"]??ctx.payload["profile"]);
    const profile=mode==="all-branches" || mode==="all_branches" || mode==="tree"?"tree":mode;
    if (!["light","full","tree"].includes(profile)) throw new TypeError("Unknown Claude web export profile");
    const out=new SurfaceRecord(ctx),models=new Set<string>();
    let placements:JsonObject|undefined;
    if (source["entry_surface"]==="code") codeMessages(ctx,out,profile,models);
    else if(source["entry_surface"]==="duet") placements=duetMessages(ctx,out,profile);
    else throw new TypeError("Unknown Claude web surface");
    const icon=str(obj(obj(ctx.payload["channel"])["appearance"])["icon_svg"]);
    const channelIcon=icon && /^<svg[\s>]/u.test(icon.trim()) ? out.dataUri("data:image/svg+xml;base64,"+Buffer.from(icon).toString("base64"),"image","channel.svg") : undefined;
    return {...(channelIcon?{channel_icon:channelIcon}:{}),...out.finish("claude",profile,str(source["conversation_id"]),str(source["title"]),str(source["url"]),models),...(placements?{placements}:{})};
  }
};
