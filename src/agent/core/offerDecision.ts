import type { OfferReport } from '../../types/agent.js'
import {resists,type Resist} from './conversation.js'
type Candidate=OfferReport['candidates'][number]
export const value=(item:Candidate,key:string)=>item.metrics.find(m=>m.key===key)?.after
const damage = (c:Candidate) => c.metrics.find(m=>m.key.endsWith('DPS') && m.before>0 && m.after>0)
export function rankOffers(o:OfferReport){
  const score=(c:Candidate)=>o.targets.reduce((sum,key)=>sum+(c.metrics.find(m=>m.key===key)?.delta??0),0)
  return o.candidates.map((c,index)=>({c,index})).filter(({c})=>c.verdict==='pass' && (!o.preferDamage || (damage(c)?.delta??0)>0))
    .sort(({c:a},{c:b})=>(o.preferDamage?damage(b)!.delta-damage(a)!.delta:0)||(o.preferCheap?a.price-b.price:0)||score(b)-score(a)||(value(b,'TotalEHP')??-Infinity)-(value(a,'TotalEHP')??-Infinity)||a.price-b.price)
}
export function highlights(o:OfferReport){
  const pass=rankOffers(o).filter(x=>damage(x.c))
  const efficiency=(c:Candidate)=>damage(c)!.delta/c.price
  const stable=pass.filter(({c})=>['TotalEHP','ColdResist','LightningResist','FireResist','ChaosResist']
    .every(key=>c.metrics.some(m=>m.key===key&&m.delta>=0)))
  return {top:pass[0],value:pass.slice().sort((a,b)=>efficiency(b.c)-efficiency(a.c))[0],stable:stable[0]}
}
export function verifiedOfferAnswer(o:OfferReport,question=""){
  if(o.measurementOnly && o.candidates.length)
    return '已对 '+o.candidates.length+' 件挂牌完成本地试穿，筛选条件还未核实。下方仅展示实测变化，暂不推荐购买。'
  const n=(v:number)=>v.toLocaleString('zh-CN',{maximumFractionDigits:2})
  const currency=({divine:'神圣',exalted:'崇高',chaos:'混沌石'} as Record<string,string>)[o.currency]||o.currency
  const matches=rankOffers(o)
  const scope=/这两|这双|那两/.test(question)?'本轮按官方集市实时结果试穿了 '+(o.assessed??o.candidates.length)+' 件，无法确认就是你指的商品。':''
  if (o.preferDamage && !o.error && !o.ringSummary) {
    const display=(c:Candidate)=>String.fromCharCode(65+o.candidates.indexOf(c))+' · '+c.name
    const best = matches[0]?.c
    const hit = best && damage(best)
    const summary = best && hit
      ? '本次试穿中输出提升最高的是 **'+display(best)+'**（'+best.price+' '+currency+'）。'+
        (hit.key==='SkillDPS'?'技能':hit.key==='FullDPS'?'完整':'总')+' DPS '+n(hit.before)+' → '+n(hit.after)+'（+'+n(hit.delta)+'）。'
      : !o.fetched ? '本次没有取回可试穿的报价。'
      : !o.candidates.length ? '已取回报价，但没有完成可验证的试穿。'
      : !o.candidates.some(damage) ? '本次试穿缺少可比较的 DPS，暂不推荐。'
      : '本次没有确认符合条件且提升输出的候选。'
    const losses = best?.metrics.filter(m=>m.delta<0 && (m.key==='TotalEHP'||m.key==='Spirit'||m.key in resists))
      .map(m=>(m.key==='TotalEHP'?'有效生命':m.key==='Spirit'?'精魂':resists[m.key as Resist][0])+n(m.delta)+(m.key in resists?' 个百分点':''))
    const choices=highlights(o)
    const describe=(item:Candidate)=>'**'+display(item)+'**（'+item.price+' '+currency+'，DPS +'+n(damage(item)!.delta)+'）'
    const floor=Math.min(...(o.rounds||[]).map(r=>r.floor||0))
    const spirit=best?.metrics.find(m=>m.key==='Spirit')
    const reasons=Array.from(new Set(o.candidates.flatMap(c=>c.reasons))).slice(0,3)
    return [summary,
      o.goal?.keepSpirit&&spirit?'精魂 '+n(spirit.before)+' → '+n(spirit.after)+'，满足不下降要求。':'',
      !best&&reasons.length?'未通过的原因包括 '+reasons.join('、')+'。':'',
      choices.value&&choices.value.c!==best?'每单位通货提升最高的是 '+describe(choices.value.c)+'。':'',
      choices.stable&&choices.stable.c!==best?'兼顾生存可选 '+describe(choices.stable.c)+'，有效生命和四抗均未下降。':'',
      losses?.length?'代价为 '+losses.join('、')+'。':'',
      '官方集市 · '+o.league+' · '+(Number.isFinite(floor)&&floor>0?'本次搜索 '+n(floor)+'–':'上限 ')+o.maxPrice+' '+currency+'。'+(o.rounds?.length||1)+' 轮共取回 '+o.fetched+' 条，试穿 '+o.assessed+' 件，仅比较本次样本。',o.stop].filter(Boolean).join('\n')
  }
  const capped=o.alreadyCapped||o.targets.length>0&&o.targets.every(k=>o.candidates[0]?.metrics.some(m=>m.key==='Missing'+k&&m.before===0))
  if(capped||(!matches.length&&o.targets.length&&o.candidates.length&&!o.error)){
    const comparison=o.candidates.map(c=>{
      const rows=c.metrics.filter(m=>o.targets.includes(m.key)||m.key.endsWith('DPS')||m.key==='TotalEHP'||m.key in resists&&m.delta<0)
      const changes=rows.map(m=>{
        const unit=m.key in resists?'%':''
        const label=m.key in resists?resists[m.key as Resist][0]:m.key==='TotalEHP'?'有效生命':m.key==='SkillDPS'?'技能 DPS':m.key==='FullDPS'?'完整 DPS':'总 DPS'
        return label+' '+n(m.before)+unit+(m.delta===0?' 持平':' → '+n(m.after)+unit)
      })
      return '**'+c.name+'**（'+c.price+' '+currency+'）'+changes.join('，')+(c.verdict==='pass'?'。':'。'+c.reasons.join('，'))
    })
    return [capped?'目标抗性已经达到上限。只为补抗，建议保留原装备。':'本次试穿没有确认符合全部条件的候选。',scope,...comparison,
      '价格为商品挂牌价，本地试穿不花费通货。'+(capped?'面板抗性持平不能证明溢出抗性也相同。':''),
      matches.length>1&&matches.every(({c})=>(c.metrics.find(m=>m.key==='TotalEHP')?.delta??0)<0)?'达标候选都会降低有效生命。':'',
      '报价以查询时为准。'].filter(Boolean).join('\n')
  }
  const item=matches[0]?.c
  if(!item||!o.targets.length)return
  const dps=item.metrics.find(m=>m.key.endsWith('DPS'))
  const deltas=o.targets.map(k=>item.metrics.find(m=>m.key===k)).filter(m=>m!=null)
  const alternative=matches.map(v=>v.c).filter(c=>value(c,'TotalEHP')!=null).sort((a,b)=>value(b,'TotalEHP')!-value(a,'TotalEHP')!)[0]
  const caveat=item.metrics.filter(m=>m.delta<0&&(m.key in resists||m.key==='TotalEHP')).map(m=>(m.key==='TotalEHP'?'有效生命':resists[m.key as Resist][0])+n(m.delta)+(m.key==='TotalEHP'?'':' 个百分点'))
  return [
    scope,
    '按'+(o.preferCheap?'价格优先、同价比较目标抗性':'目标抗性提升优先、同收益比较有效生命')+'排序，本次试穿优先看 **'+item.name+'**（'+item.price+' '+currency+'）。',
    deltas.map(m=>resists[m.key as Resist][0]+' '+n(m.before)+'% → '+n(m.after)+'%').join('，')+'。',
    dps&&dps.before>0&&dps.after>0?(dps.key==='SkillDPS'?'技能 DPS':dps.key==='FullDPS'?'完整 DPS':'当前输出')+' '+n(dps.before)+' → '+n(dps.after)+'。':'未核实伤害变化。',
    caveat.length?'代价为 '+caveat.join('、')+'。':'',
    alternative&&value(item,'TotalEHP')!=null&&value(alternative,'TotalEHP')!>value(item,'TotalEHP')!?'若更看重生存，**'+alternative.name+'** 的有效生命为 '+n(value(alternative,'TotalEHP')!)+'，比首选高 '+n(value(alternative,'TotalEHP')!-value(item,'TotalEHP')!)+'。':'',
    '官方集市 · '+o.realm+' · '+o.league+' · '+o.fetchedAt+'。取回 '+o.fetched+' 件，完成试穿 '+o.assessed+' 件，其中 '+matches.length+' 件符合已核实条件。报价可能变化。'
  ].filter(Boolean).join('\n')
}
