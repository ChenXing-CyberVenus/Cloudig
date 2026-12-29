import type { JsonObject } from "../../../core/contracts/types.mts";
import { followReaderTheme } from "./reader-theme.mts";
import { boxButton as button, boxCopy, boxElement as el, boxLabel as tr, boxList as list,
  boxObject as obj, boxText as str, type BoxContext } from "./box-controls.mts";

type Context = BoxContext & {
  owner: HTMLElement;
  read: (signal:AbortSignal) => Promise<string>;
  save?: () => void;
};

// Front matter is for reading only. Keep the original UTF-8 (including BOM,
// line endings and unfamiliar YAML) for the Source and Copy actions.
function sections(source:string) {
  const envelope = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$\n?/mu.exec(source);
  if (!envelope || envelope.index !== 0) return { body:source, fields:[] };
  const fields: [string,string][] = [];
  for (const line of envelope[1]!.split(/\r?\n/u)) {
    const field = /^([\w.-]+):[ \t]*(.*)$/u.exec(line);
    if (field) fields.push([field[1]!, field[2]!]);
    else if (/^\s/u.test(line) && fields.length) fields.at(-1)![1] += "\n"+line.trim();
  }
  for(const field of fields) {
    const v=field[1];
    if (v.startsWith('"')&&v.endsWith('"')) {
      try { const decoded:unknown=JSON.parse(v);if(typeof decoded==="string")field[1]=decoded; } catch { /* retain the literal value */ }
    } else if (/^'.*'$/u.test(v)) field[1]=v.slice(1,-1).replaceAll("''","'");
    else if (/^[|>][-+]?\n/u.test(v)) field[1]=v.slice(v.indexOf("\n")+1).replaceAll("\n",v[0]===">"?" ":"\n");
  }
  return { body:source.slice(envelope[0].length), fields };
}

function icon(ctx:Context) {
  const node=el(ctx,"span","cloudig-skill-icon");
  node.setAttribute("aria-hidden","true");
  const svg=ctx.document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 24 24");
  const path=ctx.document.createElementNS(svg.namespaceURI,"path");
  path.setAttribute("d","M6 3h9l4 4v13H6z M14 3v5h5 M9 12h7 M9 16h4");
  path.setAttribute("fill","none");path.setAttribute("stroke","currentColor");
  path.setAttribute("stroke-linejoin","round");path.setAttribute("stroke-width","1.6");
  svg.append(path);node.append(svg);return node;
}

function documentBody(ctx:Context,source:string,edits:JsonObject[],enlarge?:()=>void,summary?:JsonObject) {
  const root=el(ctx,"section","cloudig-skill-doc"), toolbar=el(ctx,"div","cloudig-skill-toolbar");
  const area=el(ctx,"div","cloudig-skill-reading");area.dataset["scrollRegion"]="";area.tabIndex=0;
  const tabs:HTMLButtonElement[]=[];
  const pane=(label:string,paint:()=>void)=>{
    const tab=button(ctx,label,()=>{
      for(const item of tabs)item.setAttribute("aria-pressed",String(item===tab));
      area.replaceChildren();paint();area.scrollTop=0;
    },"cloudig-skill-tab");
    tabs.push(tab);toolbar.append(tab);
  };
  const code=(value:string)=>{
    const pre=el(ctx,"pre","cloudig-skill-raw");pre.append(el(ctx,"code","",value));pre.dataset["scrollRegion"]="";return pre;
  };
  pane(tr(ctx,"内容","Content"),()=>{
    const {body,fields:all}=sections(source);
    const fields=all.filter(([key,value])=>!summary || !["name","description"].includes(key) || summary[key]!==value);
    if(fields.length){
      const dl=el(ctx,"dl","cloudig-skill-meta");
      for(const [key,v] of fields) {
        const label=key==="name"?tr(ctx,"名称","Name"):key==="description"?tr(ctx,"说明","Description"):key;
        dl.append(el(ctx,"dt","",label),el(ctx,"dd","",v));
      }
      area.append(dl);
    }
    const prose=ctx.richText?.(body)??code(body);
    // An archived skill is a document. Do not load external images or follow
    // instructions. Ordinary links go through the Reader's existing policy.
    for(const a of prose.querySelectorAll<HTMLAnchorElement>("a[href]")){
      const url=a.href;
      a.removeAttribute("href");
      if (ctx.onOpenExternal && /^https?:\/\//iu.test(url)) {
        const link=button(ctx,a.textContent||url,()=>ctx.onOpenExternal?.(url),"cloudig-delivery-jump");
        link.title=url;a.replaceWith(link);
      }
    }
    area.append(prose);
  });
  if(edits.length)pane(tr(ctx,"修改明细","Changes"),()=>{
    for(const edit of edits){
      if(typeof edit["old_string"]!=="string"||typeof edit["new_string"]!=="string"){
        area.append(code(JSON.stringify(edit,null,2)));continue;
      }
      const pair=el(ctx,"section","cloudig-skill-edit");
      pair.append(el(ctx,"strong","",tr(ctx,"修改前","Before")),code(edit["old_string"]),
        el(ctx,"strong","",tr(ctx,"提议修改为","Proposed")),code(edit["new_string"]));
      area.append(pair);
    }
  });
  pane(tr(ctx,"源码","Source"),()=>area.append(code(source)));
  const copy=boxCopy(ctx,()=>source);copy.textContent=tr(ctx,"复制源码","Copy source");
  toolbar.append(copy);
  if(ctx.save)toolbar.append(button(ctx,tr(ctx,"另存为","Save as"),ctx.save));
  if(enlarge)toolbar.append(button(ctx,tr(ctx,"放大","Enlarge"),enlarge));
  root.append(toolbar,area);tabs[0]!.click();
  return root;
}

