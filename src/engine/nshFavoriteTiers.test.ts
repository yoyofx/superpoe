/// <reference path="../../native/nsh-preview/ui/marketScopes.d.ts" />
import { expect, it, vi } from 'vitest'
import { favoriteTiers } from '../../native/nsh-preview/ui/marketFilterScope'

vi.mock('@market-scopes', () => {
  const statId = 'explicit.stat_3299347043'
  return { default: JSON.stringify({
    bases: [{ name: 'Gold Ring', tierPool: 'ring' }], aliases: [], uniques: [],
    descriptors: [[statId, '# to maximum Life', '# 最大生命']], pools: { ring: [0, 1] },
    tiers: [
      { statId, tier: 7, level: 6, affix: 'prefix', rolls: [{ min: 20, max: 29 }] },
      { statId, tier: 6, level: 16, affix: 'prefix', rolls: [{ min: 29, max: 39 }] },
    ],
  }) }
})

it('resolves only unambiguous missing NSH favorite tiers without rewriting the snapshot', () => {
  const item = { baseType: 'Gold Ring', rarity: 'Rare', itemLevel: 75, explicitMods: ['+22 to maximum Life'],
    explicitTiers: [{ index: 0, statId: 'explicit.stat_3299347043' }] }
  expect(favoriteTiers(item)[0]).toMatchObject({ tier: { rank: 7 }, affixKind: 'prefix' })
  expect(item.explicitTiers[0]).not.toHaveProperty('rank')
  for (const patch of [{ itemLevel: 5 }, { rarity: 'Unique' }, { baseType: 'Unknown' },
    { explicitMods: ['+22 to maximum Mana'] }, { explicitMods: ['+29 to maximum Life'] }]) {
    expect(favoriteTiers({ ...item, ...patch })[0].tier).toBeUndefined()
  }
  expect(favoriteTiers({ ...item, explicitTiers: [] })).toEqual([])
  expect(favoriteTiers({ ...item, explicitTiers: [{ index: 0, rank: 3 }] })[0].tier?.rank).toBe(3)
})
