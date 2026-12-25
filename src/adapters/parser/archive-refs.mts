import { Readable } from "node:stream";

// refs/1 is outside the vendor JSON, styles and even the visible download
// attributes. Keep a seekable view of byte slices so all readers see the same
// logical offsets, without materialising an expanded copy of a large archive.
export class ArchiveRanges {
  readonly bytes: number;
  readonly #slices: readonly Buffer[];
  constructor(slices: readonly Buffer[]) {
    this.#slices = slices;
    this.bytes = slices.reduce((n,b)=>n+b.length,0);
  }
  *range(start=0, end=this.bytes): Generator<Buffer> {
    let pos=0;
    for(const b of this.#slices) {
      if(pos>=end)break;
      const limit=Math.min(b.length,end-pos);
      for(let i=Math.max(0,start-pos);i<limit;i+=65536) yield b.subarray(i,Math.min(limit,i+65536));
      pos+=b.length;
    }
  }
  createReadStream(opts:{start:number;end?:number;autoClose:false}): Readable {
    return Readable.from(this.range(opts.start,opts.end===undefined?this.bytes:opts.end+1),{objectMode:false});
  }
  async read(target:Buffer,offset:number,length:number,start:number) {
    let bytesRead=0;
    for(const b of this.range(start,start+length))bytesRead+=b.copy(target,offset+bytesRead);
    return {bytesRead,buffer:target};
  }
}

function spanCheck(b:Buffer):string {
  let n=2166136261;
  for(let i=0;i<b.length;i++)n=Math.imul(n^b[i]!,16777619);
  return (n>>>0).toString(36);
}

export const REF_TYPE="application/vnd.cloudig.refs+json";
export function archiveRanges(bytes:Buffer,limit=1024**3):ArchiveRanges|undefined {
  // A latin1 projection gives a one-to-one mapping to UTF-8 byte offsets.
  // Only ASCII markup is inspected. No scripts from the input are run.
  const s=bytes.toString("latin1");
  const saved=new Map<string,{value:Buffer;remaining:number}>();
  const fail=(detail:string):never=>{throw new TypeError("Invalid Cloudig shared resources: "+detail)};
  function save(key:string,start:number,end:number) {
    const m=/^(\d+)_([a-z0-9]+)_([1-9]\d*)$/.exec(key);
    if(!m||saved.has(key)||start>=end||(end-start)%4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s.slice(start,end)))return fail("invalid or duplicate source");
    const remaining=Number(m[3]),value=bytes.subarray(start,end);
    if(!Number.isSafeInteger(remaining)||(limit-=remaining*value.length)<0) return fail("expansion limit");
    if(spanCheck(value)!==m[2])return fail("checksum");
    saved.set(key,{value,remaining});
  }
  const tag=/<([a-z][\w:-]*)(?=[\s/>])|<!--|<\/template\s*>/ig;
  const attr=/\s+([^\s="'<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>]+)))?/gy;
  let inert=0,pools=0,steps=0,expected=-1,marked=false;
  for(let t;(t=tag.exec(s));){
    if(t[0]==='<!--'){const i=s.indexOf('-->',tag.lastIndex);if(i<0)break;tag.lastIndex=i+3;continue}
    if(!t[1]){inert=Math.max(0,inert-1);continue}
    const name=t[1].toLowerCase();
    const attrs=new Map<string,{value:string;at:number}>();
    let p=tag.lastIndex;attr.lastIndex=p;
    for(let a;(a=attr.exec(s));){
      p=attr.lastIndex;
      const k=a[1]!.toLowerCase(),value=a[2]??a[3]??a[4]??"";
      if(attrs.has(k)){if(k.startsWith("data-cgx-"))fail("duplicate attribute");continue}
      attrs.set(k,{value,at:p-value.length-(a[2]!==undefined||a[3]!==undefined?1:0)});
    }
    while(/\s/.test(s[p]??"!"))p++;
    if(s[p]==="/")p++;
    if(s[p]!==">")continue;
    tag.lastIndex=++p;
    if(name==="template"){inert++;continue}
    let end=p;
    if(["script","style","textarea","title","iframe","noscript","xmp","noembed","noframes"].includes(name)){
      const close=new RegExp("</"+name+"\\s*>","ig");close.lastIndex=p;
      const hit=close.exec(s);if(!hit)break;
      end=hit.index;tag.lastIndex=close.lastIndex;
    }
    if(inert)continue;
    if(name==="script"){
      const mime=attrs.get("type")?.value.toLowerCase();
      if(mime?.startsWith("application/vnd.cloudig.refs")&&mime!==REF_TYPE)fail("unsupported storage version");
      if(mime===REF_TYPE||attrs.has("data-cgx-t")){
        if(mime!==REF_TYPE||!attrs.has("data-cgx-t")||!attrs.has("data-cgx-type"))fail("missing original section type");
        marked=true;
      }
      if(attrs.has("data-cgx-init")){
        const n=attrs.get("data-cgx-init")!.value;
        if(expected!==-1||!/^\d+$/.test(n))fail("invalid header");
        expected=Number(n);
      }
      if(attrs.has("data-cgx-step"))steps++;
      if(attrs.has("data-cgx-pool")){
        if(++pools!==1)fail("duplicate pool");
        for(let i=p;i<end;){
          const colon=s.indexOf(":",i),comma=s.indexOf(",",i);
          const stop=comma<0||comma>end?end:comma;
          if(colon<=i||colon>=stop||stop===end-1)fail("invalid pool");
          save(s.slice(i,colon),colon+1,stop);i=stop+1;
        }
      }
    }
    for(const [key,field] of attrs){
      if(!key.startsWith("data-cgx-"))continue;
      marked=true;
      if(!key.startsWith("data-cgx-b"))continue;
      const src=attrs.get(field.value);
      if(!src||!["src","href","poster"].includes(field.value)||!/^data:[^,]{0,240};base64,/i.test(src.value))return fail("missing byte source");
      save(key.slice(10),src.at+src.value.indexOf(",")+1,src.at+src.value.length);
    }
  }
  if(!marked)return;
  if(!pools||!saved.size||steps!==expected)fail("incomplete resource table");
  const markers=/<span data-cgx-note role="alert">[^<]*<\/span><script type="application\/octet-stream" data-cgx-pool>[^<]*<\/script><script data-cgx-init="\d+">[\s\S]*?<\/script>|<script data-cgx-step>[^<]*<\/script>| data-cgx-leaf=""| data-cgx-b\d+_\w+="\w+"| type="application\/vnd\.cloudig\.refs\+json" data-cgx-t=""|data-cgx-(?=(?:src|href|srcdoc|poster|style|type)\s*=)|~cgX(\d+_\w+)~/g;
  let pos=0,header=0;
  const pieces:Buffer[]=[];
  function literal(end:number){
    if(pos>=end)return;
    if(/~cgX|data-cgx-|cloudig\.refs/i.test(s.slice(pos,end)))fail("unknown reference marker");
    pieces.push(bytes.subarray(pos,end));
  }
  for(let m;(m=markers.exec(s));){
    literal(m.index);pos=markers.lastIndex;
    if(m[0].startsWith("<span"))header++;
    if(m[1]){
      const x=saved.get(m[1]);
      if(!x||--x.remaining<0)return fail("unknown or excess reference");
      pieces.push(x.value);
    }
  }
  literal(bytes.length);
  if(header!==1||[...saved.values()].some(v=>v.remaining!==0))fail("reference count mismatch");
  return new ArchiveRanges(pieces);
}
