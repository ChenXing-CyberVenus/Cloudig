import type { JsonObject } from "../../../core/contracts/types.mts";
import { boxText as str, boxObject as obj, boxList as list, boxElement as el, boxLabel as tr,
  boxHeading as heading, boxLink, boxButton, boxTabs, type BoxContext } from "./box-controls.mts";
import { chartBox } from "./data-boxes.mts";
import { parseOpenUI, evaluateOpenUI } from "./openui-expression.mts";

import { cronLabel } from "./schedule-label.mts";

const palette=["#f88711","#c475db","#168877","#437ac6","#b54b5a","#748343"];
const display=(x:unknown)=>x==null?"":typeof x==="object"?JSON.stringify(x):String(x);
function details(ctx:BoxContext,label:string,body:HTMLElement) {
  const pane=el(ctx,"details","vibe-detail");pane.append(el(ctx,"summary","",label),body);return pane;
}

// Historic replies are receipts. Nothing here can submit a callback.
export function vibeSession(ctx:BoxContext,data:JsonObject,subagent:boolean) {
  const root=el(ctx,"section","cloudig-box vibe-panel");
  const session=obj(data["session"]);
  const title=str(session["agentName"]??session["title"]??data["displayTitle"]??data["externalKey"]??data["kind"]);
  const url=str(data["externalUrl"]);
  const label=subagent?tr(ctx,"子代理","Subagent"):tr(ctx,"对话产物","Session artifact");
  root.append(el(ctx,"small","vibe-eyebrow",label));
  if(!subagent && /^https:\/\/[^/?#@\s]+(?:[/?#]|$)/iu.test(url))root.append(boxLink(ctx,title||url,url));
  else root.append(heading(ctx,title||label));
  if(subagent)for(const m of list(data["messages"])){
    const steps=list(m["contentChunks"]);
    const fragment=el(ctx,"div","vibe-stack");
    for(const step of steps){
      if(step["type"]==="text" && obj(step["_context"])["type"]!=="reasoning"){
        const text=str(step["text"]);fragment.append(ctx.richText?.(text)??el(ctx,"p","",text));
      }else fragment.append(details(ctx,str(step["name"]??step["type"]),el(ctx,"pre","",JSON.stringify(step,null,2))));
    }
    if(!steps.length)fragment.append(el(ctx,"p","",display(m["content"])));
    root.append(details(ctx,[str(m["role"]),str(m["createdAt"])].filter(Boolean).join(" · "),fragment));
  }
  root.append(details(ctx,tr(ctx,"原始记录","Original record"),el(ctx,"pre","",JSON.stringify(data,null,2))));
  return root;
}

export function vibeSchedule(ctx:BoxContext,data:JsonObject) {
  const op=str(data["operation"]), status=str(data["outcome"]);
  const names:Record<string,[string,string]>={create:["创建","Create"],list:["查询","List"],delete:["删除","Delete"],
    update:["修改","Update"],pause:["暂停","Pause"],resume:["恢复","Resume"]};
  const action=Object.hasOwn(names,op)?tr(ctx,...names[op]!):op;
  const label=tr(ctx,action+"定时任务","Scheduled tasks · "+action);
  const state=status==="interrupted"?tr(ctx,"已中断","Interrupted"):status==="failed"?tr(ctx,"失败","Failed"):
    status==="success"?tr(ctx,"成功","Completed"):tr(ctx,"操作记录","Recorded");
  const root=el(ctx,"section","cloudig-box vibe-panel vibe-schedule");
  const created=op==="create"&&status==="success";
  root.append(el(ctx,"small","vibe-eyebrow",created?tr(ctx,"已创建定时任务","Task created"):label+" · "+state));
  if(op!=="list"){
    const schedule=obj(data["schedule"]),cron=str(schedule["cron"]),zone=str(schedule["timezone"]);
    const time=cron?cronLabel(cron,ctx.language==="en"):str(schedule["datetime"]??schedule["at"]);
    const card=el(ctx,"div","vibe-inner");
    card.append(el(ctx,"strong","",str(data["name"])||tr(ctx,"定时任务","Scheduled task")));
    if(time||zone)card.append(el(ctx,"span","",[time,zone].filter(Boolean).join(" · ")));
    root.append(card);
    const rule= [cron,str(data["id"])].filter(Boolean).join("\n");
    if(rule){
      const disclosure=details(ctx,tr(ctx,"任务详情","Task details"),el(ctx,"pre","",rule));
      disclosure.classList.add("vibe-task-info");root.append(disclosure);
    }
  }
  return root;
}

function answerLabel(q:JsonObject, answer:unknown):string {
  const readable=(v:unknown)=>{
    const option=list(q["options"]).find(o=>o["value"]===v);
    return str(option?.["label"]) || display(v);
  };
  return Array.isArray(answer)?answer.map(readable).join(" · "):answer!=null?readable(answer):"";
}

// Only split the transient reading view. Keep the original message, cursor,
// timestamp and the callback payload intact for export, search and navigation.
export function submittedTurns(block:JsonObject):JsonObject[] {
  const value=obj(block["value"]), data=obj(value["data"]), input=obj(data["input"]), result=obj(data["result"]);
  if(value["source"]!=="chat.mistral.ai_callback" || obj(block["respondent"])["role"]!=="user" ||
     result["status"]!=="submitted") return [block];
  const qs=list(input["questions"]), values=result["value"];
  if(!qs.length || (Array.isArray(values) && values.length>qs.length && qs.length!==1))return [block];
  return qs.flatMap((q,i)=>{
    const answer=Array.isArray(values) ? (qs.length===1 && values.length>1 ? values : values[i]) : i===0 ? values : null;
    const label=answerLabel(q,answer);
    const question={...block, value:{...value,data:{...data,input:{...input,questions:[q]},result:{status:"submitted"},answeredInFlow:!!label}}};
    delete (question as JsonObject)["respondent"];
    return label ? [question,{category:"content",value:{type:"text",text:label,party:block["respondent"]!}}] : [question];
  });
}

export function vibeReceipt(ctx:BoxContext,data:JsonObject){
  const root=el(ctx,"section","cloudig-box vibe-panel"),input=obj(data["input"]),reply=obj(data["result"]);
  const questions=list(input["questions"]), answered=reply["status"]==="submitted", values=reply["value"];
  if(questions.length)root.classList.add("vibe-answers");
  else root.append(el(ctx,"small","vibe-eyebrow",tr(ctx,"授权记录","Authorization history")));
  if(!questions.length)root.append(heading(ctx,str(input["name"]??input["connectorName"]??data["name"])),
    details(ctx,tr(ctx,"操作详情","Details"),el(ctx,"pre","",JSON.stringify({input,reply},null,2))));
  for(const [i,q] of questions.entries()){
    const section=el(ctx,"div","vibe-choice");
    section.dataset["kind"]="question";
    const prompt=str(q["question"]);
    const options=q["options"], descriptions=q["optionDescriptions"];
    if(Array.isArray(options)&&options.length){
      const choices=el(ctx,"ol");
      options.forEach((o,j)=>choices.append(el(ctx,"li","",[display(obj(o)["label"]??o),(Array.isArray(descriptions)?str(descriptions[j]):"")||str(obj(o)["description"])].filter(Boolean).join(" · "))));
      const fold=details(ctx,prompt||tr(ctx,"选项","Options"),choices);
      fold.classList.add("cloudig-question");
      for(const item of Array.from(choices.children))item.classList.add("cloudig-choice-line");
      section.append(fold);
    }else section.append(el(ctx,"span","vibe-question",prompt));
    const answer=Array.isArray(values)?values[i]:i===0?values:null;
    if(data["answeredInFlow"]!==true) {
      const response=answerLabel(q,answer);
      const state=answered?tr(ctx,"已回答","Answered"):str(reply["status"])||tr(ctx,"未回答","Unanswered");
      section.append(el(ctx,"small","vibe-status",[state,response].filter(Boolean).join(" · ")));
    }
    root.append(section);
  }
  return root;
}

function pie(ctx:BoxContext, rows:JsonObject[], title:string) {
  const body=el(ctx,"div","vibe-stack"), row=el(ctx,"div","vibe-row"),legend=el(ctx,"div","vibe-stack");
  const total=rows.reduce((sum,item)=>sum+Math.max(0,Number(item["value"])||0),0);
  const ring=el(ctx,"div","vibe-ring");let at=0;
  const stops=rows.map((item,i)=>{
    const color=palette[i%palette.length]!, label=el(ctx,"span"),dot=el(ctx,"i","vibe-chip");
    dot.style.backgroundColor=color;label.append(dot,display(item["name"]??item["label"])+"  "+display(item["value"]));legend.append(label);
    const start=at;at+=total?Math.max(0,Number(item["value"])||0)*100/total:0;
    return color+" "+start+"% "+at+"%";
  });
  if(total>0&&Number.isFinite(total)&&rows.every(r=>Number(r["value"])>=0)){
    ring.style.backgroundImage="conic-gradient("+stops.join(",")+")";row.append(ring);
  }
  row.append(legend);body.append(heading(ctx,title),row);return body;
}

export function vibeBox(ctx:BoxContext,data:JsonObject){
  const root=el(ctx,"section","cloudig-box vibe-panel");
  const content=el(ctx,"div","vibe-stack"),source=str(data["source"]),values=data["values"];
  const vars=new Map<string,unknown>();
  if(Array.isArray(values))for(const pair of values)if(Array.isArray(pair)&&typeof pair[0]==="string"&&pair[0].startsWith("$"))vars.set(pair[0],pair[1]);
  const media=new Map(list(data["images"]).map(row=>[str(row["url"]),str(row["path"])]));
  const original=details(ctx,tr(ctx,"界面源码","Interface source"),el(ctx,"pre","",source));
  root.append(content,original);
  try{
    const program=parseOpenUI(source);
    const inputs=new Map<number,HTMLInputElement>();
    const pictures=new Map<string,HTMLElement>();
    const redraw=()=>{
      let id=0, stockIndex=0;
      const emit=(name:string,args:any[],ast:any[]):HTMLElement=>{
        const [x,y,z,t,u,v]=args,key=ast.find(n=>n?.ref?.startsWith("$"))?.ref;
        const panel=el(ctx,"div","vibe-stack");
        const label=(a:unknown)=>el(ctx,"span","",display(a));
        const note=(a:unknown)=>el(ctx,"small","",display(a));
        const line=(style:string,rows:JsonObject[],axis:string,cols:string[],title:string,unit:string)=>
          chartBox(ctx,{title:title||"",style:style==="column"?"bar":style,fit_values:true,x_axis:{data:rows.map(r=>display(r[axis]))},y_axis:{title:unit||""},
            series:cols.map((k,i)=>({name:k,color:palette[i%palette.length]!,values:rows.map(r=>r[k]??null)}))});
        switch(name){
          case "Column":case "Row":case "Carousel":case "Card":{
            panel.className=name==="Card"?"vibe-stack vibe-inner":name==="Column"?"vibe-stack":name==="Row"?"vibe-row":"vibe-gallery";
            if(name==="Card"){if(y)panel.append(heading(ctx,display(y)));if(z)panel.append(note(z));}
            if(name==="Carousel")panel.dataset["scrollRegion"]="";
            for(const child of x)if(child!=null)panel.append(child);
            return panel;
          }
          case "Typography":case "Markdown":{
            const raw=display(x);
            if(/\]\(gen-image:\/\//iu.test(raw)){
              let from=0;
              for(const match of raw.matchAll(/\[([^\]\n]*)\]\((gen-image:\/\/[^)\s]+)\)/giu)){
                const chunk=raw.slice(from,match.index);
                if(chunk.trim())panel.append(ctx.richText?.(chunk)??label(chunk));
                const path=media.get(match[2]!);
                if(path){
                  const figure=el(ctx,"div","vibe-ref");
                  const key=path+"@"+id++;
                  if(!pictures.has(key))pictures.set(key,ctx.image(path,match[1]!));
                  figure.append(pictures.get(key)!,note(match[1]));panel.append(figure);
                }else panel.append(note(match[1]));
                from=match.index+match[0].length;
              }
              const end=raw.slice(from);
              if(end.trim())panel.append(ctx.richText?.(end)??label(end));
              return panel;
            }
            const rich=ctx.richText?.(raw)??label(raw);
            if(y==="muted")rich.classList.add("cloudig-box-muted");return rich;
          }
          case "Tooltip":return details(ctx,display(x)+" ⓘ",label(y));
          case "Avatar":return el(ctx,"span","vibe-avatar",display(x));
          case "Alert":case "Badge":{
            panel.className=name==="Alert"?"vibe-notice":"vibe-badge";
            panel.dataset["tone"]=display(name==="Alert"?z:y);
            if(name==="Alert"&&y)panel.append(el(ctx,"strong","",display(y)));
            panel.append(label(x));return panel;
          }
          case "ButtonLink":return boxLink(ctx,display(y),display(x));
          case "StatisticCard":
            panel.classList.add("vibe-stat");panel.append(el(ctx,"strong","",display(x)),note(z),el(ctx,"b","vibe-number",display(y)));return panel;
          case "Swatch":{
            const chip=el(ctx,"i","vibe-chip");chip.style.backgroundColor=display(x);const name=label(y);name.prepend(chip);return name;
          }
          case "Image":{
            const path=media.get(x);
            if(!path)return boxLink(ctx,display(y)||tr(ctx,"图片","Image"),display(x));
            const slot=path+"@"+id++;
            if(!pictures.has(slot))pictures.set(slot,ctx.image(path,display(y)));
            const frame=el(ctx,"figure","vibe-picture");frame.append(pictures.get(slot)!);if(y)frame.append(note(y));return frame;
          }
          case "NumberInput":case "Slider":{
            const slide=name==="Slider",slot=id++,field=el(ctx,"label","vibe-field");
            let control=inputs.get(slot);
            if(!control||control.dataset["variable"]!==key){
              control=el(ctx,"input");control.type=slide?"range":"number";control.disabled=!key;
              control.dataset["variable"]=key;inputs.set(slot,control);
              control.addEventListener("input",()=>{if(control && Number.isFinite(control.valueAsNumber)){vars.set(key,control.valueAsNumber);redraw();}});
            }
            control.min=display(slide?y:z);control.max=display(slide?z:t);control.step=display(u??1);
            if(ctx.document.activeElement!==control)control.value=display(slide?t:y);
            field.append(el(ctx,"b","",display(x)),el(ctx,"output","",display(slide?t:"")+" "+display(v)));
            // Keep the live control attached throughout a pointer drag.
            const anchor=el(ctx,"span","vibe-control");anchor.dataset["input"]=String(slot);
            field.append(anchor);return field;
          }
          case "Select":{
            const choices=Array.isArray(y)?y:[];
            panel.append(label(x),boxTabs(ctx,choices.map(o=>display(o?.label??o)),choices.findIndex(o=>(o?.value??o)===z),i=>{
              if(key){vars.set(key,choices[i]?.value??choices[i]);redraw();}
            }));return panel;
          }
          case "Checklist":{
            if(y)panel.append(heading(ctx,display(y)));
            for(const [i,item] of x.entries()){
              const row=el(ctx,"label","vibe-check"),toggle=el(ctx,"input");
              toggle.type="checkbox";toggle.checked=Array.isArray(z)?z.includes(i)||z.includes(item.text):!!item.checked;
              toggle.addEventListener("change",()=>{
                if(!key)return;const next=new Set(Array.isArray(z)?z:[]);next.delete(item.text);
                if(toggle.checked)next.add(i);else next.delete(i);vars.set(key,[...next]);redraw();
              });
              row.append(toggle,display(item.text??item));panel.append(row);
            }return panel;
          }
          case "PieChart":return pie(ctx,list(x),display(y));
          case "Chart":return line(x,list(y),z,t,u,v);
          case "Weather":{
            const fahrenheit=/^(?:°?f|fahrenheit)$/i.test(u),target=vars.get("_f")??fahrenheit;
            const deg=(a:number)=>Number.isFinite(a)?Math.round(target===fahrenheit?a:target?a*1.8+32:(a-32)/1.8)+"°":"—";
            const top=el(ctx,"div","cloudig-box-toolbar");
            top.append(heading(ctx,display(x)),boxTabs(ctx,["°C","°F"],target?1:0,j=>{vars.set("_f",!!j);redraw();}));
            panel.append(top,note(t),el(ctx,"b","vibe-number",deg(y.temperature)+"  "+display(y.conditionLabel)));
            if(y.feelsLike!=null)panel.append(note(display(v?.feelsLike||tr(ctx,"体感","Feels like"))+" "+deg(y.feelsLike)+"  ·  "+deg(y.low)+" – "+deg(y.high)));
            const metrics=el(ctx,"div","vibe-row");
            for(const metric of list(y.metrics))metrics.append(note([str(metric["label"]),str(metric["value"])].join(" ")));
            if(metrics.childElementCount)panel.append(metrics);
            const limits=z.flatMap((item:any)=>[item.low,item.high]).filter(Number.isFinite);
            const min=Math.min(...limits),span=Math.max(...limits)-min;
            for(const item of z){
              const day=el(ctx,"div","vibe-weather");
              if(span>0&&Number.isFinite(item.low)&&Number.isFinite(item.high)&&item.low<=item.high){
                const range=el(ctx,"span","vibe-temperature");
                range.style.setProperty("--lo",((item.low-min)/span*100)+"%");
                range.style.setProperty("--hi",((item.high-min)/span*100)+"%");
                range.setAttribute("aria-hidden","true");day.append(range);
              }
              day.append(label(item.label??item.day??item.date),note(display(item.conditionLabel??item.condition)+(item.precipitationChance!=null?" · "+item.precipitationChance+"%":"")),label(deg(item.low)+" – "+deg(item.high)));panel.append(day);
            }return panel;
          }
          case "Stock":{
            const stockKey="stock-"+stockIndex+++"-";
            const choices=list(y),stocks=list(x),range=choices.find(r=>r["label"]===(vars.get(stockKey+"range")??z))??choices[0];
            if(!range||!stocks.length)return note(t);
            const pct=vars.get(stockKey+"pct")===true, zero=vars.get(stockKey+"zero")===true;
            const summary=el(ctx,"div","vibe-row"),controls=el(ctx,"div","vibe-row vibe-stock-options");
            const series=stocks.map((s,i)=>{
              const ticker=str(s["ticker"]),items=obj(range["values"])[ticker];
              const raw=Array.isArray(items)?items.map(v=>typeof v==="number"&&Number.isFinite(v)?v:null):[];
              const valid=raw.filter(n=>n!==null),first=valid[0],last=valid.at(-1);
              const card=el(ctx,"div","vibe-stack"),currency=str(s["currency"]);
              card.append(label([str(s["name"]),ticker].filter(Boolean).join(" · ")));
              if(first!==undefined&&last!==undefined){
                const delta=last-first;
                card.append(el(ctx,"strong","vibe-number",last.toFixed(2)+" "+currency),
                  note((delta>=0?"+":"")+delta.toFixed(2)+(first?" ("+(delta*100/first).toFixed(2)+"%)":"")));
              }
              summary.append(card);
              return {name:ticker,color:palette[i%palette.length]!,values:pct?raw.map(v=>first&&v!==null?Number(((v-first)*100/first).toFixed(3)):null):raw};
            });
            const dates=[range["startDate"],range["endDate"]].map(d=>str(d).slice(0,10));
            const length=series.reduce((n,s)=>Math.max(n,s.values.length),0);
            const currency=stocks.every(s=>s["currency"]===stocks[0]?.["currency"])?str(stocks[0]?.["currency"]):"";
            controls.append(boxTabs(ctx,choices.map(r=>str(r["label"])),choices.indexOf(range),i=>{vars.set(stockKey+"range",choices[i]!["label"]);redraw();}),
              boxTabs(ctx,[tr(ctx,"最低值","Min"),tr(ctx,"零点","Zero")],+zero,i=>{vars.set(stockKey+"zero",!!i);redraw();}),
              boxTabs(ctx,[currency||tr(ctx,"价格","Price"),"%"],+pct,i=>{vars.set(stockKey+"pct",!!i);redraw();}));
            panel.append(summary,note(t),controls,chartBox(ctx,{title:dates.filter(Boolean).join(" – "),style:series.length===1?"area":"line",fit_values:!zero,
              x_axis:{data:Array.from({length},(_,i)=>String(i+1)),title:tr(ctx,"采样点","Sample"),...(dates.every(Boolean)&&length>1?{endpoints:dates}:{})},
              y_axis:{title:pct?"%":currency},series}));
            return panel;
          }
          default: throw Error("Unsupported component: "+name);
        }
      };
      const next=evaluateOpenUI(program,vars,emit);
      if(!next?.nodeType)throw Error("Missing view");
      // Patch matching ancestors so the slider being dragged never loses its pointer.
      function reconcile(parent:HTMLElement,child:HTMLElement){
        const children=Array.from(child.children) as HTMLElement[];
        if(child.dataset["input"]!==undefined){
          const control=inputs.get(Number(child.dataset["input"]))!;
          if(parent.firstChild!==control)parent.replaceChildren(control);
          return;
        }
        if(!child.querySelector("[data-input]")){parent.replaceChildren(...child.childNodes);return;}
        for(const [i,n] of children.entries()){
          const old=parent.children[i] as HTMLElement|undefined;
          if(!old)parent.append(n);
          else if(old.tagName!==n.tagName||old.className!==n.className||!n.querySelector("[data-input]")&&n.dataset["input"]===undefined)old.replaceWith(n);
          else reconcile(old,n);
        }
        while(parent.children.length>children.length)parent.lastElementChild?.remove();
        for(const slot of parent.querySelectorAll<HTMLElement>("[data-input]")){
          const input=inputs.get(Number(slot.dataset["input"]));if(input&&slot.firstChild!==input)slot.replaceChildren(input);
        }
      }
      const wrap=el(ctx,"div");wrap.append(next);reconcile(content,wrap);
    };
    redraw();
  }catch{content.append(el(ctx,"small","",tr(ctx,"保留了界面源码，当前无法完整呈现。","Interface source saved. Preview unavailable.")));original.open=true;}
  return root;
}
