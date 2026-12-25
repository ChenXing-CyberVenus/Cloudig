/** Runs inside an inline work only. Never infer that application state can be
 * serialized: interaction, saved state and playback veto automatic teardown.
 * One-shot jobs are left alone so promises and initializers can finish. */
export function installWorkVisibility(protocol:string,token:string) {
  let visible=true, touched=false, idle=false;
  const keep=()=>{touched=true;};
  for(const event of ["pointerdown","keydown","input","change","paste","drop","wheel","touchstart"])
    document.addEventListener(event,keep,{capture:true,passive:true});
  const playing=new Set<HTMLMediaElement>();
  const animations=new Set<Animation>();
  const deferred=new Map<number,FrameRequestCallback>();
  const raf=window.requestAnimationFrame?.bind(window);
  const cancel=window.cancelAnimationFrame?.bind(window);
  const interval=window.setInterval.bind(window);
  // Keep each native interval ID (including clearTimeout compatibility).
  window.setInterval=((handler:TimerHandler,ms?:number,...args:unknown[])=>{
    if(typeof handler!=="function")return interval(handler,ms,...args);
    return interval(function(this:Window,...received:unknown[]){
      if(!idle)handler.apply(this,received);
    },ms,...args);
  }) as typeof window.setInterval;
  if(raf&&cancel){
    let ticket=0;
    window.requestAnimationFrame=callback=>{
      if(!idle)return raf(callback);
      const id=--ticket;
      deferred.set(id,callback);return id;
    };
    window.cancelAnimationFrame=id=>{if(!deferred.delete(id))cancel(id);};
  }
  const update=()=>{
    const next=!visible&&!playing.size;
    if(next===idle)return;
    idle=next;
    if(idle){
      for(const animation of document.getAnimations?.()??[]){
        if(animation.playState!=="running")continue;
        try{animation.pause();animations.add(animation)}catch{/* Not all animations allow pausing. */}
      }
    }else{
      for(const animation of animations)if(animation.playState==="paused")try{animation.play()}catch{/* detached */}
      animations.clear();
      for(const [id,callback] of deferred)raf(time=>{
        if(!idle&&deferred.delete(id))callback(time);
      });
    }
  };
  for(const kind of ["play","playing","pause","ended","emptied","error"]){
    document.addEventListener(kind,e=>{
      const media=e.target;
      if(!(media instanceof HTMLMediaElement))return;
      if(!media.paused&&!media.ended&&!media.error){keep();playing.add(media)}
      else playing.delete(media);
      update();
    },true);
  }
  window.addEventListener("message",event=>{
    const input=event.data;
    if(event.source!==window.parent||input?.protocol!==protocol||input.token!==token)return;
    if(input.kind==="visibility"){
      visible=input.detail===true;
      update();
    }else if(input.kind==="reclaim" && idle && !touched && !document.hasFocus()){
      // Positive acknowledgment is required. The host never discards an
      // unresponsive, edited, playing, or linked work on a timer alone.
      if(window.localStorage.length||window.sessionStorage.length)return;
      window.parent.postMessage({protocol,token,kind:"reclaimable",detail:input.detail},"*");
    }
  });
}
