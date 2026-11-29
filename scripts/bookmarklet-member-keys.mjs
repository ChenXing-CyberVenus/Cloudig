import {parse} from 'acorn';

// Only the opt-in maintained entry, before any vendor expansion. Share repeated
// property names, not the values behind them. No code loader or renamed keys.
export function shareBookmarkletKeys(source){
  const marker='/*__OSIS_SHARE_ENTRY_KEYS__*/';
  if(!source.includes(marker))return source;
  const uses=new Map(),edits=[];
  if(source.includes('osisEntryField')||/\.toString\s*\(/.test(source))throw Error('Review entry key sharing before serializing functions');
  function walk(n){
    if(!n||typeof n!=='object')return;
    if(n.type==='MemberExpression'&&!n.computed&&!n.optional&&n.property.type==='Identifier'){
      const {start,end,name}=n.property;
      if(name.length>=6&&source.slice(start-1,end)==='.'+name){
        if(!uses.has(name))uses.set(name,[]);uses.get(name).push([start-1,end]);
      }
    }
    for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v)}
  }
  walk(parse(source,{ecmaVersion:'latest'}));
  const keys=[...uses].filter(([k,v])=>v.length>=5&&(k.length-4)*v.length>k.length+15);
  for(const [i,[,uses]] of keys.entries())for(const [a,b] of uses)edits.push([a,b,'[osisEntryField'+i+']']);
  for(const [a,b,s] of edits.sort((a,b)=>b[0]-a[0]))source=source.slice(0,a)+s+source.slice(b);
  return source.replace(marker,()=>`const [${keys.map((_,i)=>'osisEntryField'+i).join(',')}]=${JSON.stringify(keys.map(([k])=>k).join('|'))}.split('|');`);
}
