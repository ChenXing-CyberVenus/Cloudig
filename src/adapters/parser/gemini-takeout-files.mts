import path from "node:path";
import type { OfficialZip } from "./official-zip.mts";
import { inferImageMime } from "./embedded-data.mts";

/** Takeout may rename the extension on disk. Never use a fuzzy match, another
 * product's directory or a different attachment whose base name is ambiguous. */
export async function geminiAttachment(zip:OfficialZip, activity:string, name:string, signal?:AbortSignal) {
  const folder=path.posix.dirname(activity);
  if(!name||name!==path.posix.basename(name)||name==="."||name===".."||name.includes("\\"))return;
  const full=path.posix.join(folder,name);
  if(zip.entries.has(full)&&full!==activity)return zip.bytes(full,signal);
  const {name:stem,ext}=path.posix.parse(name);
  const candidates=[...zip.entries.keys()].filter(k=>k!==activity&&path.posix.dirname(k)===folder&&path.posix.parse(k).name===stem);
  if(candidates.length!==1)return;
  const file=candidates[0]!, bytes=await zip.bytes(file,signal);
  if(/^\.(?:png|jpg|jpeg|gif|webp)$/iu.test(ext) && inferImageMime(bytes.subarray(0,16).toString("base64")))return bytes;
  if((ext===".tex"&&file.endsWith(".latex"))||(ext===".md"&&!path.posix.extname(file))) {
    if(!bytes.includes(0))try{new TextDecoder("utf-8",{fatal:true}).decode(bytes);return bytes;}catch{/* not text */}
  }
}
