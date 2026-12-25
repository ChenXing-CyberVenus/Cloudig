import { exampleBytes } from './edition.js';
// The outer archive has an opaque origin. A scriptless srcdoc nested in it
// cannot be measured by reading its contentDocument. Measure an inert copy in
// a second opaque frame. Only our nonce-authorized observer may run there.
// This code is prepended only to the online preview, never to a download.
function measureStaticFrames(){
    const widths=new WeakMap(), probes=new Map();
    const resize=new ResizeObserver(entries=>{for(const {target} of entries)measure(target)});
    function measure(node){
        if(!node.isConnected||!node.clientWidth||node.style.aspectRatio||!node.srcdoc||
            !node.hasAttribute('sandbox')||node.sandbox.length||node.hasAttribute('aria-hidden'))return;
        const old=widths.get(node);
        if(old?.width===node.clientWidth&&old.src===node.srcdoc)return;
        widths.set(node,{width:node.clientWidth,src:node.srcdoc});resize.observe(node);
        const helper=document.createElement('iframe'),token=crypto.randomUUID().replaceAll('-','');
        helper.setAttribute('sandbox','allow-scripts');helper.setAttribute('aria-hidden','true');helper.tabIndex=-1;
        helper.style.cssText='position:fixed;visibility:hidden;pointer-events:none;border:none;top:0;left:0;width:'+node.clientWidth+'px;height:64px';
        const code='addEventListener("load",()=>{const size=()=>parent.postMessage({height:Math.ceil(document.documentElement.scrollHeight),token:'+JSON.stringify(token)+'},"*");size();new ResizeObserver(size).observe(document.body)})';
        helper.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:; base-uri \'none\'; form-action \'none\'; script-src \'nonce-'+token+'\'"><script nonce="'+token+'">'+code+'<\/script>'+node.srcdoc;
        document.body.append(helper);const peer=helper.contentWindow;
        probes.set(peer,{node,token,src:node.srcdoc});
        setTimeout(()=>{probes.delete(peer);helper.remove()},2000);
    }
    addEventListener('message',event=>{
        const job=probes.get(event.source);
        if(job&&job.node.srcdoc===job.src&&event.data?.token===job.token&&Number.isFinite(event.data.height))
            job.node.style.height=Math.min(3600,Math.max(64,event.data.height+2))+'px';
    });
    document.addEventListener('load',event=>{
        const f=event.target;if(f.localName!=='iframe'||!f.srcdoc)return;
        if(!f.contentDocument && f.getAttribute('aria-hidden')==='true'&&f.sandbox.contains('allow-same-origin')&&!f.sandbox.contains('allow-scripts')){
            // The legacy helper expects direct DOM access to its measuring frame.
            event.stopImmediatePropagation();return;
        }
        measure(f);
    },true);
}
const status=document.querySelector('p');
try{
    const catalog=await (await fetch('./pages/document/content/examples.json')).json();
    const entry=catalog.examples.find(e=>e.id===location.hash.slice(1));
    if(!entry)throw Error('Not listed');
    const bytes=await exampleBytes(catalog,entry,'html');
    document.title=entry.html.file;
    // Keep archived scripts outside the origin holding the documentation.
    const frame=document.createElement('iframe');
    frame.title=entry.html.file;
    frame.setAttribute('sandbox','allow-scripts allow-downloads');
    frame.referrerPolicy='no-referrer';
    const start=new TextDecoder().decode(bytes.subarray(0,2048));
    const at=start.match(/^\s*<!doctype html>[\s\S]*?<head\b[^>]*>/iu)?.[0];
    const split=at?new TextEncoder().encode(at).length+(bytes[0]===239?3:0):0;
    const preview=split?[bytes.subarray(0,split),'<script>('+measureStaticFrames.toString()+')();<\/script>',bytes.subarray(split)]:[bytes];
    frame.src=URL.createObjectURL(new Blob(preview,{type:'text/html;charset=utf-8'}));
    status.replaceWith(frame);
}catch{status.textContent='范例已更新或下载中断，请返回目录重试。 · The example changed or the download was interrupted. Return to the catalog and try again.'}
