import type { JsonObject, JsonValue } from "../../../core/contracts/types.mts";
import { boxElement as el, boxList as list, boxObject as obj, boxText as str, boxStrings, boxLabel as tr,
  boxParagraph as p, boxLink as link, boxHeading as heading, type BoxContext } from "./box-controls.mts";

import { mapBox } from "./map-box.mts";

const line = (...items: unknown[]) => items.filter(x => typeof x === "string" && x.trim()).join(" · ");
function date(ctx: BoxContext, time: JsonValue | undefined) {
  if (time === undefined || time === null) return "";
  const value = new Date(typeof time === "number" || /^\d+$/u.test(str(time)) ? Number(time) * 1000 : str(time));
  return Number.isFinite(value.valueOf()) ? value.toLocaleString(ctx.language === "zh" ? "zh-CN" : "en-US") : "";
}

/** Recorded selections are evidence. Only self-contained works run, in the isolated work frame. */
export function museCard(ctx: BoxContext, block: JsonObject): HTMLElement {
  const kind = str(block["source"]).slice("muse.ai_".length), d = obj(block["data"]), state = obj(d["state"]);
  const paths = boxStrings(d["media"]), title = str(block["title"] ?? d["title"]);
  const root = el(ctx, "section", "cloudig-muse-card");
  root.dataset["kind"] = kind;
  if (kind === "choice") {
    root.append(el(ctx,"span","cloudig-box-muted",tr(ctx,"来自选项","From a selected option")));
    return root;
  }
  const rich = (s: string) => ctx.richText?.(s) ?? p(ctx,s);
  if (kind === "reply") {
    const quote = el(ctx,"blockquote","cloudig-muse-quote",str(d["text"]));
    if (str(d["target"])) quote.dataset["sourceMessage"] = str(d["target"]);
    root.append(quote); return root;
  }
  if (kind === "voice" || kind === "deleted") {
    root.append(el(ctx,"span","cloudig-box-muted",kind === "voice" ? tr(ctx,"语音通话","Voice call") : tr(ctx,"消息已删除","Message deleted")));
    return root;
  }
  if (kind === "project") {
    const files=list(block["files"]);
    const group=el(ctx,"details","cloudig-project-files");
    group.append(el(ctx,"summary","",tr(ctx,"作品目录 · 保存时","Project at capture")+" ("+files.length+")"));
    group.addEventListener("toggle",()=>{
      if(!group.open||group.childElementCount>1)return;
      for(const file of files){
        const path=str(file["path"]),resource=str(file["resource"]);
        const row=el(ctx,"div","cloudig-project-file");
        if(!ctx.file)row.append(el(ctx,"small","cloudig-box-muted",path));
        if(resource&&ctx.file)row.append(ctx.file(resource,path));
        group.append(row);
      }
    });
    root.append(group);return root;
  }
  if (kind === "file_cover") {
    for (const file of list(block["files"])) {
      const path = str(file["path"]), part = el(ctx,"div",path.includes(".icon/") ? "cloudig-muse-icon" : "cloudig-muse-cover");
      part.append(ctx.image(path, str(d["name"]))); root.append(part);
    }
    return root;
  }
  root.classList.add("cloudig-box");
  if (title) root.append(heading(ctx,title));
  if (str(d["subtitle"])) root.append(p(ctx,str(d["subtitle"]),true));
  if (kind === "option" || kind === "image_options") {
    const options = Array.isArray(d["options"]) ? [...d["options"]] : list(d["images"]);
    const selected = str(state["selectedText"] ?? state["selected_text"]), many = state["selectedIndices"] ?? state["selected_indices"];
    const choices = el(ctx,"div","cloudig-muse-choices");
    let matched = false;
    for (let i=0; i<Math.max(options.length,paths.length); i++) {
      const item = obj(options[i]);
      const text = str(options[i]) || str(item["label"] ?? item["title"] ?? item["text"]);
      const active = !!selected && text === selected || (state["selectedIndex"] ?? state["selected_index"] ?? d["selectedIndex"]) === i || Array.isArray(many) && many.includes(i);
      const option = el(ctx,"div","cloudig-muse-option");
      if (paths[i]) option.append(ctx.image(paths[i]!,text));
      if (active) { matched = true; option.dataset["selected"]="true"; }
      option.append(el(ctx,"span","", (active ? "✓ " : "") + (text || String(i+1))));
      choices.append(option);
    }
    if (selected && !matched) choices.append(p(ctx,"✓ " + selected));
    root.append(choices);
  } else if (kind === "avatar_share") {
    const file = list(block["files"])[0];
    if (file) {
      const id = str(file["resource"]);
      const view = ctx.idleVideo?.(id,title) ?? ctx.file?.(id,title);
      if (view) root.prepend(view);
    }
  } else if (kind === "local_map") {
    const camera = obj(d["camera"]), points = list(obj(d["typed_data"])["elements"]);
    const locations = points.map(point => {
      const coord = obj(point["coordinate"]);
      return { name:str(point["title"]), notes:str(point["subtitle"]),
        ...(typeof coord["latitude"]==="number" && typeof coord["longitude"]==="number"
          ? { latitude:coord["latitude"], longitude:coord["longitude"] } : {}) };
    });
    if (paths[0] || locations.length) {
      const image = paths[0] ? {path:paths[0],width:camera["width"]??0,height:camera["height"]??0,
        provider:str(d["attribution"]), pins:list(camera["pins"])} : undefined;
      const panel = mapBox(ctx,{title,locations},{},[],image);
      panel.classList.add("cloudig-muse-card");panel.dataset["kind"]=kind;
      if (str(d["subtitle"])) panel.querySelector("header")?.after(p(ctx,str(d["subtitle"]),true));
      return panel;
    }
  } else if (kind === "navigation") {
    const task = obj(d["task"]), schedule = obj(task["schedule"]), when = schedule["next_run_at_utc"] ?? obj(schedule["cadence"])["run_at_utc"];
    if (str(d["summary"])) root.append(rich(str(d["summary"])));
    if (when) root.append(p(ctx,line(schedule["enabled"] === false ? tr(ctx,"已停用","Disabled") : tr(ctx,"下次执行","Next run"), date(ctx,when))));
    for (const plan of list(task["definitions"])) {
      const time = line(str(plan["at"]).replace("T"," "), str(plan["timezone"]));
      const label = plan["archived"] ? tr(ctx,"已归档的计划","Archived plan") : tr(ctx,"任务计划","Task plan");
      const details = el(ctx,"details","cloudig-muse-plan");
      details.append(el(ctx,"summary","",line(label,time)));
      if (str(plan["source"])) details.append(el(ctx,"pre","",str(plan["source"])));
      root.append(details);
    }
    if (!list(task["runs"]).length && task["run_history"] === "empty")
      root.append(p(ctx,tr(ctx,"原站未返回执行记录","No runs returned by Muse"),true));
    if (!list(task["runs"]).length && task["run_history"] === "unavailable")
      root.append(p(ctx,tr(ctx,"未能读取执行记录","Run history could not be retrieved"),true));
    for (const run of list(task["runs"])) {
      root.append(p(ctx,line(date(ctx,run["scheduled_for_utc"]),str(run["status"])),true));
      if (run["result_summary"] || run["error_text"]) root.append(rich(str(run["result_summary"] || run["error_text"])));
    }
  } else if (kind === "browser_task") {
    const task = obj(d["browserTask"] ?? d), tab = obj(task["latest_tab"]);
    const lineText = line(str(task["display_status"] ?? task["status"]),str(task["activity_title"]),str(task["current_site"]));
    if (lineText) root.append(p(ctx,lineText,true));
    if (str(tab["url"])) root.append(link(ctx,str(tab["title"] ?? tab["url"]),str(tab["url"])));
    for (const path of paths) if (path) root.append(ctx.image(path,title));
  } else {
    const items = list(d["items"] ?? d["products"] ?? d["hotels"]);
    const trip=obj(d["trip"]);
    if(d["hotels"]&&trip["check_in"])root.append(p(ctx,line(str(d["location"]),[str(trip["check_in"]),str(trip["check_out"])].filter(Boolean).join(" – ")),true));
    for (const [i,item] of items.entries()) {
      const data = obj(item["data"]), label = str(item["title"] || item["product_name"] || item["name"] || data["title"]);
      const entry = el(ctx, "article", "cloudig-muse-row"), info = el(ctx,"div","cloudig-muse-info");
      const url = str(item["url"] ?? data["url"]);
      if (paths[i]) entry.append(ctx.image(paths[i]!,label));
      info.append(url ? link(ctx,label || url,url) : el(ctx,"strong","",label));
      const price = obj(item["total_price"]);
      const meta=[item["subtitle"],item["tertiary_title"],item["brand"],item["room_name"],item["seller"],obj(item["location"])["name"]].map(str).filter(Boolean);
      if(meta.length)info.append(p(ctx,line(...new Set(meta)),true));
      const amount=str(item["sale_price"]||item["price"])||[str(price["amount"]),str(price["currency"])].filter(Boolean).join(" ");
      if(amount){
        const prices=el(ctx,"div","cloudig-offer-price");
        prices.append(el(ctx,"strong","",(d["hotels"]?tr(ctx,"总价 ","Total "):"")+amount));
        if(item["sale_price"]&&item["price"]&&item["sale_price"]!==item["price"])prices.append(el(ctx,"s","",str(item["price"])));
        info.append(prices);
      }
      entry.append(info);root.append(entry);
    }
    if (!items.length) for (const path of paths) if (path) root.append(ctx.image(path,title));
    if (str(d["url"])) root.append(link(ctx,title || str(d["fallback_text"] || d["url"]),str(d["url"])));
    if (str(d["summary"])) root.append(rich(str(d["summary"])));
    if (str(d["attribution"])) root.append(p(ctx,str(d["attribution"]),true));
  }
  if (!root.childElementCount) root.append(rich(str(d["fallback"] || d["fallback_text"]) || tr(ctx,"已保存的卡片","Saved card")));
  return root;
}
