/** Only immutable game definitions belong here. Never key player instances by display name. */
export type EntityKind =
  | 'skill'
  | 'passive'
  | 'keyword'
  | 'base'
  | 'unique'
  | 'augment'
  | 'modifier'
  | 'currency'
  | 'craft'
  | 'minion'
  | 'area'
  | 'boss'
  | 'map'
  | 'rule'
  | 'guide'
export interface EntityRef {
  readonly kind: EntityKind
  readonly source: 'pob' | 'supplement' | 'poe2db'
  readonly version: string
  readonly id: string
}

export interface Evidence {
  readonly source: 'catalog'
  readonly subject: EntityRef
  readonly path: string
  readonly digest: string
  readonly warnings: readonly string[]
}

export interface Entity {
  readonly ref: EntityRef
  readonly name: string
  readonly zhCN?: string
  readonly aliases: readonly string[]
  readonly tags: readonly string[]
  readonly stats: readonly string[]
  readonly statsZhCN?: readonly string[]
  readonly description?: string
  readonly descriptionZhCN?: string
  readonly icon?: string
  readonly skill?: {
    readonly type: 'active' | 'granted' | 'support' | 'hidden'
    readonly tier?: number
    readonly naturalMaxLevel?: number
    readonly requirements?: Readonly<Record<string, number>>
  }
  readonly passive?: {
    readonly x: number
    readonly y: number
    readonly ascendancy?: string
    readonly classes: readonly string[]
    readonly recipe?: readonly string[]
  }
  readonly hidden?: boolean
  readonly section?: string
  readonly fetchedAt?: number
  readonly candidates?: readonly { label: string; ids: string[] }[]
  readonly levels?: readonly { level: number; values: string[] }[]
  readonly references?: readonly { label: string; target: EntityRef }[]
  readonly additionalSources?: readonly string[]
  readonly modifier?: {
    table: string
    type: string
    affix: string
    group: string
    level: number
    weights: [string, number][]
    tradeIds: string[]
  }
  readonly currency?: { category: string; tradeId?: string }
  readonly evidence: Evidence
}

export interface Relation {
  readonly type: 'adjacent' | 'mentions'
  readonly from: EntityRef
  readonly to: EntityRef
  readonly evidence: Evidence
}

export function identity(ref: EntityRef): string {
  return JSON.stringify([ref.source, ref.kind, ref.version, ref.id])
}

function normalize(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
}

export interface SearchOptions {
  kind?: EntityKind
  version?: string
  includeHidden?: boolean
  tags?: readonly string[]
  stat?: string
  exact?: boolean
}

export function createCatalog(rows: readonly Entity[], edges: readonly Relation[]) {
  const entities = new Map<string, Entity>()
  const names = new Map<string, Set<Entity>>()
  const forward = new Map<string, Relation[]>()
  const reverse = new Map<string, Relation[]>()
  for (const entity of rows) {
    const key = identity(entity.ref)
    if (
      (entity.passive && (!Number.isFinite(entity.passive.x) || !Number.isFinite(entity.passive.y))) ||
      (entity.modifier &&
        (!Number.isSafeInteger(entity.modifier.level) ||
          entity.modifier.level < 0 ||
          entity.modifier.weights.some(([tag, value]) => !tag || !Number.isFinite(value) || value < 0))) ||
      (entity.statsZhCN && entity.statsZhCN.length !== entity.stats.length) ||
      entity.levels?.some((item) => !Number.isSafeInteger(item.level) || item.level < 0) ||
      [entity.stats, entity.aliases, entity.statsZhCN ?? []].some((list) => list.some((v) => typeof v !== 'string')) ||
      !entity.ref.id.trim() ||
      !entity.ref.version.trim() ||
      !entity.name.trim() ||
      entity.tags.some((tag) => typeof tag !== 'string' || !tag.trim()) ||
      (entity.zhCN != null && typeof entity.zhCN !== 'string') ||
      (entity.description != null && typeof entity.description !== 'string') ||
      key !== identity(entity.evidence.subject) ||
      entities.has(key)
    ) {
      throw new Error('Invalid or duplicate knowledge entity: ' + key)
    }
    entities.set(key, entity)
    for (const alias of [entity.ref.id, entity.name, entity.zhCN, ...entity.aliases]) {
      if (!alias) continue
      const term = normalize(alias)
      if (!term) continue
      if (!names.has(term)) names.set(term, new Set())
      names.get(term)!.add(entity)
    }
  }

  for (const row of rows) {
    for (const link of row.references ?? []) {
      if (!entities.has(identity(link.target))) throw new Error('Missing knowledge target: ' + link.target.id)
    }
  }
  const seen = new Set<string>()
  for (const edge of edges) {
    const from = identity(edge.from)
    const to = identity(edge.to)
    const kind = edge.type === 'adjacent' ? 'passive' : 'keyword'
    if (
      !entities.has(from) ||
      !entities.has(to) ||
      edge.from.version !== edge.to.version ||
      edge.from.kind !== kind ||
      edge.to.kind !== kind ||
      edge.from.source !== edge.to.source
    ) {
      throw new Error('Invalid knowledge relation: ' + from + ' -> ' + to)
    }
    if (identity(edge.evidence.subject) !== from && identity(edge.evidence.subject) !== to) {
      throw new Error('Unrelated evidence for ' + from)
    }
    const key = JSON.stringify([edge.type, from, to])
    if (seen.has(key)) continue
    seen.add(key)
    if (!forward.has(from)) forward.set(from, [])
    if (!reverse.has(to)) reverse.set(to, [])
    forward.get(from)!.push(edge)
    reverse.get(to)!.push(edge)
  }

  return {
    get: (ref: EntityRef) => entities.get(identity(ref)),
    related(ref: EntityRef, direction: 'out' | 'in' = 'out'): readonly Relation[] {
      return (direction === 'out' ? forward : reverse).get(identity(ref)) ?? []
    },
    search(text: string, options: SearchOptions = {}): Entity[] {
      const query = normalize(text)
      const tags = options.tags?.map(normalize) ?? []
      const stat = normalize(options.stat ?? '')
      if (!query && !stat && !tags.length) return []
      const hits = new Map<Entity, number>()
      function consider(row: Entity, rank: number) {
        if (row.hidden && !options.includeHidden) return
        if (options.kind && row.ref.kind !== options.kind) return
        if (options.version && row.ref.version !== options.version) return
        if (tags.some((tag) => !row.tags.some((value) => normalize(value) === tag))) return
        if (
          stat &&
          !row.statsZhCN?.some((line) => normalize(line).includes(stat)) &&
          !row.stats.some((line) => normalize(line).includes(stat))
        )
          return
        hits.set(row, Math.min(rank, hits.get(row) ?? Infinity))
      }
      if (query) {
        for (const row of names.get(query) ?? []) {
          consider(row, row.ref.id === text.trim() ? 0 : normalize(row.name) === query || row.zhCN === query ? 1 : 2)
        }
        if (!options.exact) {
          for (const [term, matches] of names) {
            if (term === query || !term.includes(query)) continue
            for (const row of matches) consider(row, term.startsWith(query) ? 3 : 4)
          }
        }
      } else {
        for (const row of entities.values()) consider(row, 0)
      }
      return [...hits.keys()].sort((a, b) => hits.get(a)! - hits.get(b)!)
    },
    size: entities.size,
    relationCount: seen.size,
  }
}
