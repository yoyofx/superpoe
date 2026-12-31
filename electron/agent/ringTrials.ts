import type { AgentBuildSnapshot, OfferReport } from '../../src/types/agent.js'
import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import { PobBuildObject } from '../../src/engine/pobBuildObject.js'
import { getPowerStatValue } from '../../src/engine/calculationMetrics.js'

export async function ringTrials(build:AgentBuildSnapshot, report:OfferReport, calculate:CharacterCalculation, signal:AbortSignal, single:boolean){
 const slots=['Ring 1','Ring 2'].map(name=>build.slots?.find(s=>s.name===name))
 if(!slots[0]||!slots[1])return '双戒槽位缺失，不能验证。'
 const group=build.damageBasis?.startsWith('group:')?build.damageBasis.slice(6):undefined
 async function read(xml:string){
   signal.throwIfAborted()
   const result=await calculate({xml,characterOnly:false,calcMode:'COMBAT',configOverrides:build.configOverrides,skillGroupId:group})
   signal.throwIfAborted()
   const r=result.data
   if(!result.success||!r)return
   const dps=group?(r.SkillDetails?.groupId===group?r.SkillDetails.totalDps:null):build.damageBasis==='full'?(r.FullSkillDPS?.some(s=>s.dps>0)?r.FullDPS:null):getPowerStatValue(r,'TotalDPS')
   if(!dps||!Number.isFinite(dps))return
   return {dps,res:[r.FireResist,r.ColdResist,r.LightningResist],total:[r.FireResistTotal,r.ColdResistTotal,r.LightningResistTotal],ehp:getPowerStatValue(r,'TotalEHP'),level:Number(xml.match(/<Build\b[^>]*\blevel="(\d+)"/)?.[1]||r.CharacterLevel),valid:(r.ReqLevel??0)<=r.CharacterLevel&&(['Str','Dex','Int'] as const).every(k=>r[k]>=(r[('Req'+k) as 'ReqStr'|'ReqDex'|'ReqInt']??Infinity))&&(r.SpiritUnreserved??0)>=0}
 }
 const base=await read(build.xml)
 if(!base)return '缺少可核实的伤害基准，未推荐换装。'
 const rows=[]
 const choices=report.candidates.map((v,i)=>({...v,label:'ABC'[i]})).filter(v=>v.localRaw)
 let attempts=0
 for(const a of [undefined,...choices])for(const b of [undefined,...choices]){
   if(single?!!a===!!b:!a||!b||a.id===b.id)continue
   const cost=(a?.price||0)+(b?.price||0)
   if(cost>report.maxPrice)continue
   const obj=PobBuildObject.fromXml(build.xml)
   try{
     attempts++
     for(const [i,item] of [a,b].entries())if(item?.localRaw)obj.apply({type:'replace-equipment-slot-raw',itemSetId:slots[i]!.itemSetId,slotName:slots[i]!.name,raw:item.localRaw})
     const r=await read(obj.toXml())
     if(!r)continue
     const wearable=r.valid&&[a,b].every(item=>!item||item.requiredLevel!=null&&item.requiredLevel<=r.level)
     const ok=wearable&&r.res.every((v,i)=>v>=base.res[i])&&r.dps>=base.dps
     const label='左'+(a?.label||'原装')+' / 右'+(b?.label||'原装')
     const overflow=r.total.map((v,i)=>Number.isFinite(v)?v-r.res[i]:'?')
     rows.push({ok,cost,dps:r.dps,first:a?.id||b?.id,line:label+' · '+cost+' '+report.currency+' · 余 '+Number((report.maxPrice-cost).toFixed(3))+' · DPS '+Math.round(r.dps)+' · EHP '+(r.ehp==null?'未知':Math.round(r.ehp))+' · 火冰电 '+r.res.join('/')+'% · 溢出 '+overflow.join('/')+'%'+(!wearable?' · 穿戴或精魂未通过':!ok?' · 降抗或降伤':'')})
   }catch{signal.throwIfAborted()}finally{obj.dispose()}
 }
 rows.sort((a,b)=>Number(b.ok)-Number(a.ok)||b.dps-a.dps||a.cost-b.cost)
 report.recommendedId=rows.find(r=>r.ok)?.first
 const original=slots.map((s,i)=>(i?'右':'左')+'戒 '+s!.itemName+' · '+s!.raw.split(/\r?\n/).filter(line=>/to (?:[\w ]+Resistance|Strength|Intelligence|Dexterity|maximum Life)|Resistance is|to all Attributes/i.test(line)).slice(0,6).join('，')).join('\n')
 return [rows[0]?.ok?'优先 '+rows[0].line:'本次样本无已验证的达标组合，保留原装。',report.realm+' · '+report.league+' · '+report.fetchedAt+'。仅核对挂牌快照，未购买。',original, '基线 DPS '+Math.round(base.dps)+'，火冰电 '+base.res.join('/')+'%。双戒限定搜索，预算 '+report.maxPrice+' '+report.currency+'，联合试算 '+attempts+' 次，成功 '+rows.length+' 次。下方单件卡片仅为左戒试穿。',...rows.slice(rows[0]?.ok?1:0).map(r=>r.line)].join('\n')
}