export function openSkill(ctx:Context, name:string, edits:JsonObject[]=[], known?:string) {
  const abort=new AbortController(), doc=ctx.document;
  const win=el(ctx,"dialog","cloudig-conversation-renderer cloudig-interactive-window cloudig-skill-window");
  const untheme=followReaderTheme(ctx.owner,"dawn",theme=>{win.dataset["theme"]=theme;});
  const close=()=>{
    if(abort.signal.aborted)return;
    ctx.signal.removeEventListener("abort",close);abort.abort();untheme();win.close();win.remove();
  };
  const inner={...ctx,signal:abort.signal};
  const bar=el(ctx,"header","cloudig-interactive-header"),done=button(inner,"×",close,"cloudig-interactive-close");
  done.setAttribute("aria-label",tr(ctx,"关闭","Close"));
  bar.append(icon(ctx),el(ctx,"h2","",name),done);
  const status=el(ctx,"p","cloudig-skill-note",tr(ctx,"正在读取…","Loading…"));
  win.append(bar,status);win.setAttribute("aria-label",name);
  win.addEventListener("cancel",e=>{e.preventDefault();close()});
  win.addEventListener("close",close,{once:true});
  ctx.signal.addEventListener("abort",close,{once:true});
  doc.body.append(win);win.showModal();
  const show=(raw:string)=>{if(!abort.signal.aborted)status.replaceWith(documentBody(inner,raw,edits))};
  if(known!==undefined)show(known);
  else void ctx.read(abort.signal).then(show).catch(()=>{status.textContent=tr(ctx,"无法读取技能文档。","Could not read this skill document.")});
}

export function skillProposal(ctx:Context, data:JsonObject) {
  const proposal=obj(data["proposal"]), update=proposal["kind"]==="improvement", state=str(data["state"]);
  const name=str(proposal["name"]), title=name?"/"+name.replace(/^\/+/u,""):"SKILL.md";
  const receipt=obj(data["receipt"]),library=obj(data[update?"target_current":"library"]);
  const saved=state==="saved",pending=state==="pending";
  const caption=saved?tr(ctx,"已保存","Saved"):pending?(update?tr(ctx,"修改待审","Update pending"):tr(ctx,"待保存","Pending save")):
    state==="dismissed"?tr(ctx,"已忽略","Dismissed"):state==="error"?tr(ctx,"未成功","Failed"):tr(ctx,"状态未确认","Unknown status");
  const root=el(ctx,"details","cloudig-skill"), head=el(ctx,"summary","cloudig-skill-summary");
  root.dataset["source"]="claude.ai_skill_proposal";
  root.dataset["state"]=state;
  head.append(icon(ctx),el(ctx,"span","cloudig-skill-label",update?tr(ctx,"技能更新","Skill update"):tr(ctx,"技能提案","Skill proposal")),
    el(ctx,"strong","cloudig-skill-name",title),el(ctx,"span","cloudig-skill-state",(saved?"✓ ":"")+caption));
  const info=el(ctx,"div","cloudig-skill-info");
  if(str(proposal["description"]))info.append(el(ctx,"p","",str(proposal["description"])));
  const facts:string[]=[];
  if(update&&str(proposal["target"]))facts.push(tr(ctx,"修改对象 ","Target ")+str(proposal["target"]));
  if(str(library["version"]))facts.push(tr(ctx,"导出时库版本 ","Library version at export ")+str(library["version"]));
  if(saved&&typeof receipt["at"]==="number"&&Number.isFinite(new Date(receipt["at"]).valueOf()))
    facts.push(tr(ctx,"保存于 ","Saved ")+new Date(receipt["at"]).toISOString().replace("T"," ").slice(0,19)+" UTC");
  if(saved&&receipt["updated"]===true)facts.push(tr(ctx,"已更新原技能","Existing skill updated"));
  if(facts.length)info.append(el(ctx,"div","cloudig-skill-facts",facts.join(" · ")));
  if(!saved)head.append(info);
  root.append(head);
  if(saved)root.append(info);
  const status=el(ctx,"p","cloudig-skill-note",tr(ctx,"正在读取…","Loading…"));root.append(status);
  root.addEventListener("toggle",()=>{
    if(!root.open||status.dataset["started"])return;
    status.dataset["started"]="1";
    void ctx.read(ctx.signal).then(source=>{
      if(ctx.signal.aborted)return;
      const edits=list(proposal["edits"]);
      status.replaceWith(documentBody(ctx,source,edits,()=>openSkill(ctx,title,edits,source),proposal));
    }).catch(()=>{status.textContent=tr(ctx,"无法读取技能文档。","Could not read this skill document.")});
  });
  return root;
}
