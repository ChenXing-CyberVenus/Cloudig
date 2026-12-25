/** A forest has one more fork at its entrance. Only count edges whose
 * parent exists in the source. A chronology has no branch choice. */
export function sourceForks(size:number,children:ReadonlyMap<string,number>):number {
  let starts=size, forks=0;
  for(const count of children.values()){
    starts-=count;
    if(count>1)forks++;
  }
  return forks+Number(starts>1);
}
