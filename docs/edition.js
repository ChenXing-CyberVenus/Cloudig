import { unpackExample } from './unpack-platform-examples.js';
const base=new URL('./example-data/',import.meta.url);
let cached,decoder;
async function read(name,size,signal){
    const response=await fetch(new URL(name,base),{signal,redirect:'error',credentials:'omit'});
    if(!response.ok)throw Error('Example data unavailable');
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.length!==size)throw Error('Incomplete example data');
    return bytes;
}
async function indexFor(transport,signal){
    if(cached?.key===transport.sha256)return cached.index;
    const table=await read('index.json',transport.bytes,signal);
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',table)),n=>n.toString(16).padStart(2,'0')).join('');
    if(hash!==transport.sha256)throw Error('Example directory changed. Refresh this page.');
    const index=JSON.parse(new TextDecoder().decode(table));
    cached={key:hash,index};
    return index;
}
async function brotli(data,size){
    const wasm=await import('./decoder/brotli_dec_wasm.js');
    decoder??=wasm.default().catch(e=>{decoder=null;throw e});
    await decoder;
    const ctx=new wasm.DecompressStream();
    let row;
    try{
        row=ctx.decompress(data,size+1);
        if(row.code!==wasm.BrotliStreamResultCode.ResultSuccess||row.input_offset!==data.length)throw Error('Incomplete example block');
        return row.buf;
    }finally{row?.free();ctx.free()}
}
export async function exampleBytes(catalog,entry,kind,{signal,onProgress}={}){
    const index=await indexFor(catalog.transport,signal),meta=entry[kind];
    const f=index.files.find(f=>f.path===meta.path);
    if(!f||f.sha256!==meta.sha256||f.bytes!==meta.bytes)throw Error('Unexpected example version');
    const total=Array.from(new Set(f.parts.map(p=>p[0]))).reduce((n,i)=>n+index.packs[i].bytes,0);
    let bytes=0;
    const result=await unpackExample(index,f,async(hash,size)=>{
        const data=await read(hash+'.bin',size,signal);
        onProgress?.({bytes:bytes+=size,total});return data;
    },brotli);
    signal?.throwIfAborted();
    return result;
}
export async function downloadExample(catalog,entry,kind,options){
    const bytes=await exampleBytes(catalog,entry,kind,options);
    saveFile(bytes,kind==='html'?entry.html.file:entry.html.file.replace(/\.html$/u,'.json'));
}
function saveFile(bytes,filename){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}));
    a.download=filename;
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

export async function downloadCollection({transport:t},{signal,onProgress}={}){
    if(!Number.isSafeInteger(t.archive_bytes)||t.archive_bytes>512*1024*1024)throw Error('Invalid collection size');
    const header=await read('frames.bin',t.framing_bytes,signal),view=new DataView(header.buffer);
    const table=await read('index.json',t.bytes,signal), index=await indexFor(t,signal);
    const output=new Uint8Array(t.archive_bytes),tasks=[];
    let cursor=0,position=0,done=header.length+table.length;
    for(const p of [null,...index.packs]){
        if(view.getUint32(cursor,true)!==0x04034b50)throw Error('Unexpected file header');
        const n=30+view.getUint16(cursor+26,true)+view.getUint16(cursor+28,true);
        output.set(header.subarray(cursor,cursor+n),position);cursor+=n;position+=n;
        if(!p){output.set(table,position);position+=table.length;continue}
        if(!/^[0-9a-f]{64}$/.test(p.sha256)||!(p.bytes>0&&p.bytes<=33554432))throw Error('Unexpected file block');
        tasks.push({p,position});position+=p.bytes;
    }
    output.set(header.subarray(cursor),position);
    if(position+header.length-cursor!==output.length)throw Error('Incomplete collection');
    const controller=new AbortController(),abort=()=>controller.abort();
    signal?.addEventListener('abort',abort,{once:true});
    async function worker(){
        while(tasks.length){
            signal?.throwIfAborted();
            const {p,position}=tasks.pop();
            const part=await read(p.sha256+'.bin',p.bytes,controller.signal);
            output.set(part,position);done+=part.length;onProgress?.({bytes:done,total:output.length});
        }
    }
    try{await Promise.all([worker(),worker(),worker(),worker()])}
    finally{abort();signal?.removeEventListener('abort',abort)}
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',output)),n=>n.toString(16).padStart(2,'0')).join('');
    if(digest!==t.archive_sha256)throw Error('Incorrect collection digest');
    signal?.throwIfAborted();saveFile(output,'Cloudig-Examples.zip');
}
