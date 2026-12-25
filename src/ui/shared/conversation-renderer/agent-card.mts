import {boxText as str,boxObject as obj,boxElement as el,boxLabel as tr,boxButton,boxImages,type BoxContext} from "./box-controls.mts";
import {isJsonObject,type JsonObject} from "../../../core/contracts/types.mts";

const labels:Record<string,[string,string]>={
  description:["简介","About"],instructions:["指令","Instructions"],greeting:["开场白","Greeting"],
  identity_md:["身份","Identity"],soul_md:["性格与行为","Personality and behavior"],user_md:["用户资料","User profile"],
  memory_md:["记忆","Memory"],heartbeat_md:["定时检查","Check-ins"],assistant_personality:["个性","Personality"],
  assistant_heartbeat_task_list:["定时检查","Check-ins"],voiceLanguage:["语音语言","Voice language"],
  currentActivity:["当前活动","Current activity"],last_check_in_at:["上次检查","Last check-in"],suggestions:["建议","Suggestions"],
  notificationsEnabled:["通知","Notifications"],notifyOnUpdatesEnabled:["更新通知","Update notifications"],
  template:["频道模板","Channel template"],claw_type:["搭档类型","Partner type"],
  voiceSpeed:["语速","Voice speed"],runState:["运行状态","Run state"],harness:["运行环境","Harness"],
  has_custom_name:["自定义名称","Custom name"],status:["状态","Status"],role:["角色","Role"],
  created_at:["创建时间","Created"],updated_at:["更新时间","Updated"],updatedAt:["更新时间","Updated"],
  model_preference:["模型偏好","Model preference"],voice_preference:["语音偏好","Voice preference"]
};
export function agentCard(ctx:BoxContext,block:JsonObject,data:JsonObject){
  const profile=obj(data["profile"]),pet=obj(data["pet"]),avatar=obj(profile["avatar"]);
  const name=str(data["name"]),about=str(profile["description"])||str(pet["description"]);
  const root=el(ctx,"section","cloudig-box cloudig-agent-card");
  const label=tr(ctx,"智能体资料","Agent profile");
  const detail=el(ctx,"dialog","cloudig-agent-sheet");detail.setAttribute("aria-label",label+" · "+name);
  const open=boxButton(ctx,"",()=>{
    if(ctx.signal.aborted||detail.open)return;
    detail.showModal();
  },"agent-card-open");
  open.setAttribute("aria-haspopup","dialog");
  const hasPortrait=Array.isArray(block["files"])&&block["files"].some(f=>isJsonObject(f)&&f["path"]==="portrait");
  const face=()=>{
    if(hasPortrait)return ctx.image("portrait",name);
    const glyph=str(avatar["glyph"]);
    const icon=el(ctx,"span","agent-monogram",/\p{Extended_Pictographic}/u.test(glyph)?glyph:Array.from(name.replace(/^奥思·/u,""))[0]||"◇");
    if(glyph==="blob"){
      icon.classList.add("agent-figure");icon.textContent="";
      const color=str(avatar["color"]);
      if(/^(?:red|orange|blue|purple|green|pink|yellow|indigo|teal)$/i.test(color))icon.style.setProperty("--avatar-tint",color);
    }
    return icon;
  };
  const caption=el(ctx,"span","agent-caption");
  caption.append(el(ctx,"small","",label),el(ctx,"strong","",name));
  if(about)caption.append(el(ctx,"span","agent-intro",about));
  open.append(face(),caption,el(ctx,"span","agent-chevron","›"));
  const header=el(ctx,"header");header.append(face(),el(ctx,"strong","",name));
  const close=boxButton(ctx,tr(ctx,"关闭","Close"),()=>detail.close());header.append(close);
  const body=el(ctx,"div","agent-sheet-body");body.dataset["scrollRegion"]="";
  const add=(title:string,value:string,markdown=false)=>{
    const section=el(ctx,"section");
    section.append(el(ctx,"h4","",title),markdown&&ctx.richText?ctx.richText(value):el(ctx,"p","",value));
    body.append(section);
  };
  if(str(pet["name"]))add(tr(ctx,"伙伴形象","Companion"),[str(pet["name"]),str(pet["description"])].filter(Boolean).join(" · "));
  for(const [key,[zh,en]]of Object.entries(labels)){
    const value=profile[key]??data[key];
    if(value==null||value===""||Array.isArray(value)&&!value.length)continue;
    let shown=typeof value==="boolean"?(value?tr(ctx,"是","Yes"):tr(ctx,"否","No")):
      typeof value==="object"?JSON.stringify(value,null,2):String(value);
    if(["created_at","updated_at","updatedAt","last_check_in_at"].includes(key)){
      const date=/^\d{10}(?:\d{3})?$/u.test(shown)?new Date(Number(shown)*(shown.length===10?1000:1)):new Date(shown);
      if(Number.isFinite(date.getTime()))shown=date.toLocaleString(ctx.language==="en"?"en-US":"zh-CN",{dateStyle:"medium",timeStyle:"short"});
    }
    if(key==="status"||key==="runState"||key==="role"){
      const states:Record<string,[string,string]>={main_agent:["主管智能体","Lead agent"],temp_agent:["临时智能体","Temporary agent"],normal:["正常","Normal"],unknown:["未知","Unknown"],active:["活跃","Active"],idle:["空闲","Idle"],running:["运行中","Running"]};
      if(Object.hasOwn(states,shown))shown=tr(ctx,...states[shown]!);
    }
    add(tr(ctx,zh,en),shown,key.endsWith("_md")||key==="greeting");
  }
  if(Array.isArray(block["files"])&&block["files"].some(f=>isJsonObject(f)&&f["path"]==="avatar-frames.png")){
    const frames=el(ctx,"section","agent-frames");
    const title=tr(ctx,"形象动作图集","Companion animation frames");
    const album=boxImages(ctx,[{path:"avatar-frames.png",title:name+" · "+title,url:""}],title,"sheet");
    if(album){
      const inspect=boxButton(ctx,title,()=>album.querySelector<HTMLButtonElement>(".cloudig-gallery-tile")?.click(),"agent-frame-open");
      inspect.setAttribute("aria-haspopup","dialog");
      frames.append(inspect,album);body.append(frames);
    }
  }
  const raw=el(ctx,"details");raw.append(el(ctx,"summary","",tr(ctx,"原始资料","Source details")),el(ctx,"pre","",JSON.stringify(data,null,2)));
  body.append(raw);detail.append(header,body);
  detail.addEventListener("click",e=>{e.stopPropagation();if(e.target===detail)detail.close()});
  detail.addEventListener("keydown",e=>e.stopPropagation());
  detail.addEventListener("close",()=>open.focus({preventScroll:true}));
  root.append(open,detail);return root;
}