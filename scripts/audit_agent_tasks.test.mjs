import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {auditWand,assess} from './audit_agent_tasks.mjs'

const load=name=>JSON.parse(readFileSync('docs/ai-agent/task-audit/'+name+'.json','utf8'))
test('real Lua replay passes but empty live batch cannot pass',()=>{
  assert.ok(auditWand(load('results').replay).every(c=>c.ok))
  assert.equal(assess({cases:[]},'.').filter(c=>!c.ok).length,21)
})
for(const [label,change] of Object.entries({
  noSearch:w=>w.queries=[],
  inherited:w=>w.queries[0].targets=['FireResist'],
  budget:w=>w.queries[1].maxPrice=600,
  falsePrice:w=>w.candidates[0].price=1,
  fakeGain:w=>w.candidates[1].metric.delta+=1,
  wrongBasis:w=>w.candidates[1].metric.key='AverageHit',
  missedUpgrade:w=>w.reference[0].after=20000,
  wrongValue:w=>w.preferredId='wand',
  noTrial:w=>w.candidates=[]
})){
  test(label,()=>{const w=load('results').replay;change(w);assert.ok(auditWand(w).some(c=>!c.ok))})
}
test('review, market and evidence gates',t=>{
  const dir=mkdtempSync(join(tmpdir(),'agent-gate-'))
  const path=join(dir,'log.json')
  t.after(()=>{unlinkSync(path);rmdirSync(dir)})
  const logs=[500,200].map((maxPrice,i)=>({turn:i+2,maxPrice,category:'weapon.wand',currency:'divine',status:200,searchId:'test',sort:'statgroup.0:desc',weightCount:3,inheritedAffixes:[]}))
  writeFileSync(path,JSON.stringify(logs))
  const s=load('batch.template').cases.find(s=>s.id==='D01')
  Object.assign(s,{session:'fixture',critical:false,blocked:false,buildRef:'bd',liveMarket:'log.json'})
  for(const turn of s.turns){
    turn.answer='fixture'
    turn.manualHelp=false
    for(const key of ['calls','verification','history','outcome','screenshot'])turn[key]={pass:true,note:'test',path:'log.json'}
  }
  const batch={cases:[s],build:'a',model:'m',pob:'b',date:'d',runner:'a',reviewer:'b',mode:'electron-live'}
  const ok=()=>assess(batch,dir).find(s=>s.id==='D01').ok
  assert.equal(ok(),true)
  for(const key of ['critical','blocked']){s[key]=true;assert.equal(ok(),false);s[key]=false}
  batch.reviewer='a';assert.equal(ok(),false);batch.reviewer='b'
  s.turns[1].outcome.path='missing';assert.equal(ok(),false);s.turns[1].outcome.path='log.json'
  logs[1].maxPrice=500;writeFileSync(path,JSON.stringify(logs));assert.equal(ok(),false)
})
