import { createCatalog, identity, type Entity, type EntityKind, type Relation } from './catalog.ts'
import { itemKnowledge } from './items.ts'
import { expandGameData } from './gameData.ts'
import { indexRecipes } from './anoint.ts'

export interface Input {
  path: string
  digest: string
  text: string
}
type BasicKind = 'base' | 'unique' | 'augment' | 'skill' | 'keyword' | 'passive'
export interface KnowledgeInputs extends Record<BasicKind | 'currency', Input> {
  extra: Record<string, Input>
  uniqueNames: Input[]
  modifier: Input[]
  currencyEn: Input
  currencyZh: Input
  filtersZh: Input
  gemNames: Input[]
  passiveNames: Input[]
  bodyTranslations: Input[]
  baseNames: Input[]
  manifest: { commit: string; treeVersion: string }
}

export function preservesParameters(source: string, target: string) {
  const parts = (text: string) => {
    const tokens: string[] = []
    const normalized = text.normalize('NFKC').replace(/−/g, '-')
    for (const m of normalized.matchAll(
      /https?:\/\/[^\s)"<>]+|\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|([-+]?(?:\{[\w.]+(?::[^}]*)?\}|%(?:\d+\$)?[sdif]|\d+(?:\.\d+)?|#)%?)(?:\s*(milliseconds?\b|ms\b|毫秒|seconds?\b|秒|metres?\b|meters?\b|米|minutes?\b|分钟))?/gi,
    )) {
      if (!m[2]) {
        tokens.push(m[1] ? 'link:' + m[1] : m[0])
        continue
      }
      const unit = m[3]?.toLowerCase() || ''
      const key = /^(millisecond|ms|毫秒)/.test(unit)
        ? 'ms'
        : /^(second|秒)/.test(unit)
          ? 's'
          : /^(minute|分钟)/.test(unit)
            ? 'min'
            : unit
              ? 'm'
              : ''
      tokens.push(m[2] + '|' + key)
    }
    return tokens.sort()
  }
  return JSON.stringify(parts(source)) === JSON.stringify(parts(target))
}

function strings(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new Error('Invalid ' + field)
  return value
}

// The translation tables contain quoted commas, escaped quotes and embedded line breaks.
function translations(files: Input[]) {
  const names = new Map<string, string>()
  for (const file of files) {
    let quoted = false
    let field = ''
    let row: string[] = []
    const text = file.text + '\n'
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = !quoted
      } else if (!quoted && (c === ',' || c === '\n')) {
        row.push(field.trim())
        field = ''
        if (c === '\n') {
          if (row.length === 2 && row[0] && row[1] && !names.has(row[0])) names.set(row[0], row[1])
          row = []
        }
      } else field += c
    }
    if (quoted) throw new Error('Unterminated CSV field: ' + file.path)
  }
  return names
}

