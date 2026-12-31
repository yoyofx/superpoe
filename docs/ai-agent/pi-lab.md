# Pi 隔离实验复现

[调研结论](pi-runtime-study.md)。从项目根目录执行。需要 Windows 本地 LuaJIT、项目依赖、Node.js 24 和已构建的主进程。若缺 dist-electron，先运行 `npm.cmd run build:electron:main`。以下命令将依赖安装到新建的临时目录。实验只使用公开样例和固定模型消息，不访问真实集市。两边的求解器有时间限制，若机器负载造成不同候选，保留失败结果并重新检查。

```powershell
$d=(New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("sp-pilab-"+[guid]::NewGuid()))).FullName
npm.cmd install --prefix "$d" --no-audit --no-fund --ignore-scripts @earendil-works/pi-agent-core@1.12.0 @earendil-works/pi-ai@1.12.0 @earendil-works/pi-coding-agent@1.12.0
if ($LASTEXITCODE -ne 0) { throw 'Pi installation failed' }
$doc=Get-Content docs/ai-agent/pi-lab.md -Raw -Encoding utf8
[regex]::Match($doc,'(?s)```javascript\r?\n(.*?)\r?\n```').Groups[1].Value | Set-Content "$d/repro.mjs" -Encoding utf8
node "$d/repro.mjs"
```

## 上游测试

使用 Pi 源码提交 `6549fef836a13f6e9e8a073761c809616e5dd19a` 解压到实验目录，在该目录安装 vitest@4.1.12 后运行以下命令。联网摘要测试在没有对应提供商凭据时跳过。

```powershell
npx.cmd vitest run packages/agent/test/agent-loop.test.ts packages/agent/test/agent.test.ts packages/coding-agent/test/skills.test.ts packages/coding-agent/test/sdk-skills.test.ts packages/coding-agent/test/agent-session-retry.test.ts packages/coding-agent/test/compaction.test.ts
```

## 本地适配验证脚本

