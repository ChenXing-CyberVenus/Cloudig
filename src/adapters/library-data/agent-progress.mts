export type AgentPhase="discover"|"snapshot"|"collect"|"compress"|"validate"|"read"|"save"|"verify"|"finish";
export type AgentProgress=(phase:AgentPhase,completed?:number,total?:number)=>void;

/** Bounded parallel filesystem reads. Keep input order and drain all started
 * work on failure before a caller removes its own scratch directory. */
export async function mapAgentFiles<T,V>(items:T[],signal:AbortSignal|undefined,read:(item:T)=>Promise<V>,limit=8){
  const values:V[]=[];
  let next=0,failed=false;
  const jobs=Array.from({length:Math.min(limit,items.length)},async()=>{
    while(!failed&&next<items.length){
      signal?.throwIfAborted();
      const i=next++;
      try{values[i]=await read(items[i]!)}catch(e){failed=true;throw e}
    }
  });
  const result=await Promise.allSettled(jobs);
  for(const r of result)if(r.status==="rejected")throw r.reason;
  return values;
}
