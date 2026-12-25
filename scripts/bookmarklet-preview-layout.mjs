import {readFileSync} from "node:fs";
// Closed, first-party offline reading code only. Do not inspect or transform
// authored HTML here. Opaque static documents never receive allow-scripts.
export async function addPreviewLayout(source) {
  const preview = /\/\*__OSIS_FRAME_LAYOUT:([a-z]+)__\*\//.exec(source);
  if(!preview)return source;
  const {tag,child,style}=await buildPreviewLayout(preview[1]);
  return source.replace(preview[0],()=>`
    function osisFrameLayout(page){
      const osisFrameHead=${JSON.stringify(tag)};
      return page.replace("</title>",match=>match+osisFrameHead);
    }
    function osisFrameChild(){const osisFrameCode=${JSON.stringify(child)};return osisFrameCode}
    function osisFrameStatic(html){
      const css=${JSON.stringify(style)};
      return html==null?css:html.replace(/<\\/head>/i,end=>css+end);
    }
  `);
}

export async function buildPreviewLayout(platform){
  const {minify}=await import("terser");
  const [selector,live,passive]=({
    chatgpt:[".cg-viz iframe",true,false],
    claude:["iframe.native-widget-preview",true,true],
    gemini:["iframe.gemini-small-html",true,false],
    muse:[".interactive iframe",true,false],
    doubao:["iframe.osis-doubao-preview",true,true],
    deepseek:["iframe.ds-code-preview",true,true],
    kimi:["iframe.osis-kimi-widget-preview",true,true],
    chatglm:[".glm-preview iframe",true,false],
    mistral:["iframe.osis-work-static-preview",false,true],
  })[platform];
  const style='<style data-osis-scroll>html{scrollbar-gutter:stable}@media(forced-colors:none){html,body *{scrollbar-width:thin;scrollbar-color:transparent transparent}html:hover,body :is(:hover,:focus-visible){scrollbar-color:#8291a552 transparent}}</style>';
  const file=readFileSync(new URL("../bookmarklets/vendor/osis-preview-layout.js",import.meta.url),"utf8")
    .replace('/*__OSIS_FRAME_STYLE__*/""',()=>JSON.stringify(style));
  const invoke="install("+JSON.stringify(selector)+","+live+","+passive+");";
  const {code}=await minify("(()=>{"+file+"\n"+invoke+"})()",{compress:{passes:3}});
  const script=s=>"<script>"+s.replace(/<\/script/gi,"<\\/script")+"</script>";
  const tag=script(code);
  let child="";
  if(platform==="claude"){
    const tools=(await minify(file.slice(0,file.indexOf("function install(")))).code;
    child=style+script(tools+';addEventListener("DOMContentLoaded",()=>measure(document,h=>parent.postMessage({cloudigHeight:h},"*")))');
  }
  return {tag,child,selector,live,passive,style};
}
