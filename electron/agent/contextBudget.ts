import type { ModelMessage } from './modelProvider.js'

export function estimateTokens(text:string){
  const ascii=text.replace(/[^\x00-\x7F]/g,'').length
  return Math.ceil(ascii/3+(text.length-ascii)*1.25)+6
}

// Soft budget for history and old tool receipts. Keep the current request,
// system prompt, tool pairing and latest round intact even when they are large.
export function compactMessages(messages:ModelMessage[],budget:number){
  let used=0
  for(const m of messages)used+=estimateTokens(JSON.stringify(m))
  if(used<=budget)return messages
  const copy=messages.slice()
  const lastQuestion=copy.map(m=>m.role).lastIndexOf('user')
  const latest=copy.map(m=>m.role).lastIndexOf('assistant')
  while(used>budget&&copy[1]?.role==='user'&&copy[2]?.role==='assistant'&&copy.length-messages.length+lastQuestion>2){
    for(const m of copy.splice(1,2))used-=estimateTokens(JSON.stringify(m))
  }
  for(let i=1;i<copy.length&&used>budget;i++){
    const m=copy[i]
    if(i+messages.length-copy.length>=latest)break
    if(m.role!=='tool'||m.content.length<=1600)continue
    const content=JSON.stringify({truncated:true,preview:m.content.slice(0,900),tail:m.content.slice(-350)})
    used-=estimateTokens(m.content)-estimateTokens(content)
    copy[i]={...m,content}
  }
  return copy
}
