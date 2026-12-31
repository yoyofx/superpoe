import type { Entity, EntityKind } from './catalog.ts'
import { sources } from './sources.ts'

export type Topic = Exclude<EntityKind, 'guide'> | 'atlas' | 'quest'
export type SourceFilter = 'all' | 'local' | 'external'

const topics: Record<keyof typeof sources, Topic> = {
  skills: 'skill', bosses: 'boss', crafting: 'craft', catalysts: 'craft', vaal_enchants: 'craft',
  atlas_tree: 'atlas', waystones: 'map', quest_rewards: 'quest', spectres: 'minion',
}

export function topic(row: Entity): Topic {
  if (row.ref.kind !== 'guide') return row.ref.kind
  return topics[row.ref.id.split(':')[0] as keyof typeof sources]
}

export const visible = (row: Entity) => !row.hidden && !/^\[DNT(?:-UNUSED)?\]/.test(row.name) && !row.evidence.warnings.includes('missing-name')

// Merge only matching skill and spectre records. A boss and its drops are distinct subjects.
export function pairedRows(rows: Entity[], get: (ref: Entity['ref']) => Entity | undefined) {
  const pairs = new Map<Entity, Entity>()
  for (const row of rows) {
    if (row.ref.kind !== 'guide' || !['skill', 'minion'].includes(topic(row))) continue
    const matches = row.references?.map(link => get(link.target)).filter((e): e is Entity => !!e && visible(e) && topic(row) === e.ref.kind)
    if (matches?.length === 1) pairs.set(row, matches[0])
  }
  return pairs
}

export function browseRows(rows: Entity[], pairs: Map<Entity, Entity>, source: SourceFilter) {
  if (source === 'all') return pairs.size ? [...new Set(rows.map(row => pairs.get(row) || row))] : rows
  return rows.filter(row => (row.ref.kind === 'guide') === (source === 'external'))
}
