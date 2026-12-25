// Parser for the declarative subset used in Vibe. No JS execution, member
// lookup, network operations or host actions. Unrecognized code stays inert.
// Adapted from the 2.6.5 exporter grammar. Parse the archived source again;
// never trust a saved execution plan. Only the call visitor builds nodes.
export function parseOpenUI(source:string){
  if(source.length>500000)throw Error("Oversize declaration");
  const lines=new Map<string,unknown>(),tokens:string[]=[];
  const lexer=/\s+|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|[$@]?[a-z_]\w*|===?|!==?|&&|\|\||<=|>=|./giy;
  for(let i=0;i<source.length;){
    lexer.lastIndex=i;
    const token=lexer.exec(source)?.[0];
    if(!token)throw Error('OpenUI token');
    if(!/^(?:\s|\/\/)/.test(token))tokens.push(token);
    i+=token.length;
  }
  let pos=0;
  const peek=()=>tokens[pos]??'',take=(x:string)=>peek()===x&&++pos,need=(x:string)=>{if(!take(x))throw Error('Bad OpenUI syntax')};
  const string=(s:string)=>s.startsWith('"')?JSON.parse(s):s.slice(1,-1).replace(/\\(['\\])/g,'$1');
  const precedence=new Map([['||',1],['&&',2],['==',3],['!=',3],['===',3],['!==',3],['>',4],['<',4],['>=',4],['<=',4],['+',5],['-',5],['*',6],['/',6],['%',6]]);
  function expr(min=0):unknown{
    let t=tokens[pos++],n;
    if(!t)throw Error('Missing OpenUI expression');
    function list(end:string,obj=false):unknown[]{
      const children=[];
      while(!take(end)){
        if(obj){const k=tokens[pos++]!;need(':');children.push([/^["']/.test(k)?string(k):k,expr()])}
        else children.push(expr());
        if(!take(',')){need(end);break}
      }
      return children;
    }
    if(t==='('){n=expr();need(')')}
    else if(t==='[')n={op:'list',a:list(']')};
    else if(t==='{')n={op:'dict',a:list('}',true)};
    else if(t==='-'||t==='!'||t==='+')n={op:'u'+t,a:[expr(7)]};
    else if(/^["']/.test(t))n=string(t);
    else if(!isNaN(Number(t)))n=Number(t);
    else if(['true','false','null'].includes(t))n=JSON.parse(t);
    else if(/^[$@]?[a-z_]\w*$/i.test(t))n=take('(')?{op:'call',name:t,a:list(')')}:{ref:t};
    else throw Error('Unknown OpenUI expression');
    while((precedence.get(peek())??0)>min){
      let op=tokens[pos++]!;n={op,a:[n,expr(precedence.get(op))]};
    }
    if(!min&&take('?')){const a=expr();need(':');n={op:'if',a:[n,a,expr()]}}
    return n;
  }
  while(pos<tokens.length){
    let k=tokens[pos++]!;need('=');lines.set(k,expr());take(';');
  }
  if(!lines.has('root'))throw Error('No OpenUI root');
  return [...lines];
}

export function evaluateOpenUI(spec:ReturnType<typeof parseOpenUI>,vars:Map<string,unknown>,
  emit:(name:string, args:any[], ast:any[])=>unknown){
  let remaining=50000;
  function limit(value:any){
    if(typeof value==="string" && value.length>500000)throw Error("Oversize expression");
    return value;
  }
  const defs=new Map(spec),memo=new Map(),busy=new Set();
  const funcs=new Map<string,(...a:any[])=>unknown>(Object.entries({
    Round:(n:number,p=0)=>Number(Number(n).toFixed(p)),Format:(n:number,p=0)=>Number(n).toFixed(p),Abs:Math.abs,Min:Math.min,Max:Math.max,Floor:Math.floor,Ceil:Math.ceil,Sqrt:Math.sqrt,Pow:Math.pow,
    Sum:(a:number[])=>a.reduce((x,y)=>x+Number(y),0),Count:(a:unknown[])=>a.length,Length:(a:unknown[])=>a.length,Concat:(...a:string[])=>a.join(''),Join:(a:string[],d:string)=>a.join(d),If:(a:unknown,b:unknown,c:unknown)=>a?b:c
  }));
  function read(n:any):any{
    if(--remaining<0)throw Error("OpenUI expression budget");
    if(n===null||typeof n!=='object')return n;
    if(n.ref){
      const name=n.ref;
      if(memo.has(name))return memo.get(name);
      if(!defs.has(name)||busy.has(name))throw Error('Bad OpenUI reference');
      busy.add(name);
      const value=name.startsWith('$')&&vars.has(name)?vars.get(name):read(defs.get(name));
      memo.set(name,value);busy.delete(name);return value;
    }
    if(n.op==='dict')return Object.fromEntries(n.a.map(([k,v]:[string,unknown])=>[k,read(v)]));
    if(n.op==='if')return read(n.a[0])?read(n.a[1]):read(n.a[2]);
    const a=n.a.map(read),[x,y]=a;
    switch(n.op){
      case 'list':return a;
      case 'call':{
        if(n.name.startsWith('@')){
          let fn=funcs.get(n.name.slice(1));if(!fn)throw Error('Unknown OpenUI function');
          return limit(fn(...a));
        }
        return emit(n.name,a,n.a);
      }
      case 'u-':return -x;case 'u+':return +x;case 'u!':return !x;
      case '+':return limit(x+y);case '-':return x-y;case '*':return x*y;case '/':return x/y;case '%':return x%y;
      case '==':case '===':return x===y;case '!=':case '!==':return x!==y;
      case '>=':return x>=y;case '<=':return x<=y;case '>':return x>y;case '<':return x<y;case '&&':return x&&y;case '||':return x||y;
    }
  }
  return read({ref:'root'});
}
