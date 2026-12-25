// Isomorphic unpacking for an independently pinned catalog. readPart receives
// only a SHA-256 and a length. Do not resolve URLs or paths from archived HTML.
export async function unpackExample(index,file,readPart,decodeBrotli){
  const valid=(ok)=>{if(!ok)throw new Error('范例数据缺失或损坏，请检查压缩包。 / Missing or damaged example data.');};
  const safe=(n,max)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
  const v2=index.format==='cloudig/example-packs/2';
  const maxPart=v2?33554432:8388608;
  async function verify(data,size,expected){
    valid(data instanceof Uint8Array && data.length===size);
    const sum=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
    valid(Array.from(sum,n=>n.toString(16).padStart(2,'0')).join('')===expected);
  }
  valid((v2||index.format==='cloudig/example-packs/1') && index.files.includes(file));
  valid(safe(file.bytes,256*1024*1024) && file.bytes && file.parts.length>0 && file.parts.length<=65536);
  const blocks=new Map();
  let offset=0;
  for(const [id,start,n,encoded] of file.parts){
    valid(safe(id,index.packs.length-1) && (encoded===1||encoded===0));
    const p=index.packs[id];
    valid(/^[0-9a-f]{64}$/.test(p.sha256) && safe(p.raw,maxPart) && safe(p.bytes,p.raw) && p.bytes>0);
    valid(safe(n,p.raw) && n>0 && safe(start,p.raw-n));
    if(!blocks.has(id))blocks.set(id,[]);
    blocks.get(id).push([start,n,encoded,offset]);
    offset+=encoded?4*Math.ceil(n/3):n;
  }
  valid(offset===file.bytes);
  const out=new Uint8Array(offset);
  const chars='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  // Write directly into the final buffer. Large binary strings must not
  // coexist with duplicate JS strings for the whole restored document.
  function encode(data,at){
    for(let i=0;i<data.length;i+=3){
      const word=data[i]<<16 | (data[i+1]||0)<<8 | (data[i+2]||0);
      out[at++]=chars.charCodeAt(word>>>18);
      out[at++]=chars.charCodeAt(word>>>12 & 63);
      out[at++]=i+1<data.length?chars.charCodeAt(word>>>6 & 63):61;
      out[at++]=i+2<data.length?chars.charCodeAt(word & 63):61;
    }
  }
  for(const [id,steps] of blocks){
    const {sha256,bytes,raw}=index.packs[id];
    const packed=await readPart(sha256,bytes);
    await verify(packed,bytes,sha256);
    let source=packed;
    if(v2&&index.packs[id].coding==='br'){
      valid(typeof decodeBrotli==='function');
      source=await decodeBrotli(packed,raw);
      valid(source instanceof Uint8Array && source.length===raw);
    }else if(raw!==bytes){
      source=new Uint8Array(raw);
      const stream=new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
      const reader=stream.getReader();
      let pos=0;
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          valid(pos+value.length<=raw);
          source.set(value,pos);pos+=value.length;
        }
        valid(pos===raw);
      }finally{await reader.cancel().catch(()=>{});}
    }
    for(const [start,n,encoded,at] of steps){
      const segment=source.subarray(start,start+n);
      if(encoded)encode(segment,at);else out.set(segment,at);
    }
  }
  await verify(out,file.bytes,file.sha256);
  return out;
}
