import type { Entity, EntityKind, EntityRef } from './catalog.ts'
import type { KnowledgeInputs } from './extract.ts'
import { ruleData, skillData } from './rules.ts'
import { blocks, definitions, field, list, quotes, values } from './tables.ts'

type Extra = Pick<Entity, 'zhCN' | 'description' | 'references' | 'additionalSources'> & Partial<Pick<Entity, 'tags' | 'aliases'>>
export type Add = (file: string, kind: EntityKind, id: string, name: string, section: string, stats: string[], details?: Extra) => Entity

export function expandGameData(input: KnowledgeInputs, rows: Entity[], bases: Map<string, string>, uniques: Map<string, string>) {
  const files = input.extra
  const keys = Object.keys(files).sort()
  const coverage: Record<string, number> = {}
  const index = new Map(rows.map((r, i) => [r.ref.kind + ':' + r.ref.id, i]))
  const modifiers = new Map<string, Entity[]>()
  for (const row of rows) {
    if (!row.modifier) continue
    const id = row.ref.id.split(':')[1]
    if (!modifiers.has(id)) modifiers.set(id, [])
    modifiers.get(id)!.push(row)
  }
  const add: Add = (file, kind, id, name, section, stats, details = {}) => {
    const { path, digest } = files[file]
    const ref: EntityRef = { source: 'pob', version: input.manifest.commit, kind, id }
    const entity: Entity = {
      ref, name, section, aliases: [], tags: [], stats, ...details,
      evidence: { source: 'catalog', subject: ref, digest, path, warnings: details.zhCN ? [] : ['missing-zhCN'] },
    }
    rows.push(entity)
    index.set(kind + ':' + id, rows.length - 1)
    coverage[section] = (coverage[section] ?? 0) + 1
    return entity
  }
  const named = new Map<string, Entity[]>()
  for (const file of keys.filter(f => f.startsWith('Bases/'))) {
    for (const { id, body } of blocks(files[file], /^itemBases\["([^"]+)"\] = \{\n([\s\S]*?)^\}/gm)) {
      const name = field(body, 'name')!
      const tags = [...body.matchAll(/(\w+) = true,/g)].map(m => m[1])
      const stats = values(body, { quality: '品质', socketLimit: '镶嵌上限' })
      const implicit = field(body, 'implicit')
      if (implicit) stats.unshift(implicit.replace(/\\n/g, '\n'))
      for (const m of body.matchAll(/^\t(req|armour|weapon|flask|charm) = \{([^}]*)\}/gm)) {
        if (m[2].trim()) stats.push((m[1] === 'req' ? '需求' : '基础数值') + ' · ' + m[2].trim().replace(/,$/, ''))
      }
      const row = add(file, 'base', id, name, field(body, 'type')!, stats, {
        zhCN: bases.get(name), tags, aliases: [field(body, 'type')!, ...tags],
      })
      if (!named.has(name)) named.set(name, [])
      named.get(name)!.push(row)
    }
  }
  const reduced = Object.keys(JSON.parse(input.base.text).bases)
  if (!reduced.length || reduced.some(name => !named.has(name))) throw new Error('Incomplete PoB base registry')
  const lore = new Map<string, string[]>()
  for (const { id, body } of blocks(files.FlavourText, /^\t\t\["name"\] = "([^"]+)",\n([\s\S]*?)^\t\},/gm)) {
    const lines = quotes(body.match(/\["text"\] = \{([^}]*)\}/)?.[1] ?? '')
    if (lines.length) lore.set(id, [...(lore.get(id) ?? []), lines.join('\n')])
  }
  function baseRefs(name: string) {
    return (named.get(name) ?? []).map(e => ({ label: e.zhCN || name, target: e.ref }))
  }
  const generated='Uniques/Special/Generated'
  const definitionsText=files[generated].text.replace(/\r/g,'')
  const prefixes:Record<string,string>={against:'UniqueJewelRadius',fleshCrucible:'UniqueVivisectionPrice',kulemak:'PassageUnique',heart:'UniqueHeart',loreweave:'UniqueLoreweave'}
  for(const match of definitionsText.matchAll(/table\.insert\(data\.uniques\.generated, table\.concat\((\w+),/g)){
    const key=match[1]
    const body=definitionsText.split('local '+key+' = {\n')[1]?.split('\n\t}')[0]
    if(!body)throw new Error('Unsupported generated unique: '+key)
    const [name,base,...metadata]=[...body.matchAll(/^\s*"([^"]+)",?$/gm)].map(m=>m[1])
    if(!name||!base)throw new Error('Missing unique identity: '+key)
    const refs=baseRefs(base)
    if(prefixes[key])for(const [id,options] of modifiers){
      if(!id.startsWith(prefixes[key])||['PassageUniqueAmanamuReducedMovementPenalty','PassageUniqueKurgalAbyssalWastingVolatility'].includes(id))continue
      for(const row of options)refs.push({label:'候选词缀',target:row.ref})
    }
    add(generated,'unique','generated:'+key,name,'动态暗金',metadata.filter(line=>/^(League|Source|Limited to|Version|Radius):/.test(line)),{
      zhCN:uniques.get(name),aliases:[base,bases.get(base)||base],tags:[base,'多变体'],references:refs,
      description:'PoB 按当前版本动态生成可选变体。具体效果取决于所选变体，需在构筑内复算。'
    })
  }
  for (const file of keys.filter(f => f.startsWith('Uniques/')&&f!==generated)) {
    for (const { id: name, body } of blocks(files[file], /\[\[\n([^\n]+)\n([\s\S]*?)\]\]/g)) {
      const lines = body.trim().split('\n')
      // Some uniques declare several bases, with version headers preceding the first base.
      const baseNames = [...new Set(lines.map(line => line.replace(/^\{(?:variant|version):[^}]+\}/, '')).filter(n => named.has(n)))]
      if (!baseNames.length) throw new Error('Unknown unique base: ' + name)
      const story = lore.get(name)
      let version = 0, variant = 0
      const stats = lines.filter(s => !named.has(s)).map(s => s.replace(/\{tags:[^}]*\}/g, '')
        .replace(/^Version:/, () => '版本 ' + ++version + ' ·').replace(/^Variant:/, () => '变体 ' + ++variant + ' ·')
        .replace(/\{version:([^}]+)\}/g, '【版本 $1】').replace(/\{variant:([^}]+)\}/g, '【变体 $1】')).filter(Boolean)
      const tags = baseNames.map(n => bases.get(n) || n)
      add(file, 'unique', JSON.stringify([name, ...baseNames]), name, 'PoB 暗金', stats, {
        zhCN: uniques.get(name), aliases: [...baseNames, ...tags], tags: [...tags, ...(variant || version ? ['多变体'] : [])],
        description: story?.length === 1 ? story[0] : undefined, references: baseNames.flatMap(baseRefs),
        additionalSources: story?.length === 1 ? [files.FlavourText.path] : [],
      })
    }
  }

  for (const file of ['Essence', 'LiquidEmotions']) {
    const section = file === 'Essence' ? '精华' : '液态情绪'
    for (const { id, body } of blocks(files[file], /^\t\["([^"]+)"\] = \{ (.*) \},$/gm)) {
      const currency = rows[index.get('currency:' + id)!]
      const refs: { label: string; target: EntityRef }[] = []
      const stats = values(body, { tierLevel: '材料等级', radiusJewel: '范围珠宝' })
      const attach = (slot: string, modId: string) => {
        const targets = modifiers.get(modId)
        const target = targets?.length === 1 ? targets[0] : undefined
        if (target) refs.push({ label: slot + ' · ' + (target.zhCN || target.name), target: target.ref })
        else coverage['未解析制作映射'] = (coverage['未解析制作映射'] ?? 0) + 1
        stats.push(slot + ' · ' + (target?.name || modId + '（待核实）'))
      }
      const slotMod = /\["([^"]+)"\] = "([^"]+)"/g
      if (file === 'Essence') {
        for (const m of body.matchAll(slotMod)) attach(m[1], m[2])
      } else {
        for (const group of body.matchAll(/\["([^"]+)"\] = \{([^}]*)\}/g)) {
          for (const m of group[2].matchAll(slotMod)) attach(group[1] + ' / ' + m[1], m[2])
        }
      }
      const craft = add(file, 'craft', file + ':' + id, field(body, 'name')!, section, stats, {
        tags: [section], zhCN: currency?.zhCN, references: refs,
      })
      if (currency) rows[index.get('currency:' + id)!] = { ...currency, references: [{ label: section + ' · 查看制作效果', target: craft.ref }] }
    }
  }
  for (const file of ['Affinities', 'CharmEmpowerments']) {
    const section = file === 'Affinities' ? '亲和效果' : '护符强化'
    for (const { id, body } of blocks(files[file], /^\t\["([^"]+)"\] = \{\n([\s\S]*?)^\t\},/gm)) {
      add(file, 'craft', file + ':' + id, id, section, quotes(body), { tags: [section] })
    }
  }
  for (const { id, body } of blocks(files.VerisiumCrafts, /^\t\["([^"]+)"\] = \{\n([\s\S]*?)^\t\},/gm)) {
    const outputs = [...body.matchAll(/\["baseTypeId"\] = "([^"]+)",\s*\["name"\] = "([^"]+)"/g)]
    const refs = baseRefs(id)
    for (const [, target, name] of outputs) {
      const row = rows[index.get('base:' + target)!]
      if (row) refs.push({ label: '→ ' + name, target: row.ref })
    }
    add('VerisiumCrafts', 'craft', 'forge:' + id, id, '符文锻造', outputs.map(m => m[2] + ' · ' + m[1].split('/').pop()), {
      zhCN: bases.get(id), tags: ['符文锻造'], aliases: outputs.flatMap(m => [m[1], m[2]]), references: refs,
    })
  }

  for (const file of ['Spectres', 'Minions']) {
    const section = file === 'Spectres' ? '灵体' : '召唤物'
    for (const [id, body] of definitions(files[file], /^minions\["([^"]+)"\] = \{\n([\s\S]*?)^\}/gm)) {
      const skills = list(body, 'skillList')
      const stats = values(body, { life: '生命系数', damage: '伤害系数', attackTime: '攻击时间', critChance: '暴击率',
        fireResist: '火抗', coldResist: '冰抗', lightningResist: '闪电抗性', chaosResist: '混沌抗性', spectreReservation: '灵体保留' })
      add(file, 'minion', file + ':' + id, field(body, 'name') || id, section, [...stats, ...skills], {
        tags: [section, ...list(body, 'monsterTags')], references: skills.flatMap(key => {
          const row = rows[index.get('skill:' + key)!]
          return row && !row.hidden ? [{ label: row.zhCN || row.name, target: row.ref }] : []
        }),
      })
    }
  }
  for (const { id, body } of blocks(files.WorldAreas, /^worldAreas\["([^"]+)"\] = \{\n([\s\S]*?)^\}/gm)) {
    const section = body.includes('isMap = true') ? '地图' : body.includes('isHideout = true') ? '藏身处' : '其他区域'
    const stats = values(body, { act: '章节', level: '区域等级' })
    for (const key of ['bossVarieties', 'monsterVarieties']) {
      const entries = list(body, key)
      if (entries.length) stats.push((key === 'bossVarieties' ? '首领' : '怪物') + ' · ' + entries.join('、'))
    }
    add('WorldAreas', 'area', id, field(body, 'name') || id, section, stats, { tags: [section] })
  }
  for (const { id, body } of blocks(files.Bosses, /^bosses\["([^"]+)"\] = \{\n([\s\S]*?)^\}/gm)) {
    add('Bosses', 'boss', id, id, '首领预设', values(body, { armourMult: 'armourMult', evasionMult: 'evasionMult', isUber: 'Uber' }))
  }
  for (const { id, body } of blocks(files.BossSkills, /^\t\t\["([^"]+)"\] = \{\n([\s\S]*?)^\t\t\},/gm)) {
    add('BossSkills', 'boss', 'skill:' + id, id, '首领技能', values(body, { speed: 'speed', critChance: '暴击率', UberDamageMultiplier: 'Uber 伤害倍率' }),
      { tags: [field(body, 'DamageType') || '首领技能'], description: field(body, 'tooltip')?.replace(/\^x\w{6}|\^\d/g, '') })
  }
  const [affixes, prefix, suffix] = files.ModMap.text.replace(/\r/g, '').split(/^\t(?:Prefix|Suffix) = /m)
  for (const m of affixes.matchAll(/^\t\t\["([^"]+)"\] = \{([\s\S]*?)(?=^\t\t\["|^\t\},)/gm)) {
    const [, id, body] = m
    const section = prefix.includes('val = "' + id + '"') ? '前缀' : suffix.includes('val = "' + id + '"') ? '后缀' : '其他'
    const desc = list(body, 'tooltipLines').join('\n') || body.match(/-- (.*)/)?.[1] || field(body, 'label')
    const choices = body.match(/values = \{([^}]+)\}/)?.[1]
    add('ModMap', 'map', id, id, section, choices ? ['参数 · ' + choices.trim()] : [], { description: desc, tags: [section] })
  }
  skillData(files, rows, index, coverage)
  ruleData(files, add)
  return coverage
}
