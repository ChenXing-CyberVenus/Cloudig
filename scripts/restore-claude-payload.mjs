// Common inert reader. The caller bounds inflation, validates the section
// digest and supplies Base64 codecs. Never resolve an external reference.
export function osisRestoreClaude(out, decoded, base64, unbase64) {
  const z=out.cloudig_section, dec=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
  if (z.codec!=="claude-json-gzip/1" || z.packed!==decoded.length) throw Error("Claude section");
  const [strings,body]=JSON.parse(dec.decode(decoded));
  let remaining=z.bytes;
  const visit=o=>{
    if (!o || typeof o!=="object") return o;
    if (Object.hasOwn(o,"cgString")) {
      const i=o.cgString, s=strings[i];
      if (Object.keys(o).length!==1 || !Number.isSafeInteger(i) || typeof s!=="string" || (remaining-=s.length)<0) throw Error("Claude string");
      return s;
    }
    for(const k of Object.keys(o))o[k]=visit(o[k]);
    return o;
  };
  visit(body);
  if(z.wire){
    const c=body.http_capture;
    if(c.raw_body_base64!==null || body.raw_conversation!==null)throw Error("Claude response");
    c.raw_body_base64=base64(new TextEncoder().encode(c.raw_body_text));
    body.raw_conversation=JSON.parse(c.raw_body_text);
  }
  for(const i of z.src){
    const a=body.artifacts[i], url=out.resource_data[a.file_data_ref];
    if(a.source!==null || !/^data:[^,]*;base64,/.test(url) || (remaining-=Math.floor(url.split(",")[1].length*.75)-2)<0)throw Error("Claude source");
    a.source=dec.decode(unbase64(url.split(",")[1]));
  }
  if(new Set(z.keys).size!==z.keys.length || z.keys.length!==Object.keys(body).length+Object.keys(out).length-1)throw Error("Claude keys");
  return Object.fromEntries(z.keys.map(k=>{
    if(k==="cloudig_section"||Object.hasOwn(out,k)===Object.hasOwn(body,k))throw Error("Claude field");
    return [k,Object.hasOwn(out,k)?out[k]:body[k]];
  }));
}
