import type { Entity } from './catalog.ts'
import type { Input } from './extract.ts'
import type { Add } from './gameData.ts'
import { blocks, definitions, field, quotes, values } from './tables.ts'

type Files = Readonly<Record<string, Input>>

export function skillData(files: Files, rows: Entity[], index: Map<string, number>, coverage: Record<string, number>) {
  const gems = new Map<string, string[]>()
  for (const { id, body } of blocks(files.Gems, /^\t\["([^"]+)"\] = \{\n([\s\S]*?)^\t\},?$/gm)) {
    const key = field(body, 'grantedEffectId')
    if (!key) continue
    const req = values(body, { reqStr: '力量权重', reqDex: '敏捷权重', reqInt: '智慧权重' })
    gems.set(key, [...(gems.get(key) ?? []), [id, ...req].join(' · ')])
  }
  for (const file of Object.keys(files).filter(f => f.startsWith('Skills/')).sort()) {
    for (const [id, body] of definitions(files[file], /^skills\["([^"]+)"\] = \{\n([\s\S]*?)^\}/gm)) {
      const pos = index.get('skill:' + id)
      if (pos === undefined) continue
      const row = rows[pos]
      const gem = gems.get(id) ?? []
      const stats = [...row.stats, ...values(body, { castTime: '施放时间' })]
      for (const m of body.matchAll(/^\t(qualityStats|altQualityStats) = \{\n([\s\S]*?)^\t\},?$/gm)) {
        for (const q of m[2].matchAll(/\{ "([^"]+)", (-?[\d.]+),/g)) {
          stats.push((m[1] === 'qualityStats' ? '品质' : '替代品质') + ' · ' + q[1] + ' × ' + q[2])
        }
      }
      const levels = new Map<number, string[]>()
      const table = body.match(/^\tlevels = \{\n([\s\S]*?)^\t\},/m)?.[1] ?? ''
      for (const m of table.matchAll(/^\t\t\[(\d+)\] = \{(.*)\},?$/gm)) {
        const params = values(m[2], { levelRequirement: '等级需求', critChance: '暴击率', cooldown: '冷却', attackSpeedMultiplier: '攻速倍率' })
        const cost = m[2].match(/cost = \{([^}]*)\}/)?.[1]
        if (cost) params.push('消耗 · ' + cost.trim().replace(/,$/, ''))
        levels.set(Number(m[1]), params)
      }
      const sets = body.split(/^\tstatSets = \{/m)[1] ?? ''
      for (const set of sets.matchAll(/^\t\t\[(\d+)\] = \{\n([\s\S]*?)^\t\t\},/gm)) {
        const label = field(set[2], 'label') || set[1]
        const keys = quotes(set[2].match(/^\t\t\tstats = \{([^}]*)\}/m)?.[1] ?? '')
        if (!keys.length) continue
        stats.push(label + ' · 参数顺序 · ' + keys.join(' / '))
        const data = set[2].match(/^\t\t\tlevels = \{([^]*?)^\t\t\t\},/m)?.[1] ?? ''
        for (const m of data.matchAll(/^\t\t\t\t\[(\d+)\] = \{ ((?:-?[\d.]+, )+)/gm)) {
          levels.get(Number(m[1]))?.push(label + ' · ' + m[2].slice(0, -2).replace(/, /g, ' / '))
        }
      }
      rows[pos] = { ...row, stats: [...stats, ...gem], aliases: [...row.aliases, ...gem.map(g => g.split(' · ')[0])],
        levels: Array.from(levels, ([level, values]) => ({ level, values })).filter(l => l.values.length),
        additionalSources: [files[file].path, ...(gem.length ? [files.Gems.path] : [])] }
      if (rows[pos].levels?.length) coverage['技能等级'] = (coverage['技能等级'] ?? 0) + 1
      if (gem.length) coverage['关联宝石'] = (coverage['关联宝石'] ?? 0) + gem.length
    }
  }
}

export function ruleData(files: Files, add: Add) {
  const rule = (file: string, section: string, id: string, name: string, stats: string[], aliases: string[] = []) =>
    add(file, 'rule', file + ':' + id, name, section, stats, { aliases: [id, ...aliases] })
  for (const { id, body } of blocks(files.Costs, /^\t\[(\d+)\] = \{\n([\s\S]*?)^\t\},?$/gm)) {
    rule('Costs', '技能消耗', id, field(body, 'Stat')?.trim() || field(body, 'Resource') || id, [...quotes(body), ...values(body, { Divisor: '除数' })])
  }
  for (const file of ['StatLookups', 'CharacterSkillDisplayMods']) {
    for (const { id, body } of blocks(files[file], /^\t\["([^"]+)"\] = \{\n([\s\S]*?)^\t\},?$/gm)) {
      const entries = quotes(body)
      rule(file, file === 'StatLookups' ? '属性名称' : '装备授予技能', id, id, entries, entries)
    }
  }
  const descriptions = 'StatDescriptions/stat_descriptions'
  for (const { id, body } of blocks(files[descriptions], /^\t\[(\d+)\]=\{\n([\s\S]*?)^\t\},?$/gm)) {
    const keys = quotes(body.split('\t\tstats={')[1] ?? '')
    const lines = [...new Set([...body.matchAll(/^\s*text="(.*)"[,]?$/gm)].map(m => m[1]).filter(Boolean))]
    rule(descriptions, '属性描述', id, lines[0] || keys[0] || id, [...keys, ...lines], keys)
  }
  for (const { id, body } of blocks(files.ModScalability, /^\t\["(.+)"\] = \{ (.*) \},$/gm)) {
    const flags = [...body.matchAll(/isScalable = (true|false)/g)].map((m, i) => '参数 ' + (i + 1) + (m[1] === 'true' ? ' · 可缩放' : ' · 固定'))
    rule('ModScalability', '词缀缩放', id, id, [...flags, ...quotes(body)])
  }
  const mapped = new Map<string, string[]>()
  for (const { id, body } of blocks(files.SkillStatMap, /^\["([^"]+)"\] = +\{([\s\S]*?)(?=^\["|^\}$)/gm)) {
    const names = [...body.matchAll(/\b(mod|flag|skill)\("([^"]+)"/g)].map(m => m[1] + ' · ' + m[2])
    mapped.set(id, [...names, ...values(body, { div: '除数', mult: '倍率' })])
  }
  const hitTime = files.SkillStatMap.text.match(/local hitTimeOverride = \{([^}]+)\}/)?.[1]
  if (hitTime) {
    for (const match of files.SkillStatMap.text.matchAll(/^\["([^"]+)"\] = hitTimeOverride,/gm)) {
      mapped.set(match[1], [...quotes(hitTime), ...values(hitTime, { div: '除数' })])
    }
  }
  for (const [id, names] of mapped) rule('SkillStatMap', '技能属性映射', id, id, names)
  const trade = new Map<string, Set<string>>()
  for (const { id, body } of blocks(files.TradeSiteStats, /^\t\t\t\{\n\t\t\t\t\["id"\] = "([^"]+)",\n([\s\S]*?)^\t\t\t\},/gm)) {
    const text = body.match(/^\t\t\t\t\["text"\] = "(.*)",/m)?.[1] || id
    if (!trade.has(id)) trade.set(id, new Set())
    trade.get(id)!.add(text)
  }
  for (const [id, texts] of trade) rule('TradeSiteStats', '交易属性', id, [...texts][0], [id, ...texts])
}
