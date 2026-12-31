import {runAgentLoop as piLoop} from '@earendil-works/pi-agent-core'
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {writeFileSync,readFileSync,existsSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const file=resolve('dist-electron/electron/agent/agentLoop.js')
const original=readFileSync(file,'utf8').replaceAll('\r','')
const host=await import(pathToFileURL(file).href)
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const id=JSON.parse(globalThis.spModel.historyScope)[1]
assert.equal(id,'gpt-6.2-sol')
const model={id,name:id,api:'openai-completions',provider:'workbench',baseUrl:'https://example.invalid',input:['text'],contextWindow:128000,maxTokens:4096}
async function drive({state,dispatch,messages,all,provider:{complete},signal,requests,onRequest}){
 const transcript=[...messages]
 let offered,turn=0,error
 const tools=state().offered.map(t=>t.function)
 
 const pool=[...new Map([...tools,...all.map(t=>t.function)].map(t=>[t.name,t])).values()].map(s=>({...s,label:s.name,execute:async(callId,args)=>{
    const {content:result}=await dispatch({id:callId,type:'function',function:{name:s.name,arguments:JSON.stringify(args)}},offered)
    if(typeof result!=='string')throw Error('ui_action')
    return {content:[{type:'text',text:result}],details:{}}
 }}))
 const out=await piLoop([{role:'user',content:messages.at(-1).content,timestamp:Date.now()}],{systemPrompt:state().system,messages:[],tools:pool},{model,convertToLlm:m=>m,toolExecution:'sequential'},ev=>{
   const m=ev.message
   if(ev.type==='message_end'&&m.role==='toolResult')transcript.push({role:'tool',tool_call_id:m.toolCallId,content:m.content.map(c=>c.text).join('')})
 },signal,()=>{
  const stream=createAssistantMessageEventStream()
  ;(async()=>{
    const base={role:'assistant',model:id,api:model.api,provider:model.provider,timestamp:Date.now(),usage:{input:0,output:0,totalTokens:0}}
    try{
     onRequest()
     const now=state()
     if(++turn>requests)throw Error('limit')
     offered=now.offered
     const reply=await complete({messages:[{role:'system',content:now.system},...transcript],tools:turn<requests&&now.toolBudget>0?offered:undefined},signal)
     transcript.push(reply)
     const content=reply.content?[{type:'text',text:reply.content}]:[]
     for(const c of reply.tool_calls||[])content.push({type:'toolCall',id:c.id,name:c.function.name,arguments:JSON.parse(c.function.arguments)})
     const reason=reply.tool_calls?.length?'toolUse':'stop'
     stream.push({type:'done',reason,message:{...base,content,stopReason:reason}})
    }catch(e){error=e;stream.push({type:'error',reason:'error',error:{...base,content:[],stopReason:'error',errorMessage:'failed'}})}
  })()
  return stream
 })
 if(error)throw error
 const text=out.at(-1)?.content?.filter(x=>x.type==='text').map(x=>x.text).join('')||''
 return text?{stop:'answer',text}:{stop:'invalid_response'}
}
const questions=[
'那如果我再升5级，应该怎么规划天赋点呢？',
'这个BD为什么容易暴毙？把单次承伤最弱的两种伤害、抗性缺口和有效生命分开讲，并对比无增益和战斗状态，告诉我先补什么。',
'左右两枚戒指我只能留一枚。分别摘掉试算，比较三抗、有效生命和伤害的变化。保留哪枚更稳？缺数据别猜。',
'找出当前武器组里实测伤害最高的技能组，对比普通战斗和打首领时的输出。再试着逐颗移除辅助，看哪颗最不能拆，给出伤害和耗蓝依据。',
'我有5个普通天赋点，不洗点也不换装。给我一条偏伤害、一条偏生存的路线，比较两条路线的同一技能DPS和有效生命。伤害不能比当前低，你会选哪条？']
questions.push('两枚戒指只能留一枚，这次火抗优先，分别告诉我保留哪件火抗更高、要牺牲多少有效生命。','再升3级，在物理单次承伤上限和有效生命都不低于现在的前提下，怎么加点提高伤害？请验证两项约束。')
const work=process.env.SP_OUTPUT
mkdirSync(work,{recursive:true})
const fixture=readFileSync('scripts/spec/fixtures/stormweaver.xml','utf8')
const tree=JSON.parse(readFileSync('public/data/tree-web-1_0.json','utf8'))
const {parseEquipmentXml}=await import(pathToFileURL(resolve('dist-electron/src/engine/equipment.js')).href)
const tasks=JSON.parse(process.env.SP_TASKS)
async function one(task){
 const [version,runtime,round,num]=task.split('-'),text=questions[Number(num)-1]
 const path=resolve(work,task+'.json')
 if(existsSync(path))return
 let xml=version==='original'?fixture:fixture.replace(/<Build\b[^>]*>/,s=>s.replace(/level="\d+"/,'level="95"')).replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>')
 if(num==='6')xml=xml.replaceAll('name="Ring 1"','name="swap-rings"').replaceAll('name="Ring 2"','name="Ring 1"').replaceAll('name="swap-rings"','name="Ring 2"')
 const build={xml,name:'fixture',revision:1,configOverrides:{},weaponSet:1}
 const eq=parseEquipmentXml(xml),set=eq.itemSets.find(x=>x.id===eq.activeItemSetId)||eq.itemSets[0]
 build.slots=set.slots.filter(s=>s.active&&!s.name.endsWith(' Swap')&&eq.itemsById[s.itemId]).map(s=>({name:s.name,itemId:s.itemId,itemSetId:set.id,raw:eq.itemsById[s.itemId].raw,itemName:eq.itemsById[s.itemId].name}))
 const allocated=new Set(xml.match(/<Spec\b[^>]*\bnodes="([^"]*)"/)?.[1].split(','))
 build.nodes=version==='original'?[]:Object.values(tree.nodes).filter(n=>n.name).map(n=>({id:String(n.id),name:n.name,englishName:n.name,allocated:allocated.has(String(n.id))}))
 const child=spawn(resolve('native/bin/win32-x64/luajit.exe'),[resolve('native/pob-lua-runner.lua'),resolve('public/pob-lua'),resolve('public/superpoe-lua')],{cwd:resolve('public/pob-lua'),windowsHide:true})
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 let seq=0
 async function request(type,payload){
  child.stdin.write(JSON.stringify({type,id:++seq,payload})+'\n')
  const r=JSON.parse((await lines.next()).value)
  assert.equal(r.id,seq)
  return r.data
 }
 const calculate=q=>request('calculate',q)
 const workflow={tree:async v=>{if(v!=='1_0')throw Error('tree unavailable');return tree},rankSkills:async(xml,groupIds,configOverrides,calcMode)=>(await request('rankSkills',{xml,groupIds,configOverrides,calcMode})).data,realm:()=> 'global',listEquipment:()=>[],equipment:{calculate}}
 const row={task,text,model:id,snapshot:sha(xml),host:sha([original,readFileSync(resolve('dist-electron/electron/agent/agentRuntime.js'),'utf8')]),requests:[],events:[]}
 let start=Date.now()
 const save=()=>{row.ms=Date.now()-start;writeFileSync(path,JSON.stringify(row,(k,v)=>['xml','localRaw','raw','code','image','dataUrl'].includes(k)?undefined:v,2))}
 try{
  assert.equal(JSON.parse((await lines.next()).value).type,'ready')
  start=Date.now()
  const signal=AbortSignal.timeout(100000)
  signal.addEventListener('abort',()=>{if(!child.killed)child.kill()},{once:true})
  const complete=async(req,s)=>{
    if(row.requests.length>=12)throw Error('limit')
    const step={ms:Date.now()-start,prompt:sha(req.messages[0]),schema:sha(req.tools||[]),names:req.tools?.map(t=>t.function.name)}
    row.requests.push(step)
    row.events=req.messages.filter(m=>m.role==='tool').map(m=>{try{return JSON.parse(m.content)}catch{return {error:"non_json"}}})
    save()
    try{
     const reply=process.env.SP_MOCK?(row.requests.length===1?{role:'assistant',tool_calls:[{id:'t1',type:'function',function:{name:'inspect_build_health',arguments:'{}'}}]}:{role:'assistant',content:'done'}):await globalThis.spModel.complete(req,s)
     step.calls=reply.tool_calls?.map(c=>c.function);save();return reply
    }catch(e){row.providerError=e.reason||e.name;throw e}
  }
  const result=await host.runAgentLoop({provider:{complete},question:{text,build,policy:{mode:'auto',online:false,library:false,goal:'balanced',budget:0,currency:'divine',history:true}},language:'zh-rCN',workflow,signal,calculate,publishStage:()=>{},history:[]},runtime==='pi'?drive:undefined)
  row.status=signal.aborted?'timeout':result.status;row.reason=result.reason;row.answer=result.text;row.trace=result.trace
  row.evidence={analysis:result.analysis,metrics:result.metrics,comparisons:result.comparisons,plans:result.project?.plans,growth:result.project?.growth}
  assert.equal(row.snapshot,sha(build.xml))
 }catch(e){row.status='error';row.reason=e.name}
 finally{child.kill();save();console.log(task,row.status,row.reason,row.providerError,row.ms,row.requests.length)}
 if(['auth','network','request-rejected','endpoint-not-found'].includes(row.providerError))throw Error('provider unavailable')
}
await Promise.all(tasks.map(async list=>{for(const task of list)await one(task)}))
