const spellDamageByCategory: Record<string, string> = {
  'weapon.wand': 'stat_586295982',
  'weapon.staff': 'stat_2886964002',
  'weapon.warstaff': 'stat_2886964002',
  'armour.focus': 'stat_3217704906',
}

const spellDamageStats = new Set(Object.values(spellDamageByCategory))

// Market keys are bare stat IDs. Price checks also carry the source prefix.
export function resolveSpellDamageStat(ids: readonly string[], category?: string): string | undefined {
  if (ids.length < 2 || !category) return undefined
  const target = spellDamageByCategory[category]
  if (!target) return undefined
  const prefix = ids[0].slice(0, ids[0].lastIndexOf('.') + 1)
  if (!ids.every((id) => id.startsWith(prefix) && spellDamageStats.has(id.slice(prefix.length)))) return undefined
  const selected = prefix + target
  return ids.includes(selected) ? selected : undefined
}
