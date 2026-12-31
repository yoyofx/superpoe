// Run after build:electron:main. Real sidecar, no model or user data.
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { AgentService } from '../dist-electron/electron/agent/agentService.js'
import { deflateSync } from 'node:zlib'
import { createLab, skillChoices, revise } from '../dist-electron/src/agent/core/lab.js'
import { getPowerStatValue } from '../dist-electron/src/engine/calculationMetrics.js'
import { createAgentBuildTools } from '../dist-electron/electron/agent/agentBuildTools.js'
import { createTrialQueue } from '../dist-electron/electron/agent/trialQueue.js'
import { damageSearchWeights } from '../dist-electron/electron/buildTradeQuery.js'
import { offerQuery } from '../dist-electron/electron/agent/officialOffers.js'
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
import { runAgentLoop } from '../dist-electron/electron/agent/agentLoop.js'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
journey: try {
  assert.equal(JSON.parse((await lines.next()).value).type, 'ready')
  const xml = fixture.replace(
    /<Tree[^>]*>[\s\S]*?<\/Tree>/,
    '<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>',
  )
  const choices = skillChoices(xml, 1)
  const ranked = await request('rankSkills', { xml, groupIds: choices.map((c) => c.id) })
  const group = ranked.data.filter((g) => g.valid && g.dps > 0).sort((a, b) => b.dps - a.dps)[0]?.groupId
  assert.ok(group)
  const build = {
    xml,
    configOverrides: {},
    weaponSet: 1,
    revision: 0,
    name: '临时构筑',
    damageBasis: 'group:' + group,
    slots: [
      {
        name: 'Boots',
        itemId: '11',
        itemSetId: xml.match(/<Items[^>]*activeItemSet="(\d+)/)?.[1] || '1',
        raw: 'existing',
        itemName: 'Sekhema Sandals',
      },
    ],
  }
  const tree = JSON.parse(readFileSync('public/data/tree-web-1_0.json', 'utf8'))
  const calculate = (q) => request('calculate', q)
  const ehps=[]
  for(const cfg of [{characterOnly:false},{characterOnly:false,skillGroupId:group}]){
    const before=await calculate({xml,calcMode:'COMBAT',configOverrides:{},...cfg})
    ehps.push(getPowerStatValue(before.data,'TotalEHP'))
  }
  assert.ok(ehps[0]>0)
  assert.equal(ehps[0],ehps[1])
  const offers = [15, 35].map((n, i) => ({
    id: 'test' + i,
    amount: 20 + i * 30,
    currency: 'divine',
    raw:
      'Rarity: RARE\n' +
      (i ? 'Dusk Stride' : 'Sun Step') +
      '\nSekhema Sandals\nItem Level: 81\nImplicits: 0\n+' +
      n +
      '% to Chaos Resistance\n+' +
      (30 + i * 15) +
      ' to Intelligence',
  }))
  let offline = false
  const workflow = {
    tree: async () => tree,
    realm: () => 'global',
    listEquipment: () => [],
    equipment: { calculate, normalize: (raw) => request('normalizeItem', { raw }) },
    searchOffers: async (_, filters) => {
      assert.deepEqual(filters.targets, ['ChaosResist'])
      if (offline) throw Error('403')
      return { league: '场景验证', total: 2, url: 'https://example.invalid', fetched: 2, offers }
    },
  }
  const tasks = []
  if(process.argv.includes('--optimizer')){
    const {searchLoadout}=await import('../dist-electron/electron/agent/loadoutSearch.js')
    const {projectTools}=await import('../dist-electron/electron/agent/projectTools.js')
    const {createAgentToolRegistry}=await import('../dist-electron/src/agent/core/toolRegistry.js')
    const {applyTrialSteps}=await import('../dist-electron/src/agent/core/trialSteps.js')
    const {parseSkillsXml}=await import('../dist-electron/src/engine/skills.js')
    const selected=parseSkillsXml(xml).groups.find(g=>g.gems.some(gem=>gem.skillId==='FirestormPlayer'))
    assert.ok(selected)
    build.damageBasis='group:'+selected.id
    build.xml=xml.replace(/(<Item id="11">[\s\S]*?)(?=\s*<(?:ModRange|\/Item)>?)/,'$1\n+200 to all Attributes\n')
    const all=['Ring 1','Ring 2']
    for(const slot of all){
      const id=xml.match(new RegExp('<Slot [^>]*itemId="(\\d+)" name="'+slot+'"'))[1]
      build.slots.push({...build.slots[0],name:slot,itemId:id})
    }
    const signal=new AbortController().signal
    const project={plans:[],assets:[],slides:[]}
    const tools=createAgentToolRegistry(projectTools(build,calculate,workflow.tree,signal,project,()=>{}))
    let count=0
    const trial=await searchLoadout(build,{...workflow,equipment:{...workflow.equipment,calculate},searchOffers:async()=>({
      league:'test',url:'https://example.invalid/rings',total:3,fetched:3,
      offers:[6,8,16].map((amount,i)=>({id:String(i),currency:'divine',amount,
        raw:'Rarity: RARE\nTest Circle\nGold Ring\nItem Level: 80\nImplicits: 0\n'+(90+i)+'% increased Spell Damage\n+60 to maximum Life\n+300 to all Attributes\n+500 to Spirit'}))
    })},signal,{slots:all,maxPrice:20,currency:'divine',basis:'current',preserve:[]},()=>++count<=2,plans=>{
      for(const p of plans){p.target='revision-'+(project.plans.length+1);project.plans.push(p)}
    })
    console.log('joint',trial.error,trial.tested,trial.rejected,trial.upgrades?.map(p=>p.cost))
    assert.equal(trial.tested,2)
    assert.equal(trial.upgrades[0].cost,14)
    const check=await tools.invoke('optimize_build',JSON.stringify({parentHandle:'revision-1',budget:2,supports:true,objective:'SkillDPS',groupId:selected.id}))
    console.log('revisions',check.error,check.tested,check.supportTrials,check.plans?.length)
    assert.ok(check.plans.length&&check.supportTrials>0)
    const p=project.plans.find(x=>x.target===check.plans[0].handle)
    const trialXml=applyTrialSteps(build,p.steps,tree,new Map()).xml
    const result=await calculate({xml:trialXml,skillGroupId:selected.id,configOverrides:{},characterOnly:false,calcMode:'COMBAT'})
    assert.equal(result.data.SkillDetails.totalDps,p.after.SkillDPS)
    const next=createAgentToolRegistry(projectTools(build,calculate,workflow.tree,signal,{plans:[],assets:[],slides:[]},()=>{},new Map(),undefined,undefined,[p]))
    const replay=await next.invoke('compare_plan_revisions',JSON.stringify({groupId:selected.id,revisionHandles:['previous-1']}))
    assert.equal(replay.result[0].changes.find(m=>m.key==='SkillDPS').after,p.after.SkillDPS)
    assert.equal((await next.invoke('compare_plan_revisions',JSON.stringify({groupId:selected.id,revisionHandles:['previous-2']}))).error,'unknown_revision')
    const exported=await next.invoke('export_build_code',JSON.stringify({parentHandle:'previous-1',groupId:selected.id}))
    assert.equal(exported.dps,p.after.SkillDPS)
    assert.equal(exported.code,undefined,'Model output must not contain the build code')
    const {modelMarket}=await import('../dist-electron/electron/agent/modelMarket.js')
    // Start from the verified damage pair. Trade a little spell damage for life.
    const baseline=applyTrialSteps(build,project.plans[0].steps,tree,new Map()).xml
    const defend=async(maxLoss)=>{
      let queries=0
      const market=modelMarket({...build,xml:baseline},{...workflow,preferences:{online:true},searchOffers:async(_,query)=>{
        if(!queries++)assert.equal(query.terms[0].id,'explicit.stat_2891184298')
        return {league:'test',url:'https://example.invalid/rings',total:2,fetched:2,
          offers:[6,8].map((amount,i)=>({id:'life'+i,currency:'divine',amount,
            raw:'Rarity: RARE\nLife Circle\nGold Ring\nItem Level: 80\nImplicits: 0\n'+(85+i)+'% increased Spell Damage\n+160 to maximum Life\n+300 to all Attributes\n+500 to Spirit'}))}
      }},'20D',signal,()=>{},()=>{})
      const args={slots:all,maxPrice:20,currency:'divine',objective:'Life',maxLoss,filters:[{slotName:all[0],terms:[{name:'施法速度',min:0}]}]}
      assert.equal((await market.invoke('optimize_loadout',{...args,maxPrice:21})).error,'outside_budget')
      assert.equal((await market.invoke('optimize_loadout',{...args,maxLoss:-1})).error,'invalid_arguments')
      assert.equal(queries,0)
      const answer=await market.invoke('optimize_loadout',args)
      assert.equal(queries,2)
      return answer
    }
    const allowed=await defend(5)
    console.log('defence',allowed.state,allowed.rejected,allowed.upgrades?.[0]?.changes.filter(c=>['Life','SkillDPS'].includes(c.key)))
    assert.equal(allowed.state,'combined_verified')
    const loss=allowed.upgrades[0].changes.find(c=>c.key==='SkillDPS').relativePercent
    assert.ok(loss<0&&loss>=-5)
    const strict=await defend(0)
    assert.equal(strict.rejected.SkillDPS,2)
    assert.equal(strict.upgrades.length,0)
    const raw=xml.match(/<Item id="14">([\s\S]*?)<ModRange/)[1].trim()
    const probe=modelMarket({...build,slots:[...build.slots,{...build.slots[0],name:'Weapon 2',itemId:'14',raw}]},
      {...workflow,preferences:{online:false}},'',signal,()=>{})
    assert.deepEqual(probe.tools.map(t=>t.function.name),['probe_modifier'])
    const item={slotName:'Weapon 2',basis:'current',name:'Gain 71% of Damage as Extra Fire Damage'}
    const removed=await probe.invoke('probe_modifier',item)
    assert.ok(removed.metric?.delta<0,JSON.stringify(removed))
    assert.equal((await probe.invoke('probe_modifier',{...item,name:'Gain 98% of Damage as Extra Fire Damage'})).error,'explicit_modifier_not_found')
    console.log('offline modifier',removed.metric.before,removed.metric.after)
    const {supportCatalog}=await import('../dist-electron/electron/agent/supportOptions.js')
    const catalog=supportCatalog(resolve('public/data/skill-catalog.json'))
    const swaps=createAgentToolRegistry(projectTools(build,calculate,workflow.tree,signal,project,()=>{},new Map(),undefined,undefined,undefined,catalog))
    const args={parentHandle:'revision-1',budget:0,supports:true,objective:'SkillDPS',groupId:selected.id}
    const pair=[{index:2,skill:'Controlled Destruction'},{index:3,skill:'Spell Echo'}]
    const swapped=await swaps.invoke('optimize_build',JSON.stringify({...args,supportOptions:[pair]}))
    console.log('support swaps',swapped.error,swapped.invalid,swapped.plans?.length)
    assert.equal(swapped.plans?.[0]?.gems.length,2)
    assert.equal((await swaps.invoke('optimize_build',JSON.stringify({...args,supportOptions:[[{index:1,skill:'Spell Echo'}]]}))).error,'invalid_support_options')
    console.log('rechecked',p.after.SkillDPS)
    break journey
  }
  async function run(text, tool, priorDraft) {
    const result = await runAgentLoop({
      modelDriven:process.argv.includes("--model-market"),
      question: {
        text,
        build,
        policy: {
          online: true,
          mode: 'auto',
          history: !!priorDraft,
          library: false,
          budget: 0,
          currency: 'divine',
          goal: 'balanced',
        },
      },
      language: 'zh-rCN',
      history: [],
      signal: new AbortController().signal,
      publishStage: () => {},
      workflow: {...workflow,priorDraft},
      calculate,
      provider: {
        complete: async ({ messages }) => {
          const output = messages.filter((m) => m.role === 'tool').at(-1)
          if (Array.isArray(tool)) {
            const action = tool[messages.filter(m=>m.role==='tool').length]
            if (action) {
              const [name,args] = action(output && JSON.parse(output.content))
              return {role:'assistant',content:null,tool_calls:[{id:'call-'+name+'-'+messages.length,type:'function',function:{name,arguments:JSON.stringify(args)}}]}
            }
          }
          if (!output && typeof tool==='string')
            return {
              role: 'assistant',
              content: null,
              tool_calls: [{ id: 'test', type: 'function', function: { name: tool, arguments: '{}' } }],
            }
          console.log(text, output?.content?.slice(0, 165))
          return { role: 'assistant', content: '以下是本次 PoB 试算结果。当前 [[metric:TotalEHP]]。' }
        },
      },
    })
    tasks.push({ question: text, id: String(tasks.length), result })
    return result
  }
  if(process.argv.includes('--amulet')){
    const {resumeShopping}=await import('../dist-electron/src/agent/core/conversation.js')
    // The isolated fixture has no passive tree. Supply its missing attributes on the boots.
    build.xml=xml.replace(/(<Item id="11">[\s\S]*?)(?=\s*<(?:ModRange|\/Item)>?)/,'$1\n+200 to all Attributes\n').replace(/<Skill\s[^>]*>[\s\S]*?<\/Skill>/g,s=>s.includes('FirestormPlayer')?s.replace('includeInFullDPS="nil"','includeInFullDPS="true"'):s.replace('enabled="true"','enabled="false"'))
    const raw=xml.match(/<Item id="6">([\s\S]*?)<ModRange/)[1].trim()
    build.slots.push({...build.slots[0],raw,name:'Amulet',itemId:'6',itemName:'old amulet'})
    build.contextId='test'
    delete build.damageBasis
    workflow.rankSkills=async(xml,groupIds,configOverrides)=>(await request('rankSkills',{xml,groupIds,configOverrides})).data
    let searches=0
    const bands=[]
    let interrupt=false
    workflow.searchOffers=async (_,f)=>{
      searches++
      assert.equal(f.category,'accessory.amulet')
      assert.equal(f.maxPrice,500)
      assert.equal(f.currency,'divine')
      if(interrupt&&searches===2)throw Error('429')
      if(searches===1) assert.ok(f.terms.some(t=>t.id==='explicit.stat_124131830'))
      if((f.spirit||process.argv.includes('--model-market')) && !interrupt && f.floor===250) return {league:'test',total:2,url:'https://example.invalid/filtered',fetched:2,offers:[
        {amount:1,currency:'divine',id:'cheap',raw:'Rarity: NORMAL\nGold Amulet'},
        {amount:340,currency:'divine',id:'spirit',raw:'Rarity: RARE\nVictory Charm\nSolar Amulet\nItem Level: 81\nImplicits: 1\n+15 to Spirit\n+46 to Spirit\n+3 to Level of all Spell Skills\n48% increased Spell Damage\n18% increased Cast Speed'}
      ]}
      if(f.floor)bands.push(f.floor)
      if(f.floor===250)return {league:'test',total:1,url:'https://example.invalid/upper',fetched:1,offers:[
        {amount:375,currency:'divine',id:'premium',raw:'Rarity: RARE\nSolar Charm\nGold Amulet\nItem Level: 81\nImplicits: 0\n+3 to Level of all Spell Skills\n48% increased Spell Damage\n18% increased Cast Speed'}
      ]}
      if(f.floor>10)return {league:'test',total:0,url:'https://example.invalid',fetched:0,offers:[]}
      const items=[30,100].map((n,i)=>({amount:10+i,currency:'divine',id:'a'+i,raw:'Rarity: RARE\nTrial Charm\nGold Amulet\nItem Level: 81\nImplicits: 0\n'+n+'% increased Spell Damage'}))
      return {league:'test',total:2,url:'https://example.invalid',fetched:2,offers:items}
    }
    if(process.argv.includes('--model-market')&&process.argv.includes('--wand')){
      const wand=xml.match(/<Item id="2">([\s\S]*?)<ModRange/)[1].trim()
      const marketSnapshot=[]
      if (process.argv.includes('--audit')) {
        const engine={generateTradeQuery:({options,...input})=>request('generateTradeQuery',{...input,...options})}
        workflow.damageWeights=input=>damageSearchWeights(engine,input)
        const active=skillChoices(build.xml,1).find(c=>c.full)
        assert.ok(active)
        const groupWeights=await workflow.damageWeights({xml:build.xml,slotName:'Weapon 1',skillGroupId:active.id})
        assert.ok(groupWeights.length>0)
        console.log('Skill group weights',active.id,groupWeights.length)
      }
      build.slots.push({...build.slots[0],raw:wand,name:'Weapon 1',itemId:'2',itemName:'Siphoning Wand'})
      const queries=[]
      workflow.searchOffers=async (_,f)=>{
        queries.push(f)
        if(process.argv.includes('--granular')&&queries.length===1)return {league:'test',total:2,url:'https://example.invalid/initial',fetched:2,offers:[
          {amount:2,currency:'divine',id:'ignored',raw:'Rarity: NORMAL\nSiphoning Wand'},
          {amount:220,currency:'divine',id:'value',raw:'Rarity: RARE\nDawn Call\nSiphoning Wand\nItem Level: 81\nImplicits: 0\n+4 to Level of all Spell Skills\n72% increased Spell Damage\n21% increased Cast Speed'}]}
        if(queries.length===1)return {league:'test',total:0,url:'https://example.invalid/empty',fetched:0,offers:[]}
        return {league:'test',total:1,url:'https://example.invalid/wand',fetched:1,offers:[
          {amount:440,currency:'divine',id:'wand',raw:'Rarity: RARE\nVictory Call\nSiphoning Wand\nItem Level: 81\nImplicits: 0\n+5 to Level of all Spell Skills\n96% increased Spell Damage\n25% increased Cast Speed'}
        ]}
      }
      const goal={slotName:'Weapon 1',currency:'divine',maxPrice:500,minPrice:0,basis:'full',objective:'damage',targets:[],constraints:[],terms:[{name:'法术等级',min:4},{name:'法术伤害',min:40},{name:'施法速度',min:20}]}
      if(process.argv.includes('--granular')){
        const searchFixture=workflow.searchOffers
        workflow.searchOffers=async (...args)=>{
          const response=await searchFixture(...args)
          marketSnapshot.push(...response.offers)
          return response
        }
        const search={slotName:'Weapon 1',currency:'divine',maxPrice:500}
        const result=await run('500D内升级法杖，看看最高 Full DPS 和性价比',[
          ()=>['inspect_equipped_item',{slotName:'Weapon 1'}],
          ()=>['probe_modifier',{slotName:'Weapon 1',basis:'full',name:'法术等级'}],
          probe=>{assert.ok(probe.metric.delta<0);return ['search_market',{...search,...(process.argv.includes('--audit')?{sort:'damage',basis:'full'}:{terms:goal.terms})}]},
          page=>{assert.equal(page.assessed,0);return ['fetch_listings',{refs:page.listings.map(l=>l.ref)}]},
          details=>{assert.equal(details.items[1].price,220);return ['simulate_equipment',{refs:['L2'],objective:'damage',basis:'full'}]},
          trial=>{assert.equal(trial.items[0].id,'L2');return ['search_market',{...search,minPrice:300,...(process.argv.includes('--audit')?{sort:'damage',basis:'full'}:{})}]},
          page=>['simulate_equipment',{refs:[page.listings[0].ref]}],
          trial=>{assert.equal(trial.items[0].id,'L3');return ['compare_results',{refs:['L2','L3'],metric:'value',preferredRef:'L2'}]},
          ...(process.argv.includes('--ui')?[comparison=>{
            assert.deepEqual(comparison._ui.MarketListing,['offers'])
            assert.deepEqual(comparison._ui.EquipmentCard,['gear'])
            return ['render_ui',{blocks:[{type:'MarketListing',evidence:['offers']},{type:'EquipmentCard',evidence:['gear']}]}]
          }]:[]),
        ])
        console.log(result.trace,result.offers?.rounds,result.text)
        assert.equal(result.trace.attempts.length,process.argv.includes('--ui')?9:8)
        if(process.argv.includes('--ui'))assert.deepEqual(result.ui.map(b=>b.type),['MarketListing','EquipmentCard'])
        assert.ok(result.trace.attempts.every(a=>a.ok))
        assert.equal(queries.length,2)
        assert.equal(result.offers.fetched,3)
        assert.deepEqual(result.offers.rounds.map(r=>r.assessed),[1,1])
        assert.equal(result.trace.observations.find(r=>r.tool==='probe_modifier').ok,true)
        assert.deepEqual(result.offers.candidates.map(c=>c.id),['value','wand'])
        assert.equal(result.offers.recommendedId,'wand')
        assert.equal(result.offers.preferredId,'value')
        if(process.argv.includes('--audit')){
          for(const filters of queries){
            const body=offerQuery(filters)
            assert.deepEqual(body.sort,{'statgroup.0':'desc'})
            assert.equal(body.query.stats[0].type,'weight')
            assert.ok(body.query.stats[0].filters.length>0)
            assert.deepEqual(body.query.filters.type_filters.filters,{category:{option:'weapon.wand'}})
            assert.equal(body.query.filters.trade_filters.filters.price.max,500)
            assert.equal(body.query.filters.trade_filters.filters.price.option,'divine')
          }
          const recalc=async xml=>getPowerStatValue((await calculate({
            xml,calcMode:'COMBAT',configOverrides:{},characterOnly:false,
          })).data,'FullDPS')
          const baseline=await recalc(build.xml)
          const reference=[]
          for(const {id,raw,amount,currency} of marketSnapshot){
            const replaced=build.xml.replace(/<Item id="2">[\s\S]*?<\/Item>/,()=>'<Item id="2">\n'+raw+'\n</Item>')
            assert.notEqual(replaced,build.xml)
            reference.push({id,amount,currency,after:await recalc(replaced)})
          }
          const {recommendedId,preferredId,candidates}=result.offers
          console.log('AUDIT '+JSON.stringify({baseline,reference,queries,recommendedId,preferredId,
            candidates:candidates.map(({id,price,metrics})=>({id,price,metric:metrics.find(m=>m.key==='FullDPS')}))}))
        }
        break journey
      }
      const result=await run('那帮我看看法杖吧 看看 500d 内 有没有可以提价 DPS的',[
        ()=>['inspect_equipped_item',{slotName:'Weapon 1'}],
        ()=>['search_official_offers',{...goal,minGain:1,targets:['FireResist','ColdResist','LightningResist','ChaosResist'],constraints:['excludePrevious','keepEhp','keepElementalResists','keepSpirit']}],
        rejected=>{assert.equal(rejected.error,'ungrounded_constraints');assert.equal(queries.length,0);return ['search_official_offers',goal]},
        first=>{assert.equal(first.assessed,0);return ['search_official_offers',{minPrice:0,terms:[]}]}
      ])
      console.log(result.text,queries,result.trace)
      assert.equal(queries.length,2)
      assert.equal(offerQuery(queries[0]).query.stats[0].filters.length,3)
      assert.deepEqual(offerQuery(queries[1]).query.stats,[{type:'and',filters:[]}])
      assert.equal(queries[1].category,'weapon.wand')
      assert.equal(queries[1].maxPrice,500)
      assert.equal(queries[0].category,'weapon.wand')
      assert.equal(queries[0].maxPrice,500)
      assert.equal(result.offers.recommendedId,'wand')
      assert.ok(result.offers.candidates[0].metrics.some(m=>m.key==='FullDPS'&&m.delta>0))
      break journey
    }
    if(process.argv.includes('--model-market')){
      const args={slotName:'Amulet',maxPrice:500,currency:'divine',objective:'damage',basis:'full',targets:[],constraints:['keepSpirit'],evidence:{keepSpirit:'精魂不能掉'},minPrice:317,terms:[{name:'法术等级',min:3}]}
      const result=await run('帮我找一条 500D 以内，Full DPS 提升最高的项链，精魂不能掉。',[
        ()=>{assert.equal(searches,0);return ['inspect_equipped_item',{slotName:'Amulet'}]},
        gear=>{assert.ok(gear.slots[0].baseType);return ['search_official_offers',args]},
        first=>{assert.equal(first.assessed,0,JSON.stringify(first));return ['search_official_offers',{minPrice:250,terms:args.terms}]}
      ])
      console.log(result.text,result.offers?.rounds,result.trace)
      assert.equal(searches,2)
      assert.deepEqual(result.offers.rounds.map(r=>r.floor),[317,250])
      assert.equal(result.offers.recommendedId,'spirit')
      const best=result.offers.candidates.find(c=>c.id==='spirit')
      assert.equal(best.price,340)
      assert.ok(best.metrics.some(m=>m.key==='FullDPS'&&m.delta>0))
      assert.ok(best.metrics.some(m=>m.key==='Spirit'&&m.delta>=0))
      assert.ok(result.sources.some(s=>s.url==='https://example.invalid/filtered'))
      break journey
    }
    const history=['那有没有500d 以内的项链推荐','是输出','再试','再试下，现在网络好了'].map(question=>({question,build,result:{status:'answered'}}))
    const query=resumeShopping(history,build,'再试')
    const result=await run(query)
    console.log(query,result.autoSkill,result.text,result.offers?.candidates.map(c=>[c.reasons,c.metrics[0],c.metrics.find(m=>m.key==="SpiritUnreserved")]))
    assert.equal(searches,4)
    assert.deepEqual(bands,[250,100,25,5])
    assert.ok(result.autoSkill)
    assert.equal(result.offers?.assessed,3)
    assert.ok(result.offers.preferDamage)
    assert.match(result.text,/输出提升最高.*375 神圣/)
    assert.equal(result.offers.recommendedId,'premium')
    assert.match(result.text,/每单位通货提升最高.*11 神圣/)
    searches=0
    const full=await run('我已经设置 full dps了，帮我看500d 以内 提升 dps最高的项链')
    console.log(full.text)
    assert.equal(full.offers?.goal?.basis,'full')
    assert.equal(full.offers?.candidates[0]?.metrics[0]?.key,'FullDPS')
    assert.ok(full.offers?.probes.length)
    assert.equal(full.offers.recommendedId,'premium')
    searches=0
    const screenshot=await run('帮我找一条 500D 以内，Full DPS 提升最高的项链，精魂不能掉。')
    console.log(screenshot.text)
    assert.equal(screenshot.offers?.goal?.basis,'full')
    assert.equal(screenshot.offers?.keepDamage,false)
    assert.equal(screenshot.offers?.rounds.length,4)
    assert.equal(screenshot.offers?.recommendedId,'spirit')
    assert.ok(screenshot.offers.candidates.every(c=>c.price>1))
    searches=0
    interrupt=true
    const partial=await run('按 Full DPS，500d 以内项链输出优先，精魂不能掉')
    assert.equal(searches,2)
    assert.match(partial.text,/限流/)
    assert.equal(partial.offers.assessed,1)
    assert.ok(partial.offers.candidates[0].reasons.includes('精魂下降'))
    assert.equal(partial.offers.recommendedId,undefined)
    console.log(partial.text)
    workflow.priorOffers=full.offers
    interrupt=false
    searches=0
    const refresh=await run('按 Full DPS，500d 以内项链输出优先，换一批')
    assert.equal(refresh.offers?.assessed,0)
    assert.equal(refresh.offers?.recommendedId,undefined)
    console.log('refresh excludes previous listings')
    break journey
  }
  if(process.argv.includes('--rings')){
    const savedSearch=workflow.searchOffers
    build.slots.push(...['Ring 1','Ring 2'].map((name,i)=>({...build.slots[0],name,itemId:i?'12':'8',itemName:'old ring'})))
    const rings=[6,8,16].map((amount,i)=>({amount,currency:'divine',id:'r'+i,raw:'Rarity: RARE\nTrial Ring\nRuby Ring\nItem Level: 81\nImplicits: 0\n+'+(28+i)+' to Intelligence\n+'+(12+i)+'% to Fire Resistance'}))
    workflow.searchOffers=async (_,f)=>{assert.equal(f.category,'accessory.ring');return { league:'test',total:3,url:'https://example.invalid',fetched:3,offers:rings }}
    const q='20 神圣以内，帮我换两件装备，优先提高伤害，三抗不能掉。'
    const pair=await run(q)
    console.log(pair.text,pair.offers?.error)
    assert.match(pair.text,/联合试算 2 次，成功 2 次/)
    const one=await run(q+'；本轮仅左右戒试穿')
    console.log(one.text)
    assert.match(one.text,/联合试算 6 次，成功 6 次/)
    workflow.priorOffers=pair.offers
    const stale=await run(q+'；本轮首件下架，重新搜索')
    assert.ok(stale.offers?.candidates.length===2&&!stale.offers.candidates.some(c=>c.id===(pair.offers.recommendedId||'r0')))
    console.log('excluded stale',stale.text)
    workflow.searchOffers=savedSearch
    delete workflow.priorOffers
    build.slots.splice(1)
  }
  const shop = '预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？'
  const a = await run(shop)
  console.log(a.offers?.candidates.map((c) => [c.name, c.verdict, c.metrics.map((m) => [m.key, m.delta].join('='))]))
  assert.equal(a.offers?.assessed, 2)
  assert.ok(a.offers.candidates.every((c) => c.metrics.some((m) => m.key === 'ChaosResist' && m.delta > 0)))
  const b = await run('还有 3 点天赋，怎么提高生存？')
  assert.ok(b.project?.plans.length)
  assert.equal(b.metrics.find(m=>m.metric==='TotalEHP')?.value,ehps[0])
  assert.ok(b.project.plans.every((p) => p.path.length <= 3 && p.after.TotalEHP - p.before.TotalEHP === p.score))
  console.log(
    'routes',
    b.project.plans.map((p) => [p.path, p.score]),
  )
  offline = true
  assert.equal((await run(shop)).offers.error, 'trade_login_required')
  assert.ok((await run('战斗和无增益差多少？', 'compare_combat_scenarios')).project.charts.length)
  assert.ok((await run('生成装备截图')).project.assets.length)
  const draft = await run('生成装备截图并做成两页讲解 PPT', [
    null,
    image=>['compose_build_story',{sections:[
      {title:'看懂装备',body:'以当前构筑鞋子为例。',assetHandle:image.handle},
      {title:'换鞋检查',body:'复核伤害变化。'},
    ]}],
    story=>['compose_build_deck',{storyHandle:story.handle}],
  ])
  assert.equal(draft.project.slides.length,2)
  const edited = await run('第二页再加上抗性提醒', [()=>['revise_build_slide',{handle:'previous-draft',id:'2',body:'复核伤害变化，同时检查冰抗和电抗。'}]],draft.project.slides)
  assert.equal(edited.project.slides[0].image.kind,'equipment')
  assert.match(edited.project.slides[1].body,/冰抗/)
  assert.doesNotMatch(draft.project.slides[1].body,/冰抗/)
  const sample=tasks.slice()
  const illustrated=await run('把我的生存短板做成一份带装备图的讲解 PPT，写清计算依据。')
  assert.equal(illustrated.project?.slides.length,3)
  assert.equal(illustrated.project?.slides[0].image?.kind,'equipment')
  const empty=await run('给我一张当前天赋全图，说明哪些节点已分配。')
  assert.ok(empty.project.assets.length&&empty.text.includes('没有已分配'))
  const growth=await run('规划到 100 级，优先伤害，不要把额外奖励当作已有点数。')
  assert.equal(growth.project?.growth?.steps.length,2)
  const readonly=await run('临时预览三点天赋的收益，不要写回原构筑。')
  assert.ok(readonly.project?.plans.length)
  const earlier=await run('我现在能规划到 95 级吗？')
  assert.match(earlier.text,/98 级.*低于/)
  assert.ok(!earlier.project?.plans.length)
  const scenarios=await run('战斗和无增益的有效生命差多少？')
  assert.ok(scenarios.text.includes('691.83')&&!scenarios.text.includes('[[metric'))
  const defence=await run('只看防御，按有效生命比较可验证的词缀投入。')
  assert.ok(defence.project?.charts?.some(c=>c.title.includes('词缀试算')&&c.rows.length>=2))
  const compare=await run('我的 Spark 和 Firestorm 哪个伤害高？说明比较口径。')
  assert.match(compare.text,/2\.22/)
  const spell=await run('多 1% 法术伤害对当前技能有多大提升？')
  assert.ok(spell.project?.charts?.some(c=>c.title.includes('词缀试算')&&c.rows.length===1))
  delete build.damageBasis
  workflow.rankSkills=async()=>ranked.data
  const suggested=await run('帮我识别主技能')
  assert.ok(suggested.skillTrials.length>1)
  const chosen=suggested.skillTrials.find(s=>s.selected)
  assert.ok(chosen.dps>0)
  build.damageBasis='group:'+chosen.groupId
  offline=false
  const confirmedOffers=await run(shop)
  assert.ok(confirmedOffers.offers.candidates[0].metrics.some(m=>m.key==='SkillDPS'&&m.before>0))
  const confirmedRoute=await run('还有 3 点天赋，怎么提高伤害？')
  assert.equal(confirmedRoute.project.plans[0].groupId,chosen.groupId)
  assert.equal(confirmedRoute.project.plans[0].before.SkillDPS,confirmedOffers.offers.candidates[0].metrics.find(m=>m.key==='SkillDPS').before)
  const health=await run('检查生存，为什么总被秒？')
  assert.equal(health.metrics.find(m=>m.metric==='TotalEHP')?.value,ehps[0])
  const damage=await run('列出当前的技能伤害和 Full DPS')
  assert.ok(damage.project.charts.some(c=>c.title.includes('未确认')))
  assert.ok(!damage.project.charts.some(c=>c.title==='完整 DPS'))
  build.xml=revise(xml,{targets:b.project.plans[0].path,budget:3},tree).xml
  const refund=await run('退回两点天赋，尽量保生存')
  assert.ok(refund.project?.plans.length)
  const best=refund.project.plans[0]
  assert.deepEqual(best.refunds,b.project.plans[0].path.slice(-2).reverse())
  assert.equal(best.before.TotalEHP,b.project.plans[0].after.TotalEHP)
  assert.ok(best.after.TotalEHP>0)
  build.xml=xml
  if (process.argv[2])
    writeFileSync(
      join(process.argv[2], 'journeys.json'),
      JSON.stringify({ tasks:sample, code: deflateSync(xml).toString('base64url') }),
    )
} finally {
  clearTimeout(timeout)
  child.kill()
}
