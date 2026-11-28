import type { FilterEffects, FilterPlan, FilterPlanItem, FilterPlanPreview, FilterPlanRule, FilterPriceBound, FilterPriceUnit } from '../types/filterPlan.js'
import { baselineStyle, filterBlocks } from './filterPlanBaseline.js'

type CompileInput = {
  plan: FilterPlan
  catalog: FilterPlanItem[]
  prices?: ReadonlyMap<string, number>
  rates?: Partial<Record<FilterPriceUnit, number>>
  gemQuoteSource?: string
  base?: string
}
type Interval = [number, number]
type Matcher = { base?: string; class?: string; gem?: number; rarity: Interval; limits: Record<string, Interval> }
const rarities = ['Normal', 'Magic', 'Rare', 'Unique']
const anyRarity: Interval = [0, 3]
const dropFields = { stackSize: 'StackSize', itemLevel: 'ItemLevel', sockets: 'Sockets', unidentifiedTier: 'UnidentifiedItemTier' } as const
const domain = (key: string): Interval => key === 'Identified' ? [0, 1] : [key === 'Sockets' ? 0 : 1, Infinity]
const positive = (n: number | undefined): n is number => n !== undefined && Number.isFinite(n) && n > 0
const contains = (a: Interval, b: Interval) => a[0] <= b[0] && a[1] >= b[1]
const overlaps = (a: Interval, b: Interval) => a[0] <= b[1] && b[0] <= a[1]
const nameArg = (s: string) => {
  if (!s || /[\x00-\x1f"\\]/.test(s)) throw new Error(`无效的过滤器文本参数：${s}`)
  return `"${s}"`
}
const token = (s: string) => {
  if (!/^[a-z0-9]+$/i.test(s)) throw new Error(`无效的样式参数：${s}`)
  return s
}
const numberArg = (n: number, min: number, max: number) => {
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`无效的过滤器数值：${n}`)
  return n
}
function rarityOf(item: FilterPlanItem, rule?: FilterPlanRule): Interval {
  const index = item.rarity ? rarities.indexOf(item.rarity) : -1
  const intrinsic: Interval = item.rarity === 'NonUnique' ? [0, 2] : index < 0 ? anyRarity : [index, index]
  const requested = rule?.rarity?.enabled ? rarities.indexOf(rule.rarity.value) : -1
  const forced = rule?.drop.unidentifiedTier?.enabled ? 2 : -1
  return [Math.max(intrinsic[0], requested, forced), Math.min(intrinsic[1], requested < 0 ? 3 : requested, forced < 0 ? 3 : forced)]
}
function conditions(rule: FilterPlanRule) {
  const lines: string[] = []
  const limits: Matcher['limits'] = {}
  for (const [key, field] of Object.entries(dropFields)) {
    const filter = rule.drop[key as keyof typeof dropFields]
    if (!filter?.enabled) continue
    if (filter.clauses.length < 1 || filter.clauses.length > 2) throw new Error(`${rule.name}：${field} 需要一到两个条件。`)
    const range = domain(field)
    for (const { op, value } of filter.clauses) {
      numberArg(value, domain(field)[0], 2147483647)
      if (op === '>' || op === '>=' || op === '=') range[0] = Math.max(range[0], value + (op === '>' ? 1 : 0))
      if (op === '<' || op === '<=' || op === '=') range[1] = Math.min(range[1], value - (op === '<' ? 1 : 0))
      if (!['>=', '>', '=', '<', '<='].includes(op)) throw new Error(`${rule.name}：无效的比较符。`)
      lines.push(`${field} ${op} ${value}`)
    }
    if (range[0] > range[1]) throw new Error(`${rule.name}：${field} 的条件互相矛盾。`)
    limits[field] = range
  }
  if (rule.drop.unidentifiedTier?.enabled) { lines.push('Identified False'); limits.Identified = [0, 0] }
  return { lines, limits }
}
function matcher(item: FilterPlanItem, rule: FilterPlanRule | undefined, limits: Matcher['limits'] = {}): Matcher {
  return { base: item.members ? undefined : item.base || item.name, class: item.class, gem: item.gemLevel, rarity: rarityOf(item, rule), limits }
}
function covers(a: Matcher, b: Matcher) {
  return (!a.base || a.base === b.base) && (!a.class || a.class === b.class) && (a.gem === undefined || a.gem === b.gem) &&
    contains(a.rarity, b.rarity) && Object.entries(a.limits).every(([key, v]) => contains(v, b.limits[key] ?? domain(key)))
}
function effects(style: FilterEffects) {
  const lines: string[] = []
  if (style.fontSize !== undefined) lines.push(`SetFontSize ${numberArg(style.fontSize, 18, 45)}`)
  for (const [key, color] of [['SetTextColor', style.text], ['SetBorderColor', style.border], ['SetBackgroundColor', style.background]] as const) {
    if (color) lines.push(`${key} ${color.map(v => numberArg(v!, 0, 255)).join(' ')}`)
  }
  if (style.beam) lines.push(`PlayEffect ${token(style.beam.color)}${style.beam.temporary ? ' Temp' : ''}`)
  if (style.icon) lines.push(`MinimapIcon ${numberArg(style.icon.size, 0, 2)} ${token(style.icon.color)} ${token(style.icon.shape)}`)
  const builtin = (s: { id: number; volume: number; positional?: boolean }) => `${s.positional ? 'PlayAlertSoundPositional' : 'PlayAlertSound'} ${numberArg(s.id, 1, 16)} ${numberArg(s.volume, 0, 300)}`
  if (style.sound) {
    if ('file' in style.sound) {
      if (style.sound.fallback) lines.push(builtin(style.sound.fallback))
      lines.push(`${style.sound.optional ? 'CustomAlertSoundOptional' : 'CustomAlertSound'} ${nameArg(style.sound.file.replace(/\\/g, '/'))}`)
    } else lines.push(builtin(style.sound))
  }
  return lines
}

export function compileFilterPlan({ plan, catalog, prices, rates, gemQuoteSource, base }: CompileInput): FilterPlanPreview {
  if (!plan.standalone && !base) throw new Error('请先选择基础过滤器，或启用纯自定义模式。')
  const baseline = plan.standalone ? '' : base!.replace(/^\uFEFF/, '').trimEnd()
  const baselineBlocks = filterBlocks(baseline)
  const byId = new Map(catalog.map(item => [item.id, item]))
  const leaves = catalog.filter(item => !item.members)
  const groups = catalog.filter(item => item.class && item.members?.length).sort((a, b) => b.members!.length - a.members!.length)
  const exclusions = new Set(plan.standalone ? [] : plan.excluded)
  const excludeMatchers = [...exclusions].flatMap(id => {
    const item = byId.get(id)
    return item?.members ? item.members : item ? [id] : []
  }).flatMap(id => { const item = byId.get(id); return item ? [matcher(item, undefined)] : [] })
  const skipped = (item: FilterPlanItem) => {
    const candidate = matcher(item, undefined)
    return exclusions.has(item.id) || excludeMatchers.some(excluded => excluded.base === candidate.base &&
      (!excluded.class || !candidate.class || excluded.class === candidate.class) &&
      (excluded.gem === undefined || candidate.gem === undefined || excluded.gem === candidate.gem) && overlaps(excluded.rarity, candidate.rarity))
  }
  const applied: FilterPlanPreview['applied'] = [], covered: string[] = [], warnings: string[] = [], unsafe: string[] = []
  const prior: Matcher[] = [], blocks: string[] = []
  const alerts = new Set<string>()
  let gemEligible = false
  const priceFor = (item: FilterPlanItem) => prices?.get(item.marketId ?? item.id)
  const bound = (value: FilterPriceBound | undefined, fallback: number) => {
    if (!value) return fallback
    const rate = value.unit === 'exalted' ? 1 : rates?.[value.unit]
    return positive(rate) && Number.isFinite(value.value) && value.value >= 0 ? value.value * rate : NaN
  }
  for (const rule of plan.rules) {
    if (!rule.enabled) continue
    const { limits, lines } = conditions(rule)
    const selected = rule.items.enabled ? [...new Set(rule.items.ids)] : []
    const hasSelection = selected.length > 0
    const hasPrice = rule.price.enabled && !!(rule.price.min || rule.price.max)
    const dropKeys = (Object.keys(dropFields) as (keyof typeof dropFields)[]).filter(key => rule.drop[key]?.enabled)
    const requiresSelection = dropKeys.length > 0 || rule.rarity?.enabled
    if ((!hasSelection && !hasPrice) || (requiresSelection && !hasSelection)) {
      warnings.push(`${rule.name}：请设置有效的物品范围和价格条件。`)
      applied.push({ id: rule.id, name: rule.name, count: 0 })
      continue
    }
    const ids = hasSelection ? selected.flatMap(id => byId.get(id)?.members ?? [id]) : leaves.map(item => item.id)
    const lower = hasPrice ? bound(rule.price.min, 0) : 0
    const upper = hasPrice ? bound(rule.price.max, Infinity) : Infinity
    if (hasPrice && (!Number.isFinite(lower) || (rule.price.max && !Number.isFinite(upper)) || lower >= upper)) {
      unsafe.push(`${rule.name}：缺少有效汇率，或价格区间无效。`)
      applied.push({ id: rule.id, name: rule.name, count: 0 })
      continue
    }
    const eligible = new Map<string, FilterPlanItem>()
    let excludedCount = 0, ambiguousCount = 0, unavailable = 0, invalidDrops = 0
    if (hasSelection || hasPrice) for (const id of ids) {
      const item = byId.get(id)
      if (!item || item.members || eligible.has(id)) continue
      if (item.ambiguous) { ambiguousCount++; continue }
      if (skipped(item)) { excludedCount++; continue }
      if (hasPrice) {
        const price = priceFor(item)
        if (item.priceable === false || !positive(price)) { unavailable++; continue }
        if (!(price >= lower && price < upper)) continue
      }
      const rarity = rarityOf(item, rule)
      if (rarity[0] > rarity[1] || dropKeys.some(key => !item.drop?.includes(key))) {
        invalidDrops++; continue
      }
      if (item.gemLevel !== undefined) gemEligible = true
      eligible.set(id, item)
    }
    if (excludedCount) warnings.push(`${rule.name}：跳过 ${excludedCount} 个排除物品。`)
    if (ambiguousCount) warnings.push(`${rule.name}：跳过 ${ambiguousCount} 个无法唯一匹配的物品。`)
    if (unavailable) warnings.push(`${rule.name}：${unavailable} 个物品无有效报价。`)
    if (invalidDrops) warnings.push(`${rule.name}：${invalidDrops} 个物品不支持选定的掉落条件。`)
    if (!eligible.size) warnings.push(`${rule.name}：没有匹配物品。`)

    const candidates: FilterPlanItem[] = []
    if (!hasPrice) for (const group of groups) {
      if (exclusions.has(group.id) || !group.members!.every(id => eligible.has(id))) continue
      const groupMatcher = matcher(group, rule, limits)
      if (!group.members!.every(id => {
        const item = eligible.get(id)!
        return item.class === group.class && item.gemLevel === group.gemLevel && contains(rarityOf(item, rule), groupMatcher.rarity)
      })) continue
      candidates.push(group)
      for (const id of group.members!) eligible.delete(id)
    }
    candidates.push(...eligible.values())
    const claimed: Matcher[] = []
    let count = 0
    let inheritanceWarning = false
    const baseStyle = rule.inheritFrom && baseline ? baselineStyle(baselineBlocks, byId.get(rule.inheritFrom)) : undefined
    for (const item of candidates) {
      const current = matcher(item, rule, limits)
      const members = item.members?.flatMap(id => { const member = byId.get(id); return member ? [member] : [] }) ?? [item]
      const remaining = members.filter(member => !prior.some(previous => covers(previous, matcher(member, rule, limits))) && !prior.some(previous => covers(previous, current)))
      if (!remaining.length) continue
      const inherited = baseStyle
      if (rule.inheritFrom && baseline && !inherited && !inheritanceWarning) {
        warnings.push(`${rule.name}：无法确定基础样式，使用游戏默认样式。`)
        inheritanceWarning = true
      }
      const output = [rule.hidden ? 'Hide' : 'Show']
      if (current.class) output.push(`Class == ${nameArg(current.class)}`)
      if (current.base) output.push(`BaseType == ${nameArg(current.base)}`)
      if (current.gem !== undefined) output.push(`GemLevel = ${numberArg(current.gem, 1, 100)}`)
      if (current.rarity[0] === current.rarity[1]) output.push(`Rarity = ${rarities[current.rarity[0]]}`)
      else if (current.rarity[1] < 3) output.push(`Rarity < ${rarities[current.rarity[1] + 1]}`)
      output.push(...lines, ...(inherited ?? (rule.inheritFrom && baseline ? [] : effects(rule.effects))))
      blocks.push(output.map((line, index) => index ? `    ${line}` : line).join('\n'))
      claimed.push(current)
      count += remaining.length
      const divine = rates?.divine
      if (rule.hidden && positive(divine)) for (const member of remaining) {
        const price = priceFor(member)
        if (positive(price) && price >= divine) unsafe.push(`${rule.name}：隐藏了价值至少 1 神圣石的 ${member.name}。`)
      }
      if (!plan.standalone) for (const member of remaining) if (skipped(member)) unsafe.push(`${rule.name}：覆盖了排除物品 ${member.name}。`)
    }
    prior.push(...claimed)
    if (candidates.length && !count) covered.push(rule.id)
    applied.push({ id: rule.id, name: rule.name, count })
  }
  if (gemEligible) {
    warnings.push(gemQuoteSource ? `未切割宝石报价来源：${gemQuoteSource}，按当前行情的神圣石汇率折算为崇高石。`
      : '未切割宝石没有同级的有效报价，只能按物品条件匹配。')
  }
  const text = [...blocks, plan.standalone ? 'Show' : baseline].filter(Boolean).join('\n\n') + '\n'
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (/^\s*Class\b[^#]*\bSocketables?\b/i.test(line)) unsafe.push(`第 ${i + 1} 行：旧版 Socketable 分类已失效，请使用 Augment。`)
    const sound = /^\s*CustomAlertSound(?:Optional)?\s+"([^"]+)"/i.exec(line)
    if (sound) alerts.add(sound[1])
  }
  const version = /NeverSink[^\r\n]*?\bv?(\d+)\.(\d+)\.(\d+)\b/i.exec(baseline) ??
    (/NeverSink/i.test(baseline) ? /^\s*#\s*VERSION:\s*v?(\d+)\.(\d+)\.(\d+)\b/im.exec(baseline) : null)
  if (version && +version[1] === 0 && (+version[2] < 10 || (+version[2] === 10 && +version[3] < 4))) warnings.push('基础过滤器的 NeverSink 版本早于 0.10.4。')
  return { text, fileName: 'SuperPoE2-Live.filter', applied, covered, warnings, unsafe, sounds: [...alerts] }
}
