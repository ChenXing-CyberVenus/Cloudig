// Markdown-it divides tables at bare pipes before parsing inline code.
// Escape only pipe characters inside code spans in table rows, and assign
// citations after a row's last delimiter to its final cell. Keep sources intact.
export function documentTables(source) {
  let fence='';
  return source.replace(/^[^\r\n]+/gmu,line=>{
    const marker=/^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if(fence){
      if(marker?.[0]===fence[0] && marker.length>=fence.length && line.trim()===marker)fence='';
      return line;
    }
    if(marker) {fence=marker;return line}
    if(!/^ {0,3}\|/u.test(line))return line;
    return line.replace(/(`+)([^`\n]+)\1/gu,span=>span.replace(/(?<!\\)\|/gu,'\\|'))
      .replace(/\|\s*((?:<sup class="source-note-ref">[^<]+<\/sup>\s*)+)$/u,'$1|');
  });
}
