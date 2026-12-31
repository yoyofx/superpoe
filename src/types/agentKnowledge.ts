import type { EntityRef } from '../knowledge/catalog.js'

export const entityKinds = [
  'skill',
  'passive',
  'keyword',
  'base',
  'unique',
  'augment',
  'modifier',
  'currency',
  'craft',
  'minion',
  'area',
  'boss',
  'map',
  'rule',
  'guide',
] as const
export type CatalogQuery =
  | {
      op: 'search'
      query: string
      kind?: EntityRef['kind']
      source?: EntityRef['source']
      version?: string
      limit?: number
      cursor?: string
    }
  | { op: 'detail'; ref: EntityRef; fields?: string[] }
  | { op: 'links'; ref: EntityRef; direction?: 'in' | 'out'; relation?: string; limit?: number; cursor?: string }
export type CatalogItem = {
  ref: EntityRef
  title: string
  english: string
  relation?: string
  evidence?:'definition'|'candidate'|'reference'
  summary: string
  warnings: string[]
  fields?: Record<string, unknown>
}
export type CatalogAnswer = { items: CatalogItem[]; unresolved?: number; nextCursor?: string; error?: string }
export type CatalogReader = (query: CatalogQuery, signal: AbortSignal) => Promise<CatalogAnswer>
