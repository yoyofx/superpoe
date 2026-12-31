import { expect, it, vi } from 'vitest'
import { taskController } from '../../electron/agent/taskController'
import { offerQuery } from '../../electron/agent/officialOffers'
import { highlights, verifiedOfferAnswer } from '../agent/core/offerDecision'
import {
  highestSkill, damageUpgrade, damageLimit,
  keepSpirit,
  refineShopping,
  requestedBasis,
  shoppingArgs,
  wantsDamage,
} from '../agent/core/conversation'
import type { OfferReport } from '../types/agent'

it('routes the exact 500D request to full damage optimization without conflating spirit with DPS',()=>{
  const text='帮我找一条 500D 以内，Full DPS 提升最高的项链，精魂不能掉。'
  expect(shoppingArgs(text)).toMatchObject({slotName:'Amulet',currency:'divine',maxPrice:500})
  expect(damageUpgrade(text)).toBe(true)
  expect(wantsDamage(text)).toBe(true)
  expect(keepSpirit(text)).toBe(true)
  expect(damageLimit(text)).toBeUndefined()
  expect(damageLimit('精魂不能掉，伤害也不能掉')).toBe(0)
  expect(requestedBasis(text,[{id:'x',label:'a',full:true}])).toBe('full')
  expect(requestedBasis(text,[])).toBe('missing')
  const q=offerQuery({category:'accessory.amulet',maxPrice:500,currency:'divine',fire:false,spirit:true,floor:250})
  expect(q.query.stats.some(g=>g.type==='count'&&g.filters.some(f=>f.id==='explicit.stat_3981240776'))).toBe(true)
})
it('keeps the shopping goal while switching scope, amount and constraints', () => {
  const first = '看看500D 以内有没有 比我现在更好的项链'
  const next = refineShopping(first, '更好是指DPS更高')
  expect(wantsDamage(next)).toBe(true)
  const highest = refineShopping(next, '用输出 最高的技能来对比就可以了')
  expect(highestSkill(highest)).toBe(true)
  const full = refineShopping(highest, '我已经设置 full dps了')
  expect(highestSkill(full)).toBe(false)
  expect(requestedBasis(full, [{ id: 'a', label: 'A', full: true }])).toBe('full')
  expect(requestedBasis('我已经设置 full dps了，帮我看500d 以内 提升 dps最高的项链', [])).toBe('missing')
  const constraint = refineShopping(refineShopping(full, '预算提高到 800'), '精魂不能掉')
  expect(keepSpirit(constraint)).toBe(true)
  expect(shoppingArgs(constraint)).toMatchObject({ slotName: 'Amulet', maxPrice: 800, currency: 'divine' })
  expect(refineShopping(constraint, '别搜了')).toBe('别搜了')
})
it('requires positive comparable gains and keeps independent value and survival picks', () => {
  const candidates: OfferReport['candidates'] = [100, 80, 60].map((delta, i) => ({
    id: String(i),
    name: 'Test' + i,
    price: [500, 5, 60][i],
    rarity: 'rare',
    baseType: 'Amulet',
    mods: [],
    verdict: 'pass',
    reasons: [],
    metrics: ['FullDPS', 'TotalEHP', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist'].map((key) => {
      const d = key === 'FullDPS' ? delta : i === 2 ? 0 : -1
      return { key, before: 100, after: 100 + d, delta: d }
    }),
  }))
  const o: OfferReport = {
    realm: 'global',
    league: 'test',
    slotName: 'Amulet',
    maxPrice: 500,
    currency: 'divine',
    targets: [],
    keepDamage: false,
    preferDamage: true,
    candidates,
    assessed: 3,
    fetched: 3,
  }
  const h = highlights(o)
  expect([h.top.index, h.value.index, h.stable.index]).toEqual([0, 1, 2])
  expect(verifiedOfferAnswer(o)).toContain('兼顾生存')
  candidates[0].metrics = []
  expect(highlights(o).top.index).toBe(1)
})
it('uses only permitted tool names, verifies pending steps and retries after evidence changes', async () => {
  const c = taskController('test', new AbortController().signal)
  await c.propose(
    { complete: vi.fn().mockResolvedValue({ content: '["denied","read","read","simulate"]' }) },
    ['read', 'simulate'],
    3,
  )
  expect(c.trace().plan).toEqual(['read', 'simulate'])
  c.record('simulate', '{}', { error: 'missing' })
  expect(c.failed('simulate', '{}')).toBe(true)
  c.record('read', '{}', { data: 'ok' })
  expect(c.failed('simulate', '{}')).toBe(false)
  expect(c.verify()).toBe(true)
  expect(c.verify()).toBe(false)
  c.record('simulate', '{}', { success: true })
  expect(c.trace().pending).toEqual([])
})
it('combines strategy terms with fixed price and resistance requirements', () => {
  const q = offerQuery({
    category: 'accessory.amulet',
    maxPrice: 500,
    currency: 'divine',
    fire: true,
    minimumFire: 17,
    terms: [{ id: 'explicit.stat_124131830', min: 3 }],
    floor: 250,
  })
  expect(q.query.stats[0].filters).toEqual([
    { id: 'explicit.stat_3372524247', value: { min: 17 } },
    { id: 'explicit.stat_124131830', value: { min: 3 } },
  ])
  expect(q.query.filters.trade_filters.filters.price).toEqual({ max: 500, min: 250, option: 'divine' })
})
