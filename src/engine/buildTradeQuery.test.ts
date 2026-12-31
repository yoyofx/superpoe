import { describe, expect, it, vi } from 'vitest'
import { generateBuildQuery, damageSearchWeights } from '../../electron/buildTradeQuery'
import { offerQuery } from '../../electron/agent/officialOffers'

const input = { xml: '<build/>', slotName: 'Weapon 1' }
const weight = { id:'explicit.stat_123', value:{ weight:5 } }
const query = { query:{ stats:[{ type:'weight', filters:[weight,weight,{id:'invalid',value:{weight:1}}] }],
  filters:{ rarity:'nonunique' } } }
const filters = { category:'weapon.wand', maxPrice:500, currency:'divine', fire:false }

describe('build-aware trade',()=>{
  it('preserves complete Find Better request for both sidecar protocols',async()=>{
    const response = {query,resolved:3}
    for(const payload of [response,{success:true,data:response}]){
      const engine = {generateTradeQuery:vi.fn().mockResolvedValue(payload)}
      expect(await generateBuildQuery(engine,input)).toEqual(response)
      expect(engine.generateTradeQuery).toHaveBeenCalledWith(input)
    }
  })
  it.each([[undefined,'FullDPS'],['xml:1:2','TotalDPS']])('uses only the requested damage scope %s',async(skillGroupId,stat)=>{
    const engine = {generateTradeQuery:vi.fn().mockResolvedValue({query})}
    const weights = await damageSearchWeights(engine,{...input,skillGroupId})
    expect(engine.generateTradeQuery.mock.calls[0][0].options.statWeights).toEqual([{stat,label:stat,weightMult:1}])
    expect(weights).toEqual([weight])
    const body = offerQuery({...filters,weights})
    expect(body.sort).toEqual({'statgroup.0':'desc'})
    expect(body.query.stats).toEqual([{type:'weight',filters:[weight]}])
    expect(body.query.filters).toEqual({type_filters:{filters:{category:{option:'weapon.wand'}}},
      trade_filters:{filters:{price:{max:500,option:'divine'}}}})
  })
  it('keeps explicit terms separate and preserves price searches',()=>{
    expect(offerQuery(filters).sort).toEqual({price:'asc'})
    const result=offerQuery({...filters,weights:[weight],floor:200,terms:[{id:weight.id,min:5}]})
    expect(result.query.stats.map(s=>s.type)).toEqual(['weight','and'])
    expect(result.query.filters.trade_filters.filters.price.min).toBe(200)
  })
  it.each([{success:false,error:'failed'},{query:{}},{query:{query:{stats:[{type:'weight',filters:[]}]}}}])('rejects unusable plans',async reply=>{
    await expect(damageSearchWeights({generateTradeQuery:async()=>reply},input)).rejects.toThrow()
  })
})
