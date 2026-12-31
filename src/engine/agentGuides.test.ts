import {expect,it,vi} from 'vitest'
import {readFileSync} from 'node:fs'
import {createGuideReader,guideTopics} from '../../electron/agent/analysisGuides'
import {invalidField} from '../../electron/agent/toolCatalog'
import {runAgentLoop} from '../../electron/agent/agentLoop'

const read=(topics:string[],includeExamples=true)=>createGuideReader()(JSON.stringify({topics,includeExamples}))

it('restricts local reads and deduplicates only within a turn',()=>{
  const first=createGuideReader()
  const topic='analysis/boss-dps'
  const raw=JSON.stringify({topics:[topic]})
  for(const bad of ['{}','{', '{"topics":[]}',JSON.stringify({topics:[topic,topic]}),
    JSON.stringify({topics:['../../package.json']}),JSON.stringify({topics:guideTopics.slice(0,4)})])
    expect(first(bad)).toHaveProperty('error','invalid_arguments')
  expect(first(raw).guides).toHaveLength(2)
  expect(first(raw)).toEqual({alreadyRead:[topic,'examples/boss-dps']})
  expect(read([topic],false).guides).toHaveLength(1)
  expect(read([topic]).guides).toHaveLength(2)
  for(const id of guideTopics){
    const result=read([id])
    expect(result.unavailable,id).toEqual([])
    expect(result.guides,id).toHaveLength(id.startsWith('analysis/')?2:1)
  }
  expect(guideTopics).toHaveLength(49)
  const limited=createGuideReader()
  for(let i=0;i<6;i++)expect(limited(JSON.stringify({topics:[guideTopics[i]]})).guides).toHaveLength(2)
  expect(limited(JSON.stringify({topics:[guideTopics[6]]}))).toHaveProperty('error','guide_limit')
  expect(JSON.parse(readFileSync('package.json','utf8')).build.files).toContain('src/agent/core/skills/**/*.md')
})

it('validates every example against the live tool definitions and keeps examples out of the first prompt',async()=>{
  vi.stubEnv('SUPERPOE_AGENT_DYNAMIC','0')
  try{
    const complete=vi.fn().mockResolvedValueOnce({role:'assistant',content:null,tool_calls:[{
      type:'function',id:'guide1',function:{name:'read_guide',arguments:JSON.stringify({topics:['analysis/boss-dps','mechanics/triggers']})}
    }]}).mockResolvedValueOnce({role:'assistant',content:'done'})
    const calculate=vi.fn()
    const slots=['Gloves','Helmet','Amulet','Ring 1','Ring 2'].map((name,i)=>({name,raw:'Rarity: NORMAL',itemSetId:'1',itemId:String(i+1),itemName:name}))
    await runAgentLoop({
      question:{text:'分析首领战。',build:{slots,xml:'<PathOfBuilding2><Build/></PathOfBuilding2>',name:'guide',revision:1,configOverrides:{},weaponSet:1},
        policy:{mode:'auto',goal:'balanced',budget:0,currency:'divine',online:true,library:true,history:true}},
      language:'zh-rCN',provider:{complete},calculate,signal:new AbortController().signal,history:[],publishStage:()=>{},
      workflow:{realm:()=> 'global',tree:vi.fn(),readCatalog:vi.fn(),searchOffers:vi.fn(),listEquipment:vi.fn(),
        equipment:{calculate,normalize:vi.fn(),compare:vi.fn()}}
    })
    const initial=complete.mock.calls[0][0]
    expect(initial.messages[0].content).not.toContain('nonBossDps=20000')
    const receipt=complete.mock.calls[1][0].messages.find((m:{role:string})=>m.role==='tool')
    expect(receipt.content).toContain('nonBossDps=20000')
    expect(receipt.content).toContain('mechanics/triggers')
    expect(calculate).not.toHaveBeenCalled()
    for(const id of guideTopics.filter(t=>t.startsWith('analysis/'))){
      const example=read([id]).guides![1].content
      const name=example.match(/关键调用 `([a-z_]+)`/)![1]
      const args=JSON.parse(example.split('```json')[1].split('```')[0])
      const schema=initial.tools.find((t:{function:{name:string}})=>t.function.name===name)?.function.parameters
      expect(schema,id).toBeDefined()
      expect(invalidField(schema,args),id).toBeUndefined()
    }
  }finally{vi.unstubAllEnvs()}
})

it('teaches the difference between a build baseline and a damage basis in loaded guides',()=>{
  const content=read(['verification/calculation','analysis/dual-routes']).guides!.map(g=>g.content).join(' ')
  expect(content).toContain('baselineHandle')
  expect(content).toContain('basisHandle')
  expect(content).toContain('revisionHandles')
  expect(content).toContain('compare_plan_revisions')
})
