// Real PoB2 tools with the frozen public fixture. No provider, network or persistent settings.
import {readFileSync} from 'node:fs'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
import {createAgentTools} from '../dist-electron/electron/agent/agentTools.js'
const gold=JSON.parse(readFileSync('docs/ai-agent/five-baseline.json','utf8'))
const fixture=readFileSync('scripts/spec/fixtures/stormweaver.xml','utf8')
const tree=JSON.parse(readFileSync('public/data/tree-web-1_0.json','utf8'))
const {parseEquipmentXml}=await import(pathToFileURL(resolve('dist-electron/src/engine/equipment.js')).href)
for(const version of ['control','original']){
 const xml=version==='original'?fixture:fixture.replace(/<Build\b[^>]*>/,s=>s.replace(/level="\d+"/,'level="95"')).replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>')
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
 try{
  assert.equal(JSON.parse((await lines.next()).value).type,'ready')
  const signal=AbortSignal.timeout(120000)
  const reg=createAgentTools({build,workflow,calculate,language:'zh-rCN',publishStage(){},signal})
  const run=(name,args={})=>reg.invoke(name,JSON.stringify(args))
  const expected=gold[version]
  const ranked=await run('resolve_damage_basis',{scope:'highest'})
  const basis=ranked.autoBasis
  for(const g of expected.groups){
    if(g.dps===null)assert(basis.unavailable.includes(g.group),g.group)
    else if(g.dps===0)assert(basis.zero.includes(g.group),g.group)
    else assert(Math.abs(basis.ranking.find(x=>x.groupId===g.group).dps-g.dps)<0.001,g.group)
  }
  assert.equal(ranked.groupId,expected.selected)
  const modes=await run('compare_combat_scenarios')
  assert.equal(modes.scenarios[1].ehp,expected.combat.TotalEHP)
  const rings=await run('evaluate_equipment_removal',{slots:['Ring 2','Ring 1'],priority:'TotalEHP'})
  const study=await run('measure_contributions',{metric:'TotalEHP',kind:'slots',candidates:[['Ring 2'],['Ring 1']],pair:true})
  assert.equal(study.complete,true)
  for(const [i,row] of rings.retention.plans.entries())assert(Math.abs(study.rows[i].value-row.after.TotalEHP)<0.001)
  assert.equal(study.interaction,study.rows[2].loss-study.rows[0].loss-study.rows[1].loss)
  if(version==='control'){
    assert.equal(rings.retention.preferred,rings.retention.plans[1].id)
    assert.equal(modes.combatMinusUnbuffed[0].percentagePoints,31)
    const boss=await run('compare_supports',{groupId:expected.selected,experiment:'boss'})
    assert(Math.abs(boss.bossComparison.lossPercent-34.62)<0.02)
    const support=await run('compare_supports',{groupId:expected.selected,experiment:'remove_each'})
    const pair=await run('compare_supports',{groupId:expected.selected,pair:support.rows.slice(1,3).flatMap(x=>x.indices)})
    assert(Number.isFinite(pair.interaction))
    const test=await run('compare_plan_revisions',{revisionHandles:['base'],groupId:expected.selected,expectations:[{metric:'FireResist',direction:'atLeast',threshold:76},{metric:'SkillDPS',direction:'flat'}]})
    assert.deepEqual(test.result[0].checks.map(x=>x.status),['fail','pass'])
  }
  assert.equal(xml,build.xml)
  console.log(version,'matched',expected.groups.length,'groups; EHP interaction',study.interaction)
 }finally{child.kill()}
}
