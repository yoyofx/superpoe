import type { CanonicalEquipmentItem, CanonicalItemView, EquipmentLibrarySource } from '../types/market.js'
import { hasClipboardRuneTag } from './clipboardRunes.js'

export interface EquipmentLibrarySearchDocument {
  view: CanonicalItemView
  sources: readonly Pick<EquipmentLibrarySource, 'display'>[]
  folder?: string
  note?: string
  tags: readonly string[]
}

export function librarySearchValues(entry: EquipmentLibrarySearchDocument, folderName?: string): string[] {
  const localizedViewValues = Object.values(entry.view.localized || {}).flatMap((localized) => [localized.name, localized.baseType])
  const localizedModifierValues = entry.view.modifiers.flatMap((modifier) => Object.values(modifier.localized || {}))
  const sourceDisplayValues = entry.sources.flatMap((source) => source.display
    ? [source.display.name, source.display.baseType, ...(source.display.modifiers || [])]
    : [])
  return [
    entry.view.name,
    entry.view.baseType,
    ...entry.view.modifiers.map((modifier) => modifier.text),
    ...localizedViewValues,
    ...localizedModifierValues,
    ...sourceDisplayValues,
    entry.folder,
    entry.note,
    ...entry.tags,
    folderName,
  ].filter((value): value is string => Boolean(value)).map(value => value.toLocaleLowerCase())
}

export function normalizeEquipmentLibraryQuery(query: string): string {
  return query.trim().toLocaleLowerCase()
}

export function matchesEquipmentLibrarySearch(values: readonly string[], normalizedQuery: string): boolean {
  return values.some(value => value.includes(normalizedQuery))
}