// Read only the generated keyword table grammar. Never evaluate Lua or ignore unknown statements.
export function* keywords(text: string) {
  const body = text.replace(/\r\n/g, '\n').replace(/^(?:--[^\n]*\n|\s)*return \{\n/, '')
  const entry =
    /\t\["([^"\n]+)"\] = \{\n\t\t\["description"\] = "((?:[^"\\]|\\[^\r])*)",\n\t\t\["name"\] = "((?:[^"\\]|\\[^\r])*)",\n\t\},\n/y
  let offset = 0
  while (true) {
    const match = entry.exec(body)
    if (!match) break
    offset = entry.lastIndex
    const decode = (s: string) => s.replace(/\\13\\\n/g, '\n').replace(/\\"/g, '"')
    yield { id: match[1], description: decode(match[2]), name: decode(match[3]) }
  }
  if (!offset || body.slice(offset).trim() !== '}') throw new Error('Unexpected keyword table at offset ' + offset)
}

type Baseline = {
  rows: Entity[]
  edges: Relation[]
  report: {
    hiddenSkills: number
    emptyKeywords: number
    skippedLinks: { from: string; to: string; kind: 'keyword' | 'passive' }[]
    coverage: Record<string, number>
  }
}
export function extractKnowledge(
  input: KnowledgeInputs,
  reuseNonTree?: Baseline,
  unchangedModifiers?: ReadonlyMap<string, Entity>,
) {
  const { commit, treeVersion } = input.manifest
  const rows: Entity[] = []
  const edges: Relation[] = []
  const counts: Record<EntityKind, number> = {
    skill: 0,
    keyword: 0,
    passive: 0,
    base: 0,
    unique: 0,
    augment: 0,
    modifier: 0,
    currency: 0,
    craft: 0,
    minion: 0,
    area: 0,
    boss: 0,
    map: 0,
    rule: 0,
    guide: 0,
  }
  const missingNames = { ...counts }
  const skippedLinks: { from: string; to: string; kind: 'keyword' | 'passive' }[] = []
  let decorativeLinks = 0
  let emptyKeywords = 0
  let hiddenSkills = 0

  function add(
    kind: BasicKind,
    id: string,
    name: string,
    zhCN?: string,
    details: Partial<
      Pick<
        Entity,
        | 'section'
        | 'aliases'
        | 'tags'
        | 'stats'
        | 'description'
        | 'descriptionZhCN'
        | 'hidden'
        | 'skill'
        | 'passive'
        | 'icon'
      >
    > = {},
  ) {
    const source = kind === 'unique' ? 'supplement' : 'pob'
    const version = kind === 'passive' ? treeVersion : source === 'supplement' ? input[kind].digest : commit
    const ref = { kind, source, id, version } as const
    const { path, digest } = input[kind]
    const warnings = zhCN ? [] : ['missing-zhCN']
    if (kind === 'keyword' && !name.trim()) warnings.push('missing-name')
    if (kind === 'keyword' && !details.description?.trim()) warnings.push('missing-description')
    if (kind === 'skill' && !details.hidden) {
      if (!details.icon) warnings.push('missing-icon')
      if (!details.skill?.naturalMaxLevel) warnings.push('missing-level-cap')
      if (!details.description) warnings.push('missing-description')
    }
    const entity: Entity = {
      ref,
      name: warnings.includes('missing-name') ? id : name,
      zhCN,
      aliases: [],
      tags: [],
      stats: [],
      ...details,
      evidence: { source: 'catalog', subject: ref, path, digest, warnings },
    }
    rows.push(entity)
    return entity
  }

  if (reuseNonTree) {
    rows.push(...reuseNonTree.rows.filter((row) => row.ref.kind !== 'passive'))
    edges.push(...reuseNonTree.edges.filter((edge) => edge.type === 'mentions'))
    skippedLinks.push(...reuseNonTree.report.skippedLinks.filter((link) => link.kind === 'keyword'))
    emptyKeywords = reuseNonTree.report.emptyKeywords
    hiddenSkills = reuseNonTree.report.hiddenSkills
  } else {
    const names = translations(input.gemNames)
    const skills = JSON.parse(input.skill.text)
    if (skills.schemaVersion !== 2) throw new Error('Unsupported skill catalog')
    for (const id of Object.keys(skills.entries)) {
      const s = skills.entries[id]
      if (
        s.id !== id ||
        typeof s.userVisible !== 'boolean' ||
        !['active', 'support', 'granted', 'hidden'].includes(s.type)
      )
        throw new Error('Invalid skill: ' + id)
      if (!s.userVisible) hiddenSkills++
      const aliases = ['gameIds', 'gemIds', 'variantIds', 'aliases'].flatMap((k) => strings(s[k], k))
      if (id === 'SparkPlayer') aliases.push('电火花')
      add('skill', id, s.name, s.localizedNames?.['zh-rCN'] || names.get(s.name), {
        hidden: !s.userVisible,
        aliases: [...new Set(aliases)],
        tags: strings(s.tags, 'tags'),
        description: s.description ?? undefined,
        descriptionZhCN: s.localizedDescriptions?.['zh-rCN'],
        icon: s.icon ?? undefined,
        skill: { type: s.type, tier: s.tier, naturalMaxLevel: s.naturalMaxLevel, requirements: s.requirements },
      })
    }

    const terms = new Map<string, Entity>()
    for (const term of keywords(input.keyword.text)) {
      if (!term.description.trim()) emptyKeywords++
      terms.set(term.id, add('keyword', term.id, term.name, names.get(term.name), { description: term.description }))
    }
    for (const from of terms.values()) {
      for (const match of from.description!.matchAll(/\[([^\]|]+)(?:\|[^\]]*)?\]/g)) {
        const to = terms.get(match[1])
        if (!to) skippedLinks.push({ from: from.ref.id, to: match[1], kind: 'keyword' })
        else edges.push({ type: 'mentions', from: from.ref, to: to.ref, evidence: from.evidence })
      }
    }
  }
  const tree = JSON.parse(input.passive.text)
  if (tree.version.version !== treeVersion) throw new Error('Tree version mismatch')
  const passiveNames = translations(input.passiveNames)
  const nodes = new Map<string, Entity>()
  for (const id of Object.keys(tree.nodes)) {
    const node = tree.nodes[id]
    if (node.id !== id || !Number.isFinite(node.x) || !Number.isFinite(node.y))
      throw new Error('Invalid passive: ' + id)
    if (node.type === 'OnlyImage') continue
    const classes = strings(node.classesStart ?? [], 'classesStart')
    nodes.set(
      id,
      add('passive', id, node.name, passiveNames.get(node.name), {
        aliases: classes,
        tags: [node.type],
        stats: strings(node.stats ?? [], 'passive stats'),
        icon: node.icon,
        passive: { x: node.x, y: node.y, classes, ascendancy: node.ascendancyName, recipe: node.recipe },
      }),
    )
  }
  for (const [id, from] of nodes) {
    const node = tree.nodes[id]
    for (const target of new Set([...strings(node.in, 'in'), ...strings(node.out, 'out')])) {
      const to = nodes.get(target)
      if (!to) {
        if (tree.nodes[target]?.type === 'OnlyImage') {
          decorativeLinks++
          continue
        }
        skippedLinks.push({ from: id, to: target, kind: 'passive' })
        continue
      }
      // Logical adjacency alone never implies legal allocation.
      edges.push(
        { type: 'adjacent', from: from.ref, to: to.ref, evidence: from.evidence },
        { type: 'adjacent', from: to.ref, to: from.ref, evidence: from.evidence },
      )
    }
  }

  let coverage: Record<string, number>
  if (reuseNonTree) coverage = reuseNonTree.report.coverage
  else {
    const baseNames = translations(input.baseNames)
    const uniques = JSON.parse(input.unique.text)
    if (uniques.pob.commit !== commit) throw new Error('Mismatched unique supplement')
    for (const item of uniques.entries) {
      const mods = item.zhCN?.modifiers ?? item.en.modifiers
      add('unique', item.id, item.en.name, item.zhCN?.name, {
        section: '暗金补录',
        tags: [item.en.base],
        stats: strings(Object.values(mods ?? {}).flat(), 'unique modifiers'),
      })
    }
    const augments = JSON.parse(input.augment.text).lookup
    for (const id of Object.keys(augments)) {
      const item = augments[id]
      add('augment', id, item.name, item.localizedNames?.['zh-rCN'], {
        tags: Object.keys(item.variants),
        stats: Object.keys(item.variants).flatMap((k) =>
          strings(item.variants[k].stats ?? [], 'augment stats').map((s) => k + ' · ' + s),
        ),
      })
    }
    for (const row of itemKnowledge(input, unchangedModifiers)) rows.push(row)
    coverage = expandGameData(input, rows, baseNames, translations(input.uniqueNames))
  }
  const localized = translations(input.bodyTranslations)
  let rejected = false
  const translate = (text: string) => {
    const other = localized.get(text)
    if (!other || other === text) return
    if (!preservesParameters(text, other)) {
      rejected = true
      return
    }
    return other
  }
  for (const [i, row] of rows.entries()) {
    if (!['keyword', 'rule', 'passive', 'skill'].includes(row.ref.kind)) continue
    if (reuseNonTree && row.ref.kind !== 'passive') continue
    rejected = false
    const zhCN = row.zhCN || translate(row.name)
    let descriptionZhCN = row.descriptionZhCN
    if (row.description && descriptionZhCN && !preservesParameters(row.description, descriptionZhCN)) {
      rejected = true
      descriptionZhCN = undefined
    }
    if (!descriptionZhCN && row.description) descriptionZhCN = translate(row.description)
    const statsZhCN = row.stats.map((line) => translate(line) || line)
    const hasStats = statsZhCN.some((line, j) => line !== row.stats[j])
    if (rejected || zhCN !== row.zhCN || descriptionZhCN !== row.descriptionZhCN || hasStats)
      rows[i] = {
        ...row,
        zhCN,
        descriptionZhCN,
        ...(hasStats ? { statsZhCN } : {}),
        evidence: {
          ...row.evidence,
          warnings: [
            ...row.evidence.warnings.filter((w) => w !== 'missing-zhCN' || !zhCN),
            ...(rejected ? ['translation-rejected'] : []),
          ],
        },
      }
  }
  coverage = {
    ...coverage,
    译文校验回退: rows.filter((r) => r.evidence.warnings.includes('translation-rejected')).length,
    正文与属性翻译命中: rows.filter((r) => r.statsZhCN || r.descriptionZhCN).length,
  }

  indexRecipes(rows)
  for (const row of rows) {
    counts[row.ref.kind]++
    if (!row.zhCN) missingNames[row.ref.kind]++
  }
  for (const [kind, count] of Object.entries(counts))
    if (!count && kind !== 'guide') throw new Error('Empty category: ' + kind)
  rows.sort((a, b) => (identity(a.ref) < identity(b.ref) ? -1 : identity(a.ref) > identity(b.ref) ? 1 : 0))
  const catalog = createCatalog(rows, edges)
  return {
    catalog,
    rows,
    edges,
    report: {
      counts,
      missingNames,
      hiddenSkills,
      emptyKeywords,
      decorativeLinks,
      skippedLinks,
      coverage,
      relations: catalog.relationCount,
    },
  }
}
