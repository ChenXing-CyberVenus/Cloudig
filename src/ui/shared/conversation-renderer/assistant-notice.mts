import type {JsonObject} from "../../../core/contracts/types.mts";
import {boxElement as el, boxText as str, boxLink, boxLabel as tr, boxList as list, boxObject as obj, boxStrings as strings, type BoxContext} from "./box-controls.mts";

/** Archived decisions never invoke the external action. */
export function assistantNotice(ctx:BoxContext,block:JsonObject):HTMLElement{
  const data=obj(block["data"]),input=obj(data["input"]??data),source=str(block["source"]);
  const kind=str(input["kind"])||source.split("_").at(-1)||"";
  const card=el(ctx,"section","cloudig-journal-card");
  card.dataset["kind"]=kind;
  const label=(zh:string,en:string)=>tr(ctx,zh,en);
  const add=(line:string,kind:"h4"|"p"|"small"="p")=>{if(line)card.append(el(ctx,kind,"",line));};
  const time=(v:unknown)=>typeof v==="string"&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString(ctx.language==="en"?"en-US":"zh-CN",{dateStyle:"medium",timeStyle:"short"}):"";
  if(kind==="connector_suggestion" || kind==="plugin_suggestion"){
    const images=list(data["images"]);
    const presentation=obj(data["presentation"]);
    const items = kind==="plugin_suggestion" ? list(input["plugins"]) : list(presentation["connectors"]);
    add(str(input["title"]),"h4");
    for(const item of items){
      const row=el(ctx,"div","cloudig-journal-row"),info=el(ctx,"div");
      const name=str(item["display_name"]||item["name"]);
      const detail=kind==="plugin_suggestion" ? list(presentation["plugins"]).find(p=>p["name"]===name.trim().replace(/\s+/gu," ")) : undefined;
      const icon=item["icon_resource"] ? images.find(f=>f["id"]===item["icon_resource"])
        : detail?.["icon_path"] ? images.find(f=>f["path"]===detail["icon_path"]) : undefined;
      row.append(icon?ctx.image(str(icon["path"]),name):el(ctx,"span","cloudig-journal-initial",Array.from(name)[0]||"+"));
      info.append(el(ctx,"strong","",name));
      const quantity=str(detail?.["quantity_label"]);
      if (quantity) info.append(el(ctx,"small","cloudig-plugin-quantity",quantity));
      const brief=str(item["one_liner"]),description=str(item["description"]);
      if (brief) info.append(el(ctx,"small","",brief));
      if (description && kind === "plugin_suggestion" && description !== brief)
        info.append(ctx.richText?.(description) ?? el(ctx,"p","",description));
      else if (description && brief !== description) {
        const fold=el(ctx,"details");
        fold.append(el(ctx,"summary","",label("说明","Details")),ctx.richText?.(description) ?? el(ctx,"p","",description));
        info.append(fold);
      }
      row.append(info);card.append(row);
    }
    if(!items.length || kind==="plugin_suggestion")add(str(input["text"]),"small");
    if(kind==="plugin_suggestion" && presentation["footer"]!==input["text"])add(str(presentation["footer"]),"small");
  } else if (kind==="standing_rule") {
    const state=str(input["state"]);
    add(label("长期规则","Standing rule")+" · "+(state==="pending"?label("待确认","Pending"):state==="active"?label("生效中","Active"):state||label("状态未知","Unknown")),"small");
    const words=str(input["words"]),action=str(input["action"]);
    add(words||action,"p");
    if (!words && input["label"]) add(str(input["label"]),"small");
    if (input["text"] && input["text"]!==words && input["text"]!==action) add(str(input["text"]),"small");
  } else if (kind==="session_card") {
    const fill=obj(input["fill"]);
    const heading=input["card"]==="new_project"?label("新项目","New project"):label("新对话","New session");
    add(str(input["name"]||input["title"])||heading,"h4");
    add(str(fill["message"]||input["purpose"]||input["text"]));
    add([str(fill["place"]),str(input["state"])].filter(Boolean).join(" · "),"small");
  } else if(kind==="activity"){
    add([str(data["emoji"]),str(data["title"])].filter(Boolean).join(" "),"h4");
    add(str(data["description"]));
    add([data["status"]==="complete"?label("已完成","Completed"):str(data["status"]),str(data["scheduled_cadence_label"]),time(data["last_activity_at"])].filter(Boolean).join(" · "),"small");
  } else if(kind==="deleted"){
    add(label("消息已删除","Message deleted"),"small");
  } else if(kind==="location_request"||kind==="browser_window"){
    add(kind==="location_request"?label("位置请求","Location request"):label("浏览器请求","Browser request"),"h4");
    add(str(input["text"]));
    add([data["expired_at_capture"]?label("采集时已过期","Expired at capture"):str(input["phase"]),time(input["expires_at"])].filter(Boolean).join(" · "),"small");
  } else if(kind==="thread"||kind==="aibo_task_thread"){
    add("↳ "+(str(input["title"]||input["text"])||label("任务线程","Task thread")),"h4");
  } else if(kind==="suggested_replies"||kind==="choices"){
    const options=strings(input["answers"]??input["options"]);
    const title=str(input["title"])||label("建议回复","Suggested replies");
    const status=str(input["status"]);
    if(!options.length){ add(title,"h4");add(status,"small");return card; }
    const fold=el(ctx,"details","cloudig-question"), summary=el(ctx,"summary");
    summary.append(el(ctx,"span","cloudig-question-title",title));
    if(status){
      const answered=/^(已回应|responded|answered|submitted)$/iu.test(status);
      summary.append(el(ctx,"span","cloudig-question-state",
        answered?"✓ "+label("已回应","Responded"):status));
    }
    const choices=el(ctx,"ol");
    for(const option of options)choices.append(el(ctx,"li","cloudig-choice-line",option));
    fold.append(summary,choices);
    fold.open=!status;
    card.append(fold);
  } else if(kind==="calendar"){
    add(label("日历","Calendar"),"small");add(str(input["title"]),"h4");add(str(input["when"]));add(str(input["body"]));
    const url=str(input["url"]);
    if(url.startsWith("https://calendar.google.com/"))card.append(boxLink(ctx,label("在日历中查看","View in Calendar"),url));
  } else if(kind==="delivery"){
    const file=str(input["file"]);
    const media=str(input["media"]);
    const tag=file|| (media==="generated_video_content"?label("视频","Video"):label("网页作品","Web project"));
    add(tag+" · "+label("仅有交付记录","Delivery reference only"),"small");
  } else if(kind==="mail"||kind==="consent"){
    const fields=obj(input["fields"]);
    add([kind==="mail"?label("邮件","Email"):label("授权请求","Permission request"),str(input["status"])].filter(Boolean).join(" · "),"small");
    add(str(fields["subject"]||input["title"]),"h4");
    for(const field of ["to","cc","bcc"])if(strings(fields[field]).length)add(field.toUpperCase()+" · "+strings(fields[field]).join(", "),"small");
    add(str(fields["body"])||str(input["body"]));
    for(const text of strings(input["values"]))add(text);
    if(!fields["body"]&&!input["body"]&&!input["values"])add(str(input["text"]));
  } else{
    add(str(input["name"]||input["title"]||input["card"]),"h4");
    add(str(input["text"]||input["purpose"]||input["summary"]));
    add(str(input["state"]||input["status"]),"small");
  }
  if(!card.childElementCount)add(str(block["title"])||kind);
  return card;
}
