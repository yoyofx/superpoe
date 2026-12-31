import type { AgentPolicy, AgentTask, AgentBuildContext } from '../../types/agent.js'
export const slotsByName = {
  Boots: /鞋|靴|boots/i,
  Helmet: /头盔|头部|帽子|helmet/i,
  Gloves: /手套|gloves/i,
  'Body Armour': /胸甲|衣服|body armour/i,
  Belt: /腰带|belt/i,
  Amulet: /项链|护身符|amulet/i,
  'Ring 1': /左戒|戒指\s*1|ring 1/i,
  'Ring 2': /右戒|戒指\s*2|ring 2/i,
}
export const resists = {
  FireResist: ['火焰抗性', 'explicit.stat_3372524247'],
  ChaosResist: ['混沌抗性', 'explicit.stat_2923486259'],
  ColdResist: ['冰霜抗性', 'explicit.stat_4220027924'],
  LightningResist: ['闪电抗性', 'explicit.stat_1671376347'],
} as const
export type Resist = keyof typeof resists
export function resistTargets(t: string): Resist[] {
  const checks: Record<Resist, RegExp> = {
    ChaosResist: /混沌抗|混抗|chaos res/i,
    FireResist: /火焰?抗|fire res/i,
    ColdResist: /冰霜?抗|冷抗|cold res/i,
    LightningResist: /电抗|雷抗|lightning res/i,
  }
  return (Object.keys(checks) as Resist[]).filter((k) => checks[k].test(t))
}
export const excludesTrade = (t: string) =>
  /仓库|库存|不联网|不要联网|不搜|不要搜|别搜|不查|不要查|不买|假设|举例|离线|仅本地|offline only|my inventory/i.test(t)
export const tradeAmount = /(\d+(?:\.\d+)?)\s*(?:个)?(神圣|崇高|混沌石|divine|exalted|chaos orb|d(?![a-z0-9_]))/i
export const isShopping = (t: string) =>
  !excludesTrade(t) &&
  (tradeAmount.test(t) || /集市|交易市场|买鞋|买一|预算(?!\s*\d+\s*点)|budget/i.test(t))
export const ringRequest=(t:string)=> /换(?:两|2)件装备|双戒|两枚戒指|左右戒试穿/.test(t)&&!/鞋|手套|腰带|头盔|项链|胸甲|武器/.test(t)
export function shoppingArgs(t: string, p?: AgentPolicy) {
  if (!isShopping(t) || /国服|国际服|永久区|赛季|或者|还是|组合|总共/.test(t)) return
  const matches = ringRequest(t)?[['Ring 1']] : Object.entries(slotsByName).filter(([, r]) => r.test(t))
  if((t.match(new RegExp(tradeAmount.source,'gi'))?.length??0)>1)return
  const price = t.match(tradeAmount)
  const maxPrice = price ? Number(price[1]) : p?.budget
  if (!maxPrice || matches.length !== 1 || (!price && /\d/.test(t))) return
  const currency = price
    ? /^(神圣|divine|d)$/i.test(price[2])
      ? 'divine'
      : /崇高|exalted/i.test(price[2])
        ? 'exalted'
        : 'chaos'
    : p?.currency
  return { slotName: matches[0][0], currency, maxPrice, fire: resistTargets(t).includes('FireResist') }
}
const damageRule=/(?:可以|允许|接受|最多|至多)?(?:损失|掉|降低|下降|少)(?:伤害|输出|DPS)?\s*(\d+(?:\.\d+)?)\s*[%％]\s*(?:的)?(?:伤害|输出|DPS)?/i
const strictDamage=/(?:不能掉|不掉|不降(?:低)?|不减|不亏|保住|不损失|不影响|不下降)\s*(?:伤害|输出|DPS)|(?:伤害|输出|DPS)\s*(?:也)?(?:不能掉|不能降|不掉|不降|不减|不亏|不损失|不下降)|no dps loss/i
export function damageLimit(t:string){
  if(strictDamage.test(t))return 0
  const m=damageRule.exec(t)
  if(!m||!/伤害|输出|dps/i.test(m[0]))return
  const value=Number(m[1])
  if(value>=0&&value<=100)return value
}
export function hasExceededLoss(before:number,after:number,limit:number){
  return after*100+1e-8<before*(100-limit)
}
export function refineRoute(original:string, reply:string){
  const t=reply.replace(/[？?。！!呢]+$/,'')
  const points=original.match(/(\d+|[一二两三四五六七八九十])\s*(?:个)?点/)?.[0]
  if(!points||!/天赋|加点/.test(original)||/锁|保留|指定|排除|洗点|武器组|不要|不降|不掉/.test(original))return reply
  if(/^(?:那|再|改|换|走|换成|改成|优先|偏|更|要)*(?:稳|生存|防御|输出|伤害|护盾|生命)(?:一点|一些|优先|为主)?(?:的)?(?:路线|方案)?$/.test(t)){
    const objective=/输出|伤害/.test(t)?'输出':/护盾/.test(t)?'能量护盾':/生命/.test(t)?'生命':'生存'
    return '用 '+points+'天赋重新规划，优先提高'+objective
  }
  if(/^(?:现在|只有|那|改成|改为|还剩|剩下)*\s*\d+\s*点$/.test(t))return original.replace(points,t.match(/\d+\s*点/)![0])
  return reply
}
export function refundArgs(text:string,basis?:string){
  if(/锁|保留|排除|不掉|不降|不动|不要|不能|指定|至少|武器组|必须|只退|不洗|不退|再加|换成|改成|保持|保护/.test(text))return
  const match=text.match(/(?:退回|回收|退掉|退|洗掉|洗)\s*(\d+|[一二两三四五六七八九十])\s*(?:个)?点(?:天赋)?/)
  if(!match)return
  const refundCount=Number(match[1])||'零一二三四五六七八九十'.indexOf(match[1].replace('两','二'))
  if(refundCount<1||refundCount>10)return
  const objective=/伤害|输出|dps/i.test(text)?(basis==='full'?'FullDPS':basis?'SkillDPS':undefined):/护盾/.test(text)?'EnergyShield':/生命/.test(text)&&!text.includes('有效生命')?'Life':'TotalEHP'
  if(objective)return {refundCount,budget:0,objective}
}

