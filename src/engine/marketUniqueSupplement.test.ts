import { describe, expect, it } from 'vitest'
import { buildSupplementalUniqueLines } from './marketUniqueSupplement'

describe('PoE2DB unique scope supplement', () => {
  it('adds missing uniques in PoB raw format and normalizes catalog dash ranges', () => {
    const catalog = { entries: [
      { en: { name: 'Pale Test', base: 'Diamond', modifiers: {
        implicit: ['+(5—7) to Intelligence'],
        explicit: ['Grants a random Lesser Affinity', '(200—300)% increased Damage'],
      } } },
      { en: { name: 'Already Bundled', base: 'Diamond', modifiers: { explicit: ['Ignored'] } } },
    ] }
    expect(buildSupplementalUniqueLines(catalog, ['Already Bundled'])).toEqual([
      'Pale Test\nDiamond\n{implicit}+(5-7) to Intelligence\nGrants a random Lesser Affinity\n(200-300)% increased Damage',
    ])
  })
})
