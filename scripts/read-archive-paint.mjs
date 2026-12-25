// Restore only our physical reading attributes. Never execute any archive code.
// Do this before byte projection, UI owner lookup or DOM serialization.
import {restoreArchiveRefs} from './restore-archive-refs.mjs';
export function expandReadingPaint(source) {
  source=restoreArchiveRefs(source);
  const open='<style id="cloudig-paint-v1">', reader='<script data-cloudig-paint-reader>';
  const head=source.indexOf('</head>'),pos=source.indexOf(open);
  if(pos<0||pos>=head){
    if(source.includes(reader))throw Error('Missing reading style dictionary');
    return source;
  }
  const body=source.indexOf('<body',head),script=source.indexOf('<script',body),finish=source.indexOf('</script>',script);
  if(body<0||script<body||!source.startsWith(reader,script)||finish<script||!source.startsWith('</style>',head-8)||
     source.includes(open,pos+1)||source.includes(reader,script+1))throw Error('Invalid reading style boundaries');
  const used=new Set(),rows=source.slice(pos+open.length,head-8).split('\n').map((line,i)=>{
    const m=line.match(/^\[data-cg-p="(\d+)"\]\{([^\r\n<>{}&]+)\}$/);
    if(!m||String(i)!==m[1])throw Error('Invalid reading style definition');
    return m[2].replaceAll('"','&quot;');
  });
  const expanded=source.slice(body,script).replace(/ data-cg-p="(\d+)"/g,(_,id)=>{
    if(!Object.hasOwn(rows,id))throw Error('Unresolved reading style '+id);
    used.add(id);
    return ' style="'+rows[id]+'"';
  });
  if(used.size!==rows.length||/\bdata-cg-p\b/i.test(expanded))throw Error('Damaged reading styles');
  return source.slice(0,pos)+source.slice(head,body)+expanded+source.slice(finish+9);
}
