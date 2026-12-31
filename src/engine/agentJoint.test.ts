import {retrySeconds,waitQuote} from '../agent/core/gearQuote'
import {describe,it,expect} from 'vitest'
import {isDesign,refineDesign,stageLevels} from '../agent/core/designer'
import {requestsMarketPage,refineShopping,shoppingArgs} from '../agent/core/conversation'
import {supportGroup} from '../../electron/agent/supportTrials'
import type {AgentBuildSnapshot} from '../types/agent'

describe('continuous workbench goals',()=>{
 it('keeps locked references and replaces only the prior budget',()=>{
   const input={node:'45918',item:'raw',text:'围绕猎首做一套电球 BD，30 神圣以内，刷图用。'}
   expect(isDesign(input.text)).toBe(true)
   const r=refineDesign(input,'预算改成 20，猎首不能换，元素抗性要满。')!
   expect(r.text).toContain('20 神圣')
   expect(r.text).not.toContain('30 神圣')
   expect(r.item).toEqual('raw')
   expect(r.node).toEqual('45918')
   expect(refineDesign(r,'把生存和输出两套并排给我，保存更稳的那套。')?.compare).toBe(true)
   expect(refineDesign(r,'预算改成 5，找一双鞋')).toBeUndefined()
 })
 it('parses alternate stage levels and keeps them on export',()=>{
   const text='我想从开荒玩到毕业，围绕闪电箭给我一套路线。'
   expect(isDesign(text)).toBe(true)
   expect(stageLevels(text)).toEqual([30,65,90])
   const change=refineDesign({text},'拆成 35、60、92 级，只算升级点。')!
   expect(refineDesign(change,'给每个阶段一份构筑码，写攻略。')?.stages).toEqual([35,60,92])
   expect(isDesign('围绕 #45918 重做天赋，保留珠宝和武器组二。')).toBe(false)
 })
 it('preserves the original price ceiling on a swap or stale listing',()=>{
   const first='20 神圣以内，换两件装备，伤害优先，三抗不能掉。'
   const single=refineShopping(first,'一枚戒指戴左边还是右边？')
   const stale=refineShopping(single,'第一件已经下架，重新配一套，打开集市结果。')
   for(const t of [first,single,stale])expect(shoppingArgs(t)).toMatchObject({slotName:'Ring 1',currency:'divine',maxPrice:20})
   expect(stale).toContain('下架')
   expect(stale).not.toContain('仅左右戒')
   expect(shoppingArgs('不联网，'+first)).toBeUndefined()
 })
 it('only opens a market result on an explicit current request',()=>{
   const query=refineShopping('20 神圣以内，换两件装备，伤害优先，三抗不能掉。','第一件已经下架，重新配一套，打开对应集市结果就行。')
   expect(requestsMarketPage(query)).toBe(true)
   expect(shoppingArgs(query)).toMatchObject({maxPrice:20})
   expect(requestsMarketPage(refineShopping(query,'第一件下架了，重新搜索'))).toBe(false)
   expect(requestsMarketPage('不要打开对应集市结果')).toBe(false)
 })
 it('honours official retry delay and can cancel a pending retry',async()=>{
   expect(retrySeconds(new Error('Rate limit exceeded; Please wait 29 seconds before trying again.'))).toBe(31)
   expect(retrySeconds('HTTP 429')).toBeGreaterThanOrEqual(60)
   expect(retrySeconds('login required')).toBe(0)
   const job=new AbortController()
   const pending=waitQuote(60000,job.signal)
   job.abort()
   await expect(pending).rejects.toMatchObject({name:'AbortError'})
 })
 it('disambiguates an ordinal only within the active skill family',()=>{
   const xml='<PathOfBuilding2><Build/><Skills activeSkillSet="1"><SkillSet id="1">'+['A','B','A','B'].map(id=>'<Skill><Gem nameSpec="'+id+'" skillId="'+id+'"/></Skill>').join('')+'</SkillSet></Skills></PathOfBuilding2>'
   const b={xml,weaponSet:1} as AgentBuildSnapshot
   expect(supportGroup(b,'第二组')).toBeUndefined()
   expect(supportGroup({...b,damageBasis:'group:xml:1:2'},'第二组')?.id).toBe('xml:1:4')
 })
})
