// Development-only, isolated AgentService per question. No account history or library.
import type {AgentService} from './agentService.js'
import type {AgentTask} from '../../src/types/agent.js'
import {parseEquipmentXml} from '../../src/engine/equipment.js'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
export async function runProductEvaluation(create:(publish:ConstructorParameters<typeof AgentService>[1])=>AgentService,dir:string){
  const doc=await readFile('docs/ai-agent/evaluation/questions.md','utf8')
  const qs=[...doc.matchAll(/^(\d+)\. ([A-Z]\d\d) (.+)$/gm)]
  if(qs.length!==100||qs.some((q,i)=>+q[1]!==i+1))throw Error('invalid suite')
  const files=await readdir(dir)
  const xml=(await readFile('scripts/spec/fixtures/stormweaver.xml','utf8')).replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>')
  const eq=parseEquipmentXml(xml)!
  const set=eq.itemSets.find(s=>s.id===eq.activeItemSetId)||eq.itemSets[0]
  const slots=set.slots.filter(s=>/^Weapon [12]( Swap)?$/.test(s.name)?!s.name.endsWith(' Swap'):s.active).map(s=>{
    const item=eq.itemsById[s.itemId]
    return {name:s.name,itemId:s.itemId,itemSetId:set.id,itemName:item?.name||item?.baseType||'',raw:item?.raw||''}
  })
  const build={name:'Stormweaver',xml,slots,revision:0,weaponSet:1 as const,configOverrides:{}}
  const work=async(list:RegExpMatchArray[])=>{
    for(const [,id,spec,text] of list){
      const n=Number(id),file='answer-'+id+'.json'
      if(files.includes(file))continue
      const task=await new Promise<AgentTask>(resolve=>{
        const service=create(c=>{
          const t=c.tasks[0]
          if(t&&t.result.status!=='running')resolve(t)
        })
        service.ask({text,build:n<=20||n>=86&&n<=93?undefined:build,policy:{mode:'auto',online:n>=66&&n<=70,library:false,history:false,goal:'balanced',budget:0,currency:'divine'}},'zh-rCN')
      })
      const r=task.result
      const result=r.status==='answered'?{status:r.status,text:r.text,metrics:r.metrics,sources:r.sources.map(s=>s.title),autoSkill:r.autoSkill,charts:r.project?.charts,plans:r.project?.plans.map(({objective,path,refunds,before,after})=>({objective,path,refunds,before,after})),growth:r.project?.growth,slides:r.project?.slides,assets:r.project?.assets,offers:r.offers&&{error:r.offers.error,assessed:r.offers.assessed,candidates:r.offers.candidates.map(({name,verdict,price,metrics})=>({name,verdict,price,metrics}))}}:{status:r.status,reason:'reason' in r?r.reason:undefined}
      await writeFile(join(dir,file),JSON.stringify({n,spec,question:text,elapsed:(task.finishedAt||Date.now())-(task.startedAt||0),result},null,2),{flag:'wx'})
      console.info('[evaluation]',n,r.status)
    }
  }
  const subset=process.env.SUPERPOE_QUESTION_IDS?.split(',').map(Number)
  if(subset?.length){
    await work(qs.filter(q=>subset.includes(+q[1])))
    console.info('[evaluation] subset finished')
    return
  }
  const market=qs.slice(65,70)
  const others=qs.filter(q=>!market.includes(q))
  await Promise.all([work(market),...Array.from({length:3},(_,k)=>work(others.filter((_,i)=>i%3===k)))])
  console.info('[evaluation] finished')
}
