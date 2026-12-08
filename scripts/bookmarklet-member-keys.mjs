import {parse,parseExpressionAt} from 'acorn';

// Only the collector, not the offline functions exported via toString().
export function shareUiSnapshotKeys(source){
  for(const name of ['snapshot','capture']){
    const signature='async function '+name+'(',start=source.indexOf(signature);
    if(start<0||source.indexOf(signature,start+1)>=0||new RegExp(name+'\\s*\\.\\s*toString').test(source))throw Error('Review UI collector boundary');
    const fn=parseExpressionAt(source,start,{ecmaVersion:'latest'}),a=fn.body.start+1;
    source=source.slice(0,start)+shareBookmarkletKeys(source.slice(start,a)+'/*__OSIS_SHARE_ENTRY_KEYS__*//*__OSIS_SHARE_OPTIONAL_ENTRY_KEYS__*/'+source.slice(a,fn.end))+source.slice(fn.end);
  }
  return source;
}

// Only the opt-in maintained entry, before any vendor expansion. Share repeated
// property names, not the values behind them. No code loader or renamed keys.
export function shareBookmarkletKeys(source){
  const marker='/*__OSIS_SHARE_ENTRY_KEYS__*/';
  if(!source.includes(marker))return source;
  const optionalMarker='/*__OSIS_SHARE_OPTIONAL_ENTRY_KEYS__*/',shareOptional=source.includes(optionalMarker);
  if(shareOptional)source=source.replace(optionalMarker,'');
  const initMarker='/*__OSIS_SHARE_INIT_KEYS__*/',initializers=source.includes(initMarker);
  if(initializers)source=source.replace(initMarker,'');
  const uses=new Map(),edits=[];
  if(source.includes('osisEntryField')||/\.toString\s*\(/.test(source))throw Error('Review entry key sharing before serializing functions');
  function walk(n,parent){
    if(!n||typeof n!=='object')return;
    if(n.type==='MemberExpression'&&!n.computed&&(!n.optional||shareOptional)&&n.property.type==='Identifier'){
      const {start,end,name}=n.property;
      if(name.length>=6&&source.slice(start-1,end)==='.'+name){
        if(!uses.has(name))uses.set(name,[]);uses.get(name).push([start-1,end,n.optional]);
      }
    }
    if(initializers&&parent?.type==='ObjectExpression'&&n.type==='Property'&&n.kind==='init'&&!n.computed&&!n.shorthand&&!n.method&&n.key.type==='Identifier'){
      const {name,start,end}=n.key;if(name!=='__proto__'&&name.length>=6&&source.slice(start,end)===name){if(!uses.has(name))uses.set(name,[]);uses.get(name).push([start,end,false])}
    }
    for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(x=>walk(x,n));else if(v&&typeof v==='object')walk(v,n)}
  }
  walk(parse(source,{ecmaVersion:'latest'}));
  const keys=[...uses].filter(([k,v])=>v.length>=5&&(k.length-4)*v.length>k.length+15);
  for(const [i,[,uses]] of keys.entries())for(const [a,b,optional] of uses)edits.push([a,b,(optional?'.':'')+'[osisEntryField'+i+']']);
  for(const [a,b,s] of edits.sort((a,b)=>b[0]-a[0]))source=source.slice(0,a)+s+source.slice(b);
  return source.replace(marker,()=>`const [${keys.map((_,i)=>'osisEntryField'+i).join(',')}]=${JSON.stringify(keys.map(([k])=>k).join('|'))}.split('|');`);
}