export function deriveItemView(item: CanonicalEquipmentItem): CanonicalItemView {
  const lines = item.raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const rarity = lines[0]?.replace(/^Rarity:\s*/i, '') || 'NORMAL'
  const metadata = /^(?:Unique ID|League|Unreleased|Crafted|Prefix|Suffix|Catalyst|CatalystQuality|Cluster Jewel|Talisman Tier|Item Level|Quality|Sockets|Rune|LevelReq|Radius|Limited to|Requires Class|Implicits):/i
  const title = lines[1] || 'Unknown item'
  const baseType = lines[2] && !metadata.test(lines[2]) ? lines[2] : title
  const value = (label: string) => Number(lines.find((line) => line.startsWith(label))?.slice(label.length).trim())
  const stat = (key: string, label: string) => {
    const raw = lines.find((line) => line.startsWith(label))?.slice(label.length).trim()
    return raw ? { key, values: [raw] } : undefined
  }
  const implicitAt = lines.findIndex((line) => /^Implicits:\s*\d+/i.test(line))
  const implicitCount = implicitAt >= 0 ? Number(lines[implicitAt].match(/\d+/)?.[0] || 0) : 0
  const modifierLines = implicitAt >= 0 ? lines.slice(implicitAt + 1).filter((line) => !/^(?:Mirrored|Sanctified|Twice Corrupted|Corrupted)$/i.test(line)) : []
  const supportByGroup = new Map<string, Array<{ text: string; supported: boolean }>>()
  for (const snapshot of Array.isArray(item.modifierSupport) ? item.modifierSupport : []) {
    const group = supportByGroup.get(snapshot.group) || []
    group.push({ text: snapshot.text, supported: snapshot.supported })
    supportByGroup.set(snapshot.group, group)
  }
  const supportCursor = new Map<string, number>()
  const supportFor = (group: string, text: string) => {
    const candidates = supportByGroup.get(group) || []
    const cursor = supportCursor.get(group) || 0
    const exactIndex = candidates.findIndex((candidate, index) => index >= cursor && candidate.text === text)
    const index = exactIndex >= 0 ? exactIndex : cursor
    supportCursor.set(group, index + 1)
    return candidates[index]
  }
  const properties = [
    stat('Armour', 'Armour:'),
    stat('Evasion', 'Evasion:'),
    stat('EnergyShield', 'Energy Shield:'),
    stat('Ward', 'Ward:'),
    stat('Spirit', 'Spirit:'),
    stat('CharmSlots', 'Charm Slots:'),
  ].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
  const requirements = [stat('Level', 'LevelReq:')].filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
  const parserEvidence = item.parseEvidence?.modifiers || []
  const consumedEvidence = new Set<number>()
  const modifiers: CanonicalItemView['modifiers'] = modifierLines.map((rawLine, index) => {
    const tags = [...rawLine.matchAll(/\{([^}:,]+)(?::[^}]*)?\}/g)].map((match) => match[1].toLowerCase())
    if (hasClipboardRuneTag(rawLine)) tags.push('rune')
    const group = tags.includes('rune') ? 'rune' : tags.includes('enchant') ? 'enchant' : index < implicitCount ? 'implicit' : 'explicit'
    const text = rawLine.replace(/\{[^}]+\}/g, '').trim()
    const support = supportFor(group, text)
    const evidenceIndex = parserEvidence.findIndex((candidate, candidateIndex) => (
      !consumedEvidence.has(candidateIndex) && candidate.canonicalText === text && candidate.group === group
    ))
    const evidence = evidenceIndex >= 0 ? parserEvidence[evidenceIndex] : undefined
    if (evidenceIndex >= 0) consumedEvidence.add(evidenceIndex)
    return {
      id: `${group}-${index}`,
      displayOrder: index,
      group,
      sourceTags: evidence?.sourceTags || tags.filter((tag): tag is CanonicalItemView['modifiers'][number]['sourceTags'][number] => ['rune', 'enchant', 'implicit', 'explicit', 'fractured', 'crafted', 'desecrated', 'mutated', 'corrupted'].includes(tag)),
      text,
      ...(support ? { unsupported: !support.supported } : {}),
      ...(evidence ? { localized: { [evidence.original.locale]: evidence.original.displayText } } : {}),
      tradeStatIds: evidence?.queryStatId ? [evidence.queryStatId] : evidence?.candidateStatIds || [],
      ...(evidence?.currentValues[0] != null ? { tradeValue: evidence.currentValues[0] } : {}),
    }
  })
  if (Array.isArray(item.modifierSnapshots)) {
    modifiers.splice(0, modifiers.length, ...structuredClone(item.modifierSnapshots))
  }
  for (let index = 0; index < parserEvidence.length; index += 1) {
    if (consumedEvidence.has(index)) continue
    const evidence = parserEvidence[index]
    const projectedLines = evidence.canonicalText?.split('\n').map((line) => line.trim()).filter(Boolean) || []
    if (evidence.canonicalText && modifiers.some((modifier) => (
      modifier.text === evidence.canonicalText || projectedLines.includes(modifier.text)
    ))) continue
    modifiers.push({
      id: `unsupported-${evidence.displayOrder}`,
      displayOrder: modifiers.length,
      group: evidence.group,
      sourceTags: evidence.sourceTags,
      text: evidence.canonicalText || evidence.original.displayText,
      unsupported: true,
      localized: { [evidence.original.locale]: evidence.original.displayText },
      tradeStatIds: evidence.queryStatId ? [evidence.queryStatId] : evidence.candidateStatIds,
      ...(evidence.currentValues[0] != null ? { tradeValue: evidence.currentValues[0] } : {}),
    })
  }
  const sockets = lines.flatMap((line) => line.startsWith('Sockets:') ? [line.slice(8).trim()] : []).filter(Boolean).join(' ')
  return {
    rarity,
    name: title,
    baseType,
    ...(Number.isFinite(value('Item Level:')) ? { itemLevel: value('Item Level:') } : {}),
    ...(Number.isFinite(value('Quality:')) ? { quality: value('Quality:') } : {}),
    ...(sockets ? { sockets } : {}),
    ...(properties.length ? { properties } : {}),
    ...(requirements.length ? { requirements } : {}),
    normalizationKnown: Array.isArray(item.modifierSupport),
    corrupted: lines.some((line) => /^(?:Twice Corrupted|Corrupted)$/i.test(line)),
    identified: true,
    ...(item.tradeCategory ? { tradeCategory: item.tradeCategory } : {}),
    ...(item.itemClass ? { itemClass: item.itemClass } : {}),
    ...(item.itemClassOrigin ? { itemClassOrigin: item.itemClassOrigin } : {}),
    modifiers,
  }
}
