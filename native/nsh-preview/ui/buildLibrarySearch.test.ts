import { describe, expect, it } from 'vitest'
import { matchesCharacterName } from './buildLibrarySearch'

describe('matchesCharacterName', () => {
  const chinese = (name: string) => ({ Ranger: '游侠', Deadeye: '锐眼' } as Record<string, string>)[name] || name
  const english = (name: string) => name

  it('matches original and localized class and ascendancy names', () => {
    const names = ['Ranger', 'Deadeye']
    expect(matchesCharacterName(names, 'rAnGeR', chinese)).toBe(true)
    expect(matchesCharacterName(names, 'deadeye', chinese)).toBe(true)
    expect(matchesCharacterName(names, '游侠', chinese)).toBe(true)
    expect(matchesCharacterName(names, '锐眼', chinese)).toBe(true)
    expect(names).toEqual(['Ranger', 'Deadeye'])
  })

  it('honors the active language and preserves unknown names', () => {
    expect(matchesCharacterName(['Ranger'], '游侠', english)).toBe(false)
    expect(matchesCharacterName(['Unknown Class'], 'unknown', chinese)).toBe(true)
    expect(matchesCharacterName(['Unknown Class'], '游侠', chinese)).toBe(false)
  })
})