```javascript
// Run after build:electron:main. Real sidecar, no model or user data.
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import {runAgentLoop as piLoop} from '@earendil-works/pi-agent-core'
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {loadSkillsFromDir} from '@earendil-works/pi-coding-agent'
import {mkdirSync} from 'node:fs'
import {fileURLToPath,pathToFileURL} from 'node:url'
const {createAgentTools} = await import(pathToFileURL(resolve("dist-electron/electron/agent/agentTools.js")).href)
const root=fileURLToPath(new URL('.',import.meta.url))
const dir='src/agent/core/skills'
const load=dir=>loadSkillsFromDir({dir:resolve(dir),source:'project'})
const orig=load(dir)
const map=new Map()
for(const section of readFileSync(dir+'/SKILL.md','utf8').split(/^## /m).slice(1)){
 const [key,...body]=section.trim().split(/\r?\n/)
 const name=key.replaceAll('_','-'), folder=root+'cards/'+name
 mkdirSync(folder,{recursive:true})
 const content=body.join('\n').trim()
 map.set(name,content)
 writeFileSync(folder+'/SKILL.md','---\nname: '+name+'\ndescription: '+JSON.stringify(content.split('\n')[0])+'\n---\n'+content)
}
const converted=load(root+'cards')
console.log('skills orig,converted,warnings',orig.skills.length,converted.skills.length,converted.diagnostics.length)
assert.equal(converted.skills.length,12)
const user=content=>({role:'user',content,timestamp:Date.now()})
const model={id:'mock',name:'mock',api:'openai-completions',provider:'offline',baseUrl:'https://example.invalid',input:['text'],contextWindow:16000,maxTokens:2000}
const tool=(name,args)=>({type:'toolCall',name,arguments:args})
async function run(tools,schedule,hooks={}){
 let turns=0
 const messages=await piLoop([user('probe')],{systemPrompt:'local',messages:[],tools},{model,convertToLlm:m=>m,toolExecution:'sequential',...hooks},()=>{},AbortSignal.timeout(90000),()=>{
 const stream=createAssistantMessageEventStream(), batch=schedule[turns++]||[]
 assert.ok(turns<=schedule.length+1)
 const msg={role:'assistant',content:batch.length?batch.map((t,i)=>({...t,id:turns+'-'+i})):[{type:'text',text:'done'}],stopReason:batch.length?'toolUse':'stop',timestamp:Date.now(),model:model.id,api:model.api,provider:model.provider,usage:{input:1,output:1,totalTokens:2}}
 queueMicrotask(()=>stream.push({type:'done',reason:msg.stopReason,message:msg}))
 return stream})
 const results=messages.filter(m=>m.role==='toolResult')
 console.log('turns',turns,results.map(m=>[m.toolName,m.isError,m.content[0]?.text?.slice(0,85)]))
 return results
}
const result=x=>({content:[{type:'text',text:JSON.stringify(x)}],details:{}})
const reader={name:'read_skill',description:'Builtins only',parameters:{type:'object',properties:{key:{type:'string',enum:converted.skills.map(x=>x.name)}},required:['key']},execute:async(_,a)=>result(map.get(a.key))}
const rr=await run([reader],[[tool('read_skill',{key:'skill-passives'}),tool('read_skill',{key:'../other'})]])
assert.deepEqual(rr.map(m=>m.isError),[false,true])
const search={name:'search_market',description:'offline',parameters:{type:'object',properties:{maxPrice:{type:'number'}},required:['maxPrice']},execute:async()=>{calls++;return result({error:'rate_limited'})}}
let calls=0, ceiling=500
const sequence=[[tool('search_market',{maxPrice:500})],[tool('search_market',{maxPrice:500})],[tool('search_market',{maxPrice:200})]]
await run([search],sequence)
console.log('core calls',calls); assert.equal(calls,3)
calls=0
await run([search],sequence,{afterToolCall:()=>({isError:true}),finishTurn:({toolResults})=>toolResults.some(r=>r.isError)?{action:'end'}:undefined})
console.log('with finishTurn',calls);assert.equal(calls,1)
const prices=[]
const steering=await run([{...search,execute:async(_,a)=>{prices.push(a.maxPrice);return result({ok:true})}}],sequence,{
getSteeringMessages:async()=>prices.length===1&&ceiling===500?(ceiling=200,[user('改成200D')]):[],
beforeToolCall:({args})=>args.maxPrice>ceiling?{block:true,reason:'outside_budget'}:undefined})
console.log('executed prices',prices);assert.deepEqual(prices,[500,200])

const fixture = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
const folder = process.platform === 'darwin' ? 'darwin-arm64' : process.platform + '-' + process.arch
const child = spawn(
  resolve('native/bin', folder, process.platform === 'win32' ? 'luajit.exe' : 'luajit'),
  [resolve('native/pob-lua-runner.lua'), resolve('public/pob-lua'), resolve('public/superpoe-lua')],
  { cwd: resolve('public/pob-lua'), windowsHide: true },
)
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const timeout = setTimeout(() => child.kill(), 300000)
let id = 0
async function request(type, payload) {
  child.stdin.write(JSON.stringify({ type, id: ++id, payload }) + '\n')
  const reply = JSON.parse((await lines.next()).value)
  assert.equal(reply.id, id)
  assert.equal(reply.data.success, true, String(reply.data.error).slice(0, 240))
  return reply.data
}
const { runAgentLoop } = await import(pathToFileURL(resolve("dist-electron/electron/agent/agentLoop.js")).href)
import { writeFileSync } from 'node:fs'
journey: try {
  assert.equal(JSON.parse((await lines.next()).value).type, 'ready')
  const xml = fixture.replace(
    /<Tree[^>]*>[\s\S]*?<\/Tree>/,
    '<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>',
  )
const build={xml,name:'fixture',revision:1,configOverrides:{},weaponSet:1}
const signal=AbortSignal.timeout(120000),calculate=q=>request('calculate',q)
const tree=JSON.parse(readFileSync('public/data/tree-web-1_0.json','utf8'))
const workflow={tree:async()=>tree,rankSkills:async(xml,groupIds,configOverrides)=>(await request('rankSkills',{xml,groupIds,configOverrides})).data,realm:()=> 'global',listEquipment:()=>[]}
const question={text:'再升五级怎么点天赋',build,policy:{mode:'auto',online:false,library:false,goal:'balanced',budget:0,currency:'divine',history:true}}
const input={question,build,language:'zh-rCN',workflow,signal,calculate,publishStage:()=>{},history:[]}
const registry=createAgentTools(input)
const schema=registry.schemas.find(s=>s.function.name==='plan_passives').function
const adapter={...schema,execute:async(_,args)=>result(await registry.invoke(schema.name,JSON.stringify(args)))}
const args={objective:'SkillDPS',budget:5,scope:'near'}
await run([reader,adapter],[[tool('read_skill',{key:'skill-passives'})],[tool(schema.name,args)]])
const summary=r=>r.project?.plans.map(p=>[p.groupId,p.path,p.before.SkillDPS,p.after.SkillDPS])
const a=summary(registry.evidence());console.log('PI',a)
let sent=false
const normal=await runAgentLoop({...input,provider:{async complete({tools}){
if(!tools)return {role:'assistant',content:'[]'}
if(sent)return {role:'assistant',content:'done'}
sent=true
return {role:'assistant',content:null,tool_calls:[{id:'case',type:'function',function:{name:schema.name,arguments:JSON.stringify(args)}}]}
}}})
const b=summary(normal);console.log('current',b)
assert.ok(a?.length);assert.deepEqual(a,b)
}finally{clearTimeout(timeout);child.kill()}
```
