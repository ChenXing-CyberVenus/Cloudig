import {parse} from 'acorn';

// Keep property names EXACTLY the same. Only their JS spelling changes from
// .longName to [localAlias]. Each independent serialized runtime keeps its own
// aliases. This pass is restricted to explicitly opted-in first-party modules.
export function shareStorageMemberKeys(source, label,initializers=false) {
  if(source.includes('osisFixedKey'))throw Error('Storage key namespace collision');
  const ast=parse(source,{ecmaVersion:'latest'}),names=new Set(['runtime','offlineRuntime','osisUnpackByteScript']),edits=[];
  function children(n,fn){for(const value of Object.values(n))if(Array.isArray(value))value.forEach(x=>x?.type&&fn(x));else if(value?.type)fn(value)}
  function find(n){if(n.type==='MemberExpression'&&n.property?.name==='toString') {
    const ob=n.object;names.add(ob.name||ob.property?.name);
  }children(n,find)}find(ast);
  function scope(root,start){
    const uses=new Map();
    function walk(n,parent){
      if(n!==root&&n.type==='FunctionDeclaration'&&names.has(n.id?.name)){scope(n,n.body.start+1);return}
      if(n.type==='VariableDeclarator'&&names.has(n.id?.name)&&n.init&&/FunctionExpression$/.test(n.init.type)){return}
      if((n.type==='MethodDefinition'||n.type==='Property')&&names.has(n.key?.name)&&n.value&&/FunctionExpression$/.test(n.value.type))return;
      if(n.type==='MemberExpression'&&!n.computed&&n.property.type==='Identifier'){
        const k=n.property.name,p=n.property.start-1;
        if(k.length>=5&&source[p]==='.') {if(!uses.has(k))uses.set(k,[]);uses.get(k).push([p,n.property.end,n.optional]);}
      }
      if(initializers&&parent?.type==='ObjectExpression'&&n.type==='Property'&&n.kind==='init'&&!n.computed&&!n.shorthand&&!n.method&&n.key.type==='Identifier'){
        const {name:k,start,end}=n.key;if(k!=='__proto__'&&k.length>=5&&source.slice(start,end)===k){if(!uses.has(k))uses.set(k,[]);uses.get(k).push([start,end,false])}
      }
      children(n,x=>walk(x,n));
    }walk(root);
    const keys=[...uses].filter(([k,v])=>v.length>=4&&(k.length-4)*v.length>k.length+14);
    if(!keys.length)return;
    for(const stmt of (root.type==='Program'?root.body:root.body?.body)||[]){if(!stmt.directive)break;start=stmt.end;}
    const vars=keys.map(([k,v],i)=>{const name='osisFixedKey'+label+'_'+i;for(const [a,b,o]of v)edits.push([a,b,(o?'.':'')+'['+name+']']);return name});
    edits.push([start,start,'const ['+vars.join(',')+']='+JSON.stringify(keys.map(([k])=>k).join('|'))+'.split("|");']);
  }
  scope(ast,0);let pos=0;const out=[];
  for(const [a,b,v] of edits.sort((x,y)=>x[0]-y[0]||x[1]-y[1])){if(a<pos)throw Error('overlapping fixed-key edits');out.push(source.slice(pos,a),v);pos=b}
  return out.join('')+source.slice(pos);
}
