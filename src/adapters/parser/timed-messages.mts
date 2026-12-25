import type { JsonObject } from "../../core/contracts/types.mts";

export type TimedRow = {id:string; at:string; role:string; content:JsonObject[]; actor?:string; name?:string};

/** Stable insertion into a known sequence. Never reorder the authoritative list,
 * and never infer a reply edge or an author from proximity. */
export function mergeTimed(ids:readonly string[], clock:(id:string)=>number, extra:readonly TimedRow[]):string[] {
  const pending=extra.slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const ordered:string[]=[];
  let n=0;
  for(const id of ids){
    const t=clock(id);
    while(n<pending.length && Date.parse(pending[n]!.at)<t)ordered.push(pending[n++]!.id);
    ordered.push(id);
  }
  while(n<pending.length)ordered.push(pending[n++]!.id);
  return ordered;
}
