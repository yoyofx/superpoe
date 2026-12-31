export function presentResponse(text:string,metrics:ReadonlyArray<{metric:string}>){
  if(/\bto=tools\.|\{\s*"(?:refs|preferredRef)"\s*:/i.test(text))return ''
  const clean=text.replace(/(?:^|\s)to=functions\.[\w.-]+[ \t\uFFFC]*(?:\((?:json)?\)|code|json)?[ \t\r\n]*(?:\{[^{}\n]*\})?/g,'\n')
    .replace(/^[^\n]*(?:Developer says|\[\[metric\?\]\]|Can't use metric)[^\n]*$/gmi,'')
    .replace(/^(?:\s*(?:直通json\s*)?\{(?:\s*|\s*"(?:targets|level|groupId|objective|budget|query|skillId|slotName|parentHandle|scope|dimension)"\s*:[^{}\n]*)\})+/gmi,'')
    .replace(/\(json_unknown\)\s*(?:\{[^{}\n]*\})?/gi,'')
    .replace(/^(?:[ \t]*json\s*)?\{(?=[^\n]*"slotName")(?=[^\n]*"(?:maxPrice|objective|terms|basis)")[^\n]*\}.*$/gmi,'')
    .replace(/<tool_call>[\s\S]*?(?:<\/tool_call>|$)/gi,'')
  return clean.split('\n').map(line=>{
    const missing=/\[\[metric:(\w+)\]\]/g
    if(![...line.matchAll(missing)].some(m=>!metrics.some(item=>item.metric===m[1])))return line
    if(/(?:高|低|相差|差值|变化|增加|减少).*\[\[metric:/.test(line)&&line.trim().endsWith('？'))return ''
    return line.replace(missing,(match,key)=>metrics.some(item=>item.metric===key)?match:'—')
  }).join('\n').trim()
}
