// Run with node --experimental-strip-types. Isolated test fixture and native child, no user files.
import { Worker, parentPort } from 'node:worker_threads'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { platform, release, cpus } from 'node:os'
const stats=values=>{
 const sorted=[...values].sort((a,b)=>a-b)
 const pct=p=>Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(3))
 return {samples:sorted.length,median:pct(.5),p95:pct(.95)}
}
if(parentPort){
 const {extractKnowledge}=await import('../../src/knowledge/extract.ts')
 const {directoryReader,openInputs}=await import('./inputs.ts')
 parentPort.postMessage('ready')
 await once(parentPort,'message')
 const t=performance.now()
 const read=directoryReader()
 const input=await openInputs(read,'1_0')
 const snapshot=extractKnowledge(input)
 const full=performance.now()-t
 const queries=['Spark','感电','Gold Ring','火焰','ModItem:Strength1','召唤','电火花','Chaos Orb']
 const samples=[]
 for(let i=0;i<80;i++){
 const t=performance.now()
 snapshot.catalog.search(queries[i%queries.length])
 samples.push(performance.now()-t)
 }
 const old=await openInputs(read,'0_5')
 const start=performance.now()
 const changed=extractKnowledge(old,snapshot)
 const treeOnly=performance.now()-start
 const flag=new Int32Array((await import('node:worker_threads')).workerData)
 let rounds=1
 while(Atomics.load(flag,0)===0&&rounds<30){
 extractKnowledge(input)
 rounds++
 }
 parentPort.postMessage({rows:snapshot.rows.length,other:changed.rows.length,full,query:stats(samples),treeOnly,rounds})
}else{
 const xml=readFileSync('scripts/spec/fixtures/stormweaver.xml','utf8')
 const child=spawn(resolve('native/bin',process.platform==='darwin'?'darwin-arm64':process.platform+'-'+process.arch,process.platform==='win32'?'luajit.exe':'luajit'),[resolve('native/pob-lua-runner.lua'),resolve('public/pob-lua'),resolve('public/superpoe-lua')],{cwd:resolve('public/pob-lua'),windowsHide:true})
 const stream=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 let id=0,worker,peak=0
 const timer=setTimeout(()=>{child.kill();worker?.terminate()},120000)
 const memory=setInterval(()=>{peak=Math.max(peak,process.memoryUsage.rss())},25)
 async function trial(i){
 const raw=['Rarity: RARE','Difference Circle','Ruby Ring','Item Level: 82','Implicits: 0','+'+(30+i%3)+' to maximum Life','Fire Resistance is +44%'].join('\n')
 const started=performance.now()
 child.stdin.write(JSON.stringify({id:++id,type:'compareEquipment',payload:{contextKey:'knowledge-perf',context:{xml,buildRevision:1,activeItemSetId:'1',activeWeaponSet:1},candidate:{raw,source:'custom'},sourceSlotName:'Ring 1',slotOnlyTooltips:true,weightSpec:[{stat:'TotalEHP',weightMult:.5}]}})+'\n')
 const result=JSON.parse((await stream.next()).value)
 assert.equal(result.id,id)
 assert.ok(result.data.groups[0].changedStats.some(s=>s.key==='Life'))
 return performance.now()-started
 }
 async function batch(){
 const times=[]
 for(let i=0;i<24;i++)times.push(await trial(i))
 return stats(times)
 }
 try{
 assert.equal(JSON.parse((await stream.next()).value).type,'ready')
 await trial(0)
 const before=await batch()
 const flag=new Int32Array(new SharedArrayBuffer(4))
 worker=new Worker(new URL(import.meta.url),{workerData:flag.buffer})
 await once(worker,'message')
 const done=once(worker,'message')
 worker.postMessage('go')
 const during=await batch()
 Atomics.store(flag,0,1)
 const [index]=await done
 const after=await batch()
 console.log(JSON.stringify({os:platform()+' '+release(),cpu:cpus()[0].model,node:process.version,units:'ms',before,during,after,index,nodePeakMiB:Math.round(peak/1048576)},null,2))
 }finally{clearTimeout(timer);clearInterval(memory);child.kill();await worker?.terminate()}
}