export function requestedBasis(text:string,choices:{id:string;label:string;full:boolean}[]){
  if (asksFull(text)) return choices.some(c=>c.full)?'full' as const:'missing'
  const query=text.match(/(?:^|[，,。\s])(?:请|改|换)?(?:按|用|以)\s*(.{1,60}?)\s*(?:来算|作为主技能|作为伤害基准|为主技能|为基准|当主技能|计算伤害|算伤害|计算$)/i)?.[1]?.trim()
    ??text.match(/^(?:改|换)?(?:按|用|以)\s*(full\s*dps|完整\s*dps)(?:$|[，,。])/i)?.[1]
  if(!query)return
  if(/^(full|完整)\s*dps$/i.test(query))return choices.some(c=>c.full)?'full' as const:'missing'
  const found=[...new Map(choices.filter(c=>c.id===query||c.label.toLowerCase()===query.toLowerCase()).map(c=>[c.id,c])).values()]
  if(found.length===1)return ('group:'+found[0].id) as `group:${string}`
  if(found.length>1)return 'ambiguous'
  if(/主技能|伤害基准/.test(text))return 'missing'
}

export function growthArgs(text:string,xml:string,basis?:string){
  const match=text.match(/(?:规划到|升到|练到|成长到|到)\s*(\d{1,3})\s*级/)
  if(!match||/退点|洗点|锁定|指定|排除|武器组|不掉|不降|必点|装备/.test(text))return
  const targetLevel=Number(match[1])
  const from=Number(xml.match(/<Build\b[^>]*\blevel=["'](\d+)["']/)?.[1])
  if(!(from>0&&targetLevel>from&&targetLevel<=100))return
  const objective=passiveArgs('天赋 1 点 '+text,basis)?.objective
  if(!objective)return
  return {budget:targetLevel-from,targetLevel,objective}
}
// Only rewrite explicit refinements. A new goal or a negative instruction needs its own turn.
export function requestsMarketPage(text:string){
  return /(?:^|[，,。；;])(?:请|帮我)?打开(?:对应|该|这个)?(?:官方)?集市(?:搜索)?结果(?:就行)?[。！!]*$/.test(text.trim())&&!/别打开|不打开|不要|禁止|不用|无需|不必/.test(text)
}

export const asksFull = (t:string) => {
  if (/(?:不用|不要|没设置|取消|不按|不看)\s*(?:full|完整)\s*dps/i.test(t)) return false
  return /(?:设置|按|使用|用|以|改成|切到|开启|计入|勾选)(?:好了?|了|过)?\s*(?:full|完整)\s*dps/i.test(t)
    || (isShopping(t) && /(?:full|完整)\s*dps/i.test(t))
    || /(?:full|完整)\s*dps\s*(?:提升|提高|增加|优先|最高|最大化|更高)/i.test(t)
}
export const highestSkill = (t:string) => /(?:输出|伤害|dps)\s*最高的?(?:主)?技能|最高(?:输出|伤害|dps)的?技能/i.test(t)
export const keepSpirit = (t:string) => /精魂(?:要|需要)?(?:保留|不掉|不能掉|不能降|不降|不变)|保留(?:当前|原有)?精魂/.test(t)
export const wantsDamage = (text:string) => /(?:输出|伤害|DPS)\s*(?:向|优先|为主|提升|提高|增加|最高|最大化|更高|更好)|(?:提升|提高|增加)\s*(?:输出|伤害|DPS)|(?:优先(?:提高|提升)?|偏|最大化)(?:输出|伤害|DPS)/i.test(text)

export const damageUpgrade=(text:string,policy?:AgentPolicy)=>!ringRequest(text)&&(
  wantsDamage(text)||highestSkill(text)||asksFull(text)||
  (/更好|升级/.test(text)&&!/防御|生存|抗|生命|护盾/.test(text)&&policy?.goal!=='survival')||
  (policy?.goal==='damage'&&!/生存优先|优先生存|不掉伤害|不降伤害/.test(text))
)

// Replay only contiguous shopping turns, including older conversations without an offer card.
export function resumeShopping(tasks: AgentTask[], build: AgentBuildContext, reply: string) {
  let query = ''
  for (const t of tasks.slice(-6)) {
    if (!build.contextId || t.build?.contextId !== build.contextId || t.build.revision !== build.revision ||
        t.build.weaponSet !== build.weaponSet || t.hasEquipment || t.result.status !== 'answered') {
      query = ''
      continue
    }
    const line = t.result.offers?.goal?.query || t.question.split('\n')[0]
    const next = query ? refineShopping(query, line) : line
    query = shoppingArgs(next) ? next : ''
  }
  return query ? refineShopping(query, reply) : reply
}

export function refineShopping(original: string, reply: string) {
  const amount = new RegExp(tradeAmount.source, 'gi')
  const prices = original.match(amount)
  if (prices?.length !== 1 || excludesTrade(original)) return reply
  const change = reply.replace(/[？?。！!呢]+$/, '').replace(/^(?:那我?|我)?(?:预算)?(?:只剩|只有|降到|提高到|调整到|换成|换到|改到|改为|改成|最多|上限|只要|再看)?\s*/, '')
  if(excludesTrade(reply))return reply
  if (/^(?:更好(?:是指|指的是|指)|我要|我想要)?\s*(?:DPS|输出|伤害)\s*(?:更高|最高|提升|高一点)$/i.test(change))
    return wantsDamage(original) ? original : original+'，输出优先'
  if (highestSkill(change) && change.length<35 && !tradeAmount.test(change) && !Object.values(slotsByName).some(r=>r.test(change)))
    return original.replace(/(?:按|用|以)?\s*(?:full|完整)\s*dps/ig,'')+'，用输出最高的技能来对比'
  if (asksFull(change) && change.length<35 && !tradeAmount.test(change) && !Object.values(slotsByName).some(r=>r.test(change)))
    return original.replace(/用输出最高的技能来对比/g,'')+'，按 Full DPS，输出优先'
  if (/^(?:换成|改成)?(?:左|右)戒(?:指)?$/.test(change)&&/项链|护身符/.test(original))
    return original.replace(/项链|护身符/,change.slice(0,2))
  if(/^(?:生存|有效生命|EHP|三抗)(?:不能掉|不能降|不能下降|不掉|不降)$/i.test(change))return original+'，'+change
  if (keepSpirit(change) && change.length<18 && !tradeAmount.test(change)) return keepSpirit(original)?original:original+'，精魂不能掉'
  if (/^(?:换一批|再找找|再找一批|继续找|再搜搜)$/.test(change)) return original.includes('换一批')?original:original+'，换一批'
  if (/^\d+(?:\.\d+)?$/.test(change)&&/预算|提高到|降到|改到/.test(reply))
    return original.replace(amount,prices[0].replace(/[\d.]+/,change))
  if (/^(?:是|要|选|偏|优先|以)?(?:输出|伤害|DPS)(?:向|优先|为主)?$/i.test(change))
    return wantsDamage(original) ? original : original+'，输出优先'
  if (/^(?:再试|重试)(?:试|一下|下|一次)?(?:[，, ]*(?:现在)?网络好了)?$/.test(change)) return original
  if(ringRequest(original)&&!amount.test(reply)){
    const root=original.split('；本轮')[0]
    if(/戒指/.test(reply)&&/左/.test(reply)&&/右/.test(reply))return root+'；本轮仅左右戒试穿'
    if(/下架/.test(reply)&&/重新|重配/.test(reply))return root+'；本轮首件下架，重新搜索'+(requestsMarketPage(reply)?'，打开对应集市结果':'')
  }
  const clauses=change.split(/[，,。；;]\s*/).filter(Boolean)
  const tolerance=damageLimit(change)
  if(tolerance!==undefined&&clauses.every(s=>s.match(amount)?.[0]===s||/^(?:尽量省钱|优先便宜|不掉伤害|伤害不下降|保住伤害|不能掉伤害)$/.test(s)||s.match(damageRule)?.[0]===s)){
    const nextPrice=change.match(amount)?.[0]||prices[0]
    const base=original.replace(amount,nextPrice)
      .replace(damageRule,'').replace(/(?:又|且)?(?:不能掉|不掉|保住|不降低|不降)(?:伤害|输出|DPS)|(?:伤害|输出|DPS)不下降|尽量省钱/gi,'')
      .replace(/[，,。？?！!\s]+$/,'')
    return base+'，'+(tolerance?'允许掉 '+tolerance+'% 伤害':'不掉伤害')+'，尽量省钱'
  }
  if (change.match(amount)?.[0] === change) return original.replace(amount, change)
  if (/^(?:(?:按原条件)?重新搜(?:索)?|刷新报价|按原条件重试)$/.test(change)) return original
  const attribute = /混沌抗性?|混抗性?|火焰?抗性?|冰霜?抗性?|冷抗性?|闪?电抗性?|雷抗性?/g
  if (change.match(attribute)?.[0] === change && original.match(attribute)?.length === 1)
    return original.replace(attribute,change)
  const slot = Object.values(slotsByName).filter(re=>re.test(original))
  if (slot.length===1 && /^(?:手套|鞋子?|靴子?|头盔|胸甲|腰带|项链|左戒|右戒)$/.test(change))
    return original.replace(/这两双|哪双|一双/g,'').replace(/鞋子?|靴子?|手套|头盔|胸甲|腰带|项链|左戒|右戒/,change)
  return reply
}
export function passiveArgs(t: string, basis?: string) {
  // These clauses limit persistence and point sources, not the candidate nodes.
  t=t.replace(/不要(?:写入|写回|保存|修改原构筑|覆盖原构筑)|不要把(?:额外|任务)奖励(?:点数)?(?:算作|当作)(?:已有|可用)点数/g,'')
  if (
    !/天赋|加点|被动点|passive/i.test(t) ||
    /洗|退|撤|排除|锁|指定|必点|必取|武器组|不加|不点|不要|不掉|不降|保持|不影响|方案[AB]|预算.*神圣/.test(t)
  )
    return
  const count = t.match(/(\d+|[一二两三四五六七八九十])\s*(?:个)?点/)
  if (!count) return
  const budget = Number(count[1].replace('两', '2')) || '零一二三四五六七八九十'.indexOf(count[1])
  if (budget <= 0 || budget > 150) return
  const objective = /护盾/.test(t)
    ? 'EnergyShield'
    : /生命(?!护盾)/.test(t) && !t.includes('有效生命')
      ? 'Life'
      : /输出|伤害|dps/i.test(t)
        ? basis === 'full'
          ? 'FullDPS'
          : 'SkillDPS'
        : 'TotalEHP'
  if (objective === 'SkillDPS' && !basis) return
  return { objective, budget, scope: /全树|全盘/.test(t) ? 'all' : 'near' }
}
