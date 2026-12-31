import type { TreeData, TreeNode } from '../../types/tree'
import type { SkillCatalogEntry } from '../../engine/skillCatalog'
import type { CharacterCalculation } from './tools/buildSummary'
import { getPowerStatValue } from '../../engine/calculationMetrics'
import { getAllocationPath,getImplicitRootIds } from '../../engine/passiveAllocation'
import { parseEquipmentItemRaw } from '../../engine/equipment'
import { skillChoices, readTree } from './lab'

type Base = {
  type: string
  requirements?: { int?: number; str?: number; dex?: number; level?: number }
  subType?: string
}
export type DesignData = {
  tree: TreeData
  skills: SkillCatalogEntry[]
  bases: Record<string, Base>
  uniques: { name: string; zh: string; raw: string; base: string }[]
  label: (n: TreeNode) => string
}
export type DesignInput = { text: string; item?: string; node?: string; skill?: string; stages?: number[]; guide?: boolean; compare?: boolean }
export function stageLevels(text:string) {
  const split=text.match(/(\d{2,3})\s*级?\s*[、,，/→]\s*(\d{2,3})\s*级?\s*[、,，/→]\s*(\d{2,3})\s*级/)
  return split ? split.slice(1).map(Number) : /开荒.*毕业/.test(text) ? [30,65,90] : undefined
}
export function refineDesign(input: DesignInput, text: string) {
  const change = text.trim().replace(/[。！!？?]+$/, '')
  const stages=stageLevels(change)
  const lockedNode=change.match(/(?:保留|锁定|固定)[^#\d]{0,14}#(\d{2,6})(?!\d)/)
  if(lockedNode&&!input.node&&!/#\d{2,6}/.test(input.text))
    return {...input,node:lockedNode[1],text:input.text+'，'+change}
  if(stages && /拆|阶段|分成/.test(change))return {...input, stages, text:input.text+'，'+change.replace(/\d+\s*级/g,'')}
  if(/阶段/.test(change)&&/构筑码|攻略/.test(change)&&(input.stages||stageLevels(input.text)))return {...input,guide:true}
  if(/生存/.test(change)&&/输出/.test(change)&&/并排|比较|对比/.test(change))return {...input,compare:true,text:input.text+ '，'+change}
  const amount=change.match(/^(?:把)?预算\s*(?:改成|改为|调整到|降到|提高到|为)?\s*(\d+(?:\.\d+)?)\s*(?:神圣)?(?=[，,。]|$)/)
  if(amount&&!/哪|找|买|搜|换掉|不要|排除|不用|不能用|崇高|混沌/.test(change))
    return {...input, text:input.text.replace(/\d+(?:\.\d+)?\s*(?:个)?神圣/g,'')+'，'+amount[1]+' 神圣'+change.slice(amount[0].length)}
  if (
    !/^(?:(?:那|换|改|给我|再|更|成|为|走|想要|优先|偏向|切到|方案|版本|还是|只要|预算|只有|调整到|等级|按|用|到|就|把预算|把等级|的|一点|一套|个|吧|点|提高|降低|重新|规划|生存|防御|稳|输出|伤害|路线|上限|\d+(?:\.\d+)?\s*(?:级|神圣))\s*)+$/.test(
      change,
    )
  )
    return
  if (!/生存|防御|稳|输出|伤害|级|神圣/.test(change)) return
  let base = input.text
  if (/级/.test(change)) base = base.replace(/\d+\s*级/g, '')
  if (/神圣/.test(change)) base = base.replace(/\d+(?:\.\d+)?\s*神圣/g, '')
  if (/生存|防御|稳|输出|伤害/.test(change)) base = base.replace(/(?:生存|防御|稳|输出|伤害)(?:优先)?/g, '')
  return { ...input, text: base + '，' + change }
}
export const isDesign = (s: string) =>
  !/(不要|不用|别)(?:生成|做|设计|创建|构筑)|是什么|能不能|怎么使用|讲解|幻灯片|PPT|比较|对比|截图|导入|导出|试穿|分析当前|不要改|不修改/i.test(s) &&
  /开荒.*毕业.*路线|围绕.+一套路线|智能构筑|从零.*(?:构筑|bd|流派)|(?:围绕|以.+为核心|基于|想玩).*(?:配一套|做一套|设计|构筑|bd|流派)|(?:生成|创建|设计|搭配|做|配)(?:一套|一个|个)?.{0,30}(?:bd|流派|完整构筑)|围绕.+(?:玩什么|怎么配|怎么搭|构建|打造一套)/i.test(
    s,
  )
const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cn = (g: SkillCatalogEntry) => g.localizedNames?.['zh-rCN'] || g.name
const contains = (s: string, name?: string) =>
  !!name && name.length >= 2 && s.toLowerCase().includes(name.toLowerCase())
const byName = (s: string, names: string[]) =>
  names.filter((n) => contains(s, n)).sort((a, b) => b.length - a.length)[0]
const classes: Record<string, string> = {
  Ranger: '游侠',
  Sorceress: '女术士',
  Witch: '女巫',
  Monk: '武僧',
  Warrior: '战士',
  Mercenary: '佣兵',
  Huntress: '女猎手',
  Druid: '德鲁伊',
  Shadow: '暗影刺客',
  Duelist: '决斗者',
}
const ascNames: Record<string, string> = {
  Stormweaver: '风暴编织者',
  Chronomancer: '时空术士',
  Deadeye: '锐眼',
  Pathfinder: '追猎者',
  Titan: '泰坦',
  Warbringer: '战争使者',
  Invoker: '唤魔师',
  Amazon: '亚马逊',
  Witchhunter: '猎巫人',
  Infernalist: '狱炎师',
  'Blood Mage': '血法师',
  Lich: '巫妖',
}
const weaponSkills: Record<string, string> = {
  Bow: 'Lightning Arrow',
  Quiver: 'Lightning Arrow',
  Crossbow: 'Galvanic Rounds',
  Spear: 'Lightning Spear',
  Quarterstaff: 'Ice Strike',
  'One Hand Mace': 'Earthquake',
  'Two Hand Mace': 'Earthquake',
}
const slotFor = (type: string) =>
  /Shield|Focus|Buckler|Targe|Quiver/.test(type)
    ? 'Weapon 2'
    : /Ring/.test(type)
      ? 'Ring 1'
      : /^(Helmet|Boots|Gloves|Body Armour|Amulet|Belt)$/.test(type)
        ? type
        : /Bow|Mace|Wand|Sceptre|Staff|Quarterstaff|Crossbow|Spear|Sword|Dagger|Claw|Axe|Talisman/.test(type)
          ? 'Weapon 1'
          : ''
export function parseUniques(files: string[], csv: string, bases: DesignData['bases']) {
  const names = new Map(
    csv
      .split(/\r?\n/)
      .map((s) => s.split(',').map((n) => n.trim().replace(/^"|"$/g, '')))
      .map(([a, b]) => [a, b]),
  )
  return files
    .flatMap((file) => Array.from(file.matchAll(/\[\[([\s\S]*?)\]\]/g), (m) => m[1].trim().split(/\r?\n/)))
    .flatMap((lines) => {
      const [name, base] = lines
      if (!bases[base] || !slotFor(bases[base].type)) return []
      const versions = lines.filter((l) => l.startsWith('Version:'))
      const v = versions.findIndex((l) => /Current/i.test(l)) + 1
      if ((versions.length && !v) || lines.some((l) => /^Variant:|\{variant:/i.test(l))) return []
      const raw = [
        'Rarity: UNIQUE',
        ...lines
          .filter((l) => !/^Version:/.test(l) && (!l.includes('{version:') || l.includes('{version:' + v + '}')))
          .map((l) => l.replace(/\{version:\d+\}/g, '')),
      ].join('\n')
      return [{ name, zh: names.get(name) || name, base, raw }]
    })
}
function resolveCore(input: DesignInput, data: DesignData) {
  const { tree, skills, bases, uniques, label } = data
  const text = input.text.replace(/(?:前两段)?不用暗金/g,'')
  if (/(?:不用|不要|排除|禁止|不带|不想用|不能用|不使用)/.test(text))
    throw Error('这条排除条件暂时无法自动验证。请指定希望使用的核心，避免误用被排除的装备或技能。')
  const id = input.node || text.match(/(?:节点\s*#?|#)\s*(\d{2,6})/)?.[1]
  if (id && !tree.nodes[id]) throw Error('当前天赋树没有这个节点，请核对编号。')
  const passives = Object.values(tree.nodes).filter(
    (n) => !n.ascendancyName && ['Notable', 'Keystone'].includes(n.type),
  )
  const found = id ? [tree.nodes[id]] : passives.filter((n) => contains(text, n.name) || contains(text, label(n)))
  if (found.length > 1)
    throw Error(
      '匹配到多个天赋，请在问题中写明节点编号。' +
        found
          .slice(0, 5)
          .map((n) => label(n) + ' #' + n.id)
          .join('、'),
    )
  const node = found[0]
  if (node && (node.ascendancyName || !/^(Normal|Notable|Keystone)$/.test(node.type)))
    throw Error('请选择普通天赋盘中的可分配节点。')
  const uniqueName = byName(
    text,
    uniques.flatMap((u) => [u.name, u.zh]),
  )
  const unique = uniques.find((u) => uniqueName && (u.name === uniqueName || u.zh === uniqueName))
  const raw = input.item || unique?.raw
  if(raw && /不用暗金/.test(input.text)&&/Rarity: UNIQUE/i.test(raw))throw Error('锁定的暗金和禁用暗金条件冲突，未替换核心。')
  const item = raw ? parseEquipmentItemRaw(raw) : undefined
  const type = item && bases[item.baseType]?.type
  if (item && (!type || !slotFor(type))) throw Error('无法确认装备底材或槽位，请粘贴英文 PoB 装备文本。')
  const gems = skills.filter(
    (s) =>
      s.type === 'active' &&
      s.userVisible &&
      s.gemIds.length &&
      !s.isAscendancySkill &&
      !s.tags.includes('trigger') &&
      !s.gemIds[0].includes('SkillGemUnique'),
  )
  const gemName = byName(
    text.replace(/闪电箭(?!矢)/g, '闪电箭矢').replace(/电火花/g, '电球'),
    gems.flatMap((g) => [g.name, cn(g)]),
  )
  const fixed = gems.find((g) =>
    input.skill ? g.id === input.skill : gemName && (g.name === gemName || cn(g) === gemName),
  )
  const requested = Object.entries(tree.constants.classes).find(
    ([, c]) =>
      contains(text, c.name) ||
      contains(text, classes[c.name]) ||
      c.ascendancies.some((a) => contains(text, a.name) || contains(text, ascNames[a.name])),
  )
  const hints = [text, ...(node?.stats || []), ...(item?.modifiers?.map((m) => m.text) || [])].join(' ')
  const explicit = text
    .match(/(?:围绕|基于)\s*([^，。；,]+?)(?:来?做|设计|生成|构筑|搭配|配一|为核心|打造)/)?.[1]
    ?.trim()
  if (
    explicit &&
    !node &&
    !item &&
    !input.skill &&
    !gems.some((g) => [cn(g), g.name].some((n) => contains(explicit, n))) &&
    !/^(?:闪电箭|电火花|感电|冰冻|点燃|火焰|闪电|冰霜|混沌|魔力|护盾|法术|近战|闪避|弓箭)$/.test(explicit) &&
    !requested
  )
    throw Error('没有识别到「' + explicit + '」。请写完整名称、#节点编号或附上装备原文。')
  const mechanism = /闪电|感电|火焰|点燃|冰霜|冰冻|法术|混沌|弓箭|闪避|护盾|魔力|近战/.test(text)
  if (!node && !item && !fixed && !requested && !mechanism && !/预算|神圣/.test(text))
    throw Error('还没定位到核心。请直接写技能、天赋全名或 #节点编号，也可以粘贴一件 PoB 装备。')
  if (!item && /这件|这把|暗金|这双/.test(text))
    throw Error('没有匹配到指定装备。请附上物品文本，避免用另一件装备代替。')
  if (!node && /这个天赋|该天赋|天赋节点/.test(text)) throw Error('请写出核心天赋名称或 #节点编号。')
  const fallback =
    weaponSkills[type || ''] ||
    (/Bow|弓箭|游侠|锐眼/.test(hints)
      ? 'Lightning Arrow'
      : /Quarterstaff|武僧/.test(hints)
        ? 'Ice Strike'
        : /战士|泰坦|近战|Mace/.test(hints)
          ? 'Earthquake'
          : /亚马逊|女猎手/.test(hints)
            ? 'Lightning Spear'
            : /佣兵|猎巫人/.test(hints)
              ? 'Galvanic Rounds'
              : /火焰|点燃|Fire Damage/i.test(hints)
                ? 'Fireball'
                : /冰霜|冰冻|Cold Damage/i.test(hints)
                  ? 'Frostbolt'
                  : /混沌|Chaos Damage/i.test(hints)
                    ? 'Essence Drain'
                    : 'Spark')
  const gem = fixed || gems.find((g) => g.name === fallback)
  if (!gem || (input.skill && !fixed)) throw Error('无法解析主技能，请确认技能名称。')
  const spell = gem.tags.includes('spell')
  const weapon = spell
    ? 'Wand'
    : /Spear|Javelin/.test(gem.name)
      ? 'Spear'
      : /Crossbow|Rounds|Bolts|Grenade|Explosive Shot/.test(gem.name)
        ? 'Crossbow'
        : /Arrow|Rain of|Bow|Ice Shot/.test(gem.name)
          ? 'Bow'
          : /Ice Strike|Tempest Flurry|Quarterstaff|Falling Thunder/.test(gem.name)
            ? 'Quarterstaff'
            : 'Two Hand Mace'
  if (!spell && !gem.tags.includes('attack')) throw Error('该技能不适合作为直接输出主技能。请指定一个攻击或法术。')
  if (
    type &&
    slotFor(type) === 'Weapon 1' &&
    !spell &&
    weapon !== type &&
    !(type === 'One Hand Mace' && weapon === 'Two Hand Mace')
  )
    throw Error('指定武器与主技能需要的武器类型不一致。')
  if (type === 'Quiver' && weapon !== 'Bow') throw Error('指定箭袋需要搭配弓技能。')
  const profession =
    (
      {
        Bow: 'Ranger',
        Spear: 'Huntress',
        Crossbow: 'Mercenary',
        Quarterstaff: 'Monk',
        Wand: gem.tags.includes('chaos') ? 'Witch' : 'Sorceress',
      } as Record<string, string>
    )[weapon] || 'Warrior'
  const [classId, cls] =
    requested || Object.entries(tree.constants.classes).find(([, c]) => c.name === profession)!
  const ascend =
    cls.ascendancies.find((a) => contains(text, a.name) || contains(text, ascNames[a.name])) ||
    cls.ascendancies.find(
      (a) =>
        a.name ===
        ({ Monk: 'Invoker', Mercenary: 'Witchhunter', Witch: 'Lich' } as Record<string, string>)[cls.name],
    ) ||
    cls.ascendancies[0]
  const level = Number(text.match(/(\d+)\s*级/)?.[1] || 90)
  if (level < 30 || level > 100) throw Error('当前设计面向 30 至 100 级构筑，请指定这个范围内的等级。')
  const budget = Number(text.match(/(\d+(?:\.\d+)?)\s*(?:个)?神圣/)?.[1] || 0)
  if (!Number.isFinite(budget) || budget > 1000000 || /\d+\s*(?:崇高|混沌石)/.test(text))
    throw Error('当前整套预算按神圣石分配，请提供有效的神圣石上限。')
  return {
    gem,
    spell,
    weapon,
    level,
    levelingOnly: /只算升级点|仅升级点|不点升华/.test(text)||level<40,
    budget,
    classId,
    cls,
    ascend,
    node,
    core: raw && type ? { raw, slot: slotFor(type), type, name: input.item ? item!.name : unique!.zh } : undefined,
  }
}
type Core = ReturnType<typeof resolveCore>
export type Gear = { slot: string; raw: string; core: boolean }
function equipment(c: Core, bases: DesignData['bases']): Gear[] {
  const primary = c.spell ? 'int' : c.weapon === 'Two Hand Mace' ? 'str' : 'dex'
  const lines: Gear[] = []
  const weapon = c.core?.slot === 'Weapon 1' ? c.core.type : c.weapon
  const off = c.core?.slot === 'Weapon 2'
  if (
    off &&
    (/Two Hand|Quarterstaff|Crossbow|^Staff$/.test(weapon) || (weapon === 'Bow' && c.core?.type !== 'Quiver'))
  )
    throw Error('指定副手与技能所需武器冲突。')
  function add(slot: string, kind: string, mods: string[], exact?: string) {
    if (c.core?.slot === slot) {
      lines.push({ slot, raw: c.core.raw, core: true })
      return
    }
    const candidates = Object.entries(bases).filter(
      ([name, b]) =>
        b.type === kind &&
        !/Golden|Runemastered|Runeforged|Demigod/.test(name) &&
        (b.requirements?.level || 0) <= Math.min(c.level, 60),
    )
    const suitable = candidates.filter(([, b]) =>
      Object.entries(b.requirements || {}).every(([k, v]) => k === 'level' || k === primary || v <= 20),
    )
    const base =
      exact ||
      (suitable.length ? suitable : candidates).sort(
        (a, b) => (b[1].requirements?.level || 0) - (a[1].requirements?.level || 0),
      )[0]?.[0]
    if (!base || !bases[base]) throw Error('未找到可用底材 ' + kind)
    const raw = mods.length
      ? [
          'Rarity: RARE',
          'Trial ' + slot.replace(/\d/g, ''),
          base,
          'Item Level: ' + c.level,
          'Implicits: 0',
          ...mods,
        ].join('\n')
      : 'Rarity: NORMAL\n' + base
    lines.push({ slot, raw, core: false })
  }
  const resistance = ['+35% to Fire Resistance', '+35% to Cold Resistance', '+35% to Lightning Resistance']
  const life = '+65 to maximum Life'
  const attr = '+25 to ' + { int: 'Intelligence', str: 'Strength', dex: 'Dexterity' }[primary]
  add(
    'Weapon 1',
    weapon,
    c.spell
      ? ['65% increased Spell Damage', '12% increased Cast Speed']
      : ['90% increased Physical Damage', '12% increased Attack Speed'],
  )
  if (weapon === 'Bow' || off) add('Weapon 2', 'Quiver', [])
  else if (weapon === 'Wand') add('Weapon 2', 'Focus', ['40% increased Spell Damage', attr])
  const slots = ['Helmet', 'Body Armour', 'Gloves', 'Boots', 'Ring 1', 'Ring 2', 'Amulet', 'Belt']
  // Mixed-attribute weapons need both attributes even before socketed gems are counted.
  const secondary = c.weapon === 'Quarterstaff' ? 'Intelligence'
    : c.weapon === 'Spear' || c.weapon === 'Crossbow' ? 'Strength'
    : primary === 'str' ? 'Dexterity' : undefined
  const mixed = c.weapon === 'Quarterstaff' ? [0, 4, 5, 6] : c.weapon === 'Crossbow' ? [0, 2] : [2]
  slots.forEach((slot, i) =>
    add(
      slot,
      slot.startsWith('Ring') ? 'Ring' : slot,
      [
        life,
        resistance[i % 3],
        resistance[(i + 1) % 3],
        secondary && mixed.includes(i) ? '+27 to '+secondary : i === 1 || i >= 4 ? '+19% to Chaos Resistance' : attr,
        ...(slot === 'Boots' ? ['25% increased Movement Speed'] : []),
      ],
      slot === 'Ring 1'
        ? 'Ruby Ring'
        : slot === 'Ring 2'
          ? 'Sapphire Ring'
          : slot === 'Amulet'
            ? 'Amber Amulet'
            : slot === 'Belt'
              ? 'Rawhide Belt'
              : undefined,
    ),
  )
  add('Flask 1', 'Flask', [], c.level < 60 ? 'Grand Life Flask' : 'Gargantuan Life Flask')
  add('Flask 2', 'Flask', [], c.level < 60 ? 'Grand Mana Flask' : 'Gargantuan Mana Flask')
  return lines
}

function selectPath(c: Core, tree: TreeData, defensive: boolean) {
  const ctx = { treeData: tree, selectedClassId: c.classId, selectedAscendancyId: c.ascend.id || c.ascend.name }
  const marked = new Set<string>()
  const path: string[] = []
  const ascend: string[] = []
  const budget = c.level - 1
  const get = (id: string) => getAllocationPath(ctx, marked, {}, id, 0)?.nodes.slice().reverse()
  if (c.node) {
    const start = get(String(c.node.id))
    if (!start?.length || start.length > budget || start.some((id) => tree.nodes[id].ascendancyName))
      throw Error('当前职业的可用点数无法连到指定天赋。')
    start.forEach((id) => {
      marked.add(id)
      path.push(id)
    })
  }
  const tags = [
    ...c.gem.tags.filter((x) =>
      [
        'fire',
        'cold',
        'lightning',
        'chaos',
        'physical',
        'projectile',
        'spell',
        'attack',
        'melee',
        'area',
      ].includes(x),
    ),
    c.weapon.toLowerCase(),
  ]
  const score = (n: TreeNode) => {
    const desc = (n.stats || []).join(' ').toLowerCase()
    if (
      !desc ||
      /minion|totem|trap|when you kill|if you have|while you|recently|while wielding|with a |with an |per .*charge|less maximum|reduced maximum/.test(
        desc,
      )
    )
      return 0
    const specific = tags.some((t) => desc.includes(t))
    const damage =
      (specific && /damage|speed|critical|penetrat/.test(desc)) ||
      desc.includes(c.spell ? 'cast speed' : 'attack speed')
    const defence =
      desc.includes('maximum life') ||
      desc.includes(c.spell ? 'energy shield' : c.weapon.includes('Mace') ? 'armour' : 'evasion')
    return (
      (defence ? (defensive ? 8 : 3) : 0) +
      (damage ? (defensive ? 3 : 8) : 0) +
      (/maximum mana|mana regeneration/.test(desc) ? 1 : 0)
    )
  }
  const nodes = Object.values(tree.nodes)
  for (const asc of [false, true]) {
    const chosen = asc ? ascend : path
    const limit = asc ? (c.levelingOnly ? 0 : c.level<65 ? 2 : 6) : budget
    const eligible = (n: TreeNode) =>
      !!n &&
      ['Normal', 'Notable'].includes(n.type) &&
      (asc ? n.ascendancyName === c.ascend.name : !n.ascendancyName)
    const start = asc
      ? nodes.find((n) => n.type === 'AscendClassStart' && n.ascendancyName === c.ascend.name)?.id
      : c.cls.startNodeId
    if (!start) continue
    while (chosen.length < limit) {
      const queue = [String(start), ...chosen]
      const dist = new Map(queue.map((id) => [id, 0]))
      let best: string | undefined
      let highest = 0
      for (let i = 0; i < queue.length; i++) {
        const id = queue[i],
          n = tree.nodes[id]
        const depth = dist.get(id)!
        if (depth >= Math.min(asc ? 6 : 12, limit - chosen.length)) continue
        for (const next of [...(n.in || []), ...(n.out || [])]) {
          const nn = tree.nodes[next]
          if (dist.has(next) || !eligible(nn)) continue
          dist.set(next, depth + 1)
          queue.push(next)
          const gain = (score(nn) + (nn.type === 'Notable' ? 0.2 : 0)) / (depth + 1)
          if (gain > highest) {
            highest = gain
            best = next
          }
        }
      }
      if (!best) break
      const route = get(best)
      if (!route?.length || route.length + chosen.length > limit || route.some((id) => !eligible(tree.nodes[id])))
        break
      route.forEach((id) => {
        chosen.push(id)
        marked.add(id)
      })
    }
  }
  const remaining=new Set([...path,...ascend])
  const connected=[...getImplicitRootIds(ctx)]
  for(const id of connected){
    const n=tree.nodes[id]
    for(const next of [...(n?.in||[]),...(n?.out||[])])if(remaining.delete(next))connected.push(next)
  }
  if(remaining.size||new Set(path).size!==path.length||path.length>budget)throw Error('天赋点数或连通性未通过，未交付构筑。')
  return { path, ascend }
}
function xmlFor(
  c: Core,
  gear: Gear[],
  gems: SkillCatalogEntry[][],
  tree: TreeData,
  path: string[],
  ascend: string[],
) {
  const ids = [...path, ...ascend]
  const attrs = path.filter((id) => tree.nodes[id]?.isAttribute)
  const stat = c.spell ? 'int' : c.weapon.includes('Mace') ? 'str' : 'dex'
  const ascId = c.cls.ascendancies.indexOf(c.ascend) + 1
  const spec =
    '<Spec treeVersion="1_0" classId="' +
    c.classId +
    '" classInternalId="' +
    c.cls.integerId +
    '" ascendClassId="' +
    ascId +
    '" ascendancyInternalId="' +
    c.ascend.internalId +
    '" nodes="' +
    ids.join(',') +
    '" masteryEffects=""><Overrides><AttributeOverride ' +
    ['str', 'dex', 'int'].map((k) => k + 'Nodes="' + (stat === k ? attrs.join(',') : '') + '"').join(' ') +
    '/></Overrides></Spec>'
  const items = gear.map((g, i) => '<Item id="' + (i + 1) + '">' + escape(g.raw) + '</Item>').join('')
  const slots = gear.map((g, i) => '<Slot name="' + g.slot + '" itemId="' + (i + 1) + '"/>').join('')
  const skills = gems
    .map(
      (group, i) =>
        '<Skill enabled="true" mainActiveSkill="1" includeInFullDPS="' +
        (i === 0) +
        '">' +
        group
          .map(
            (g) =>
              '<Gem nameSpec="' +
              escape(g.name) +
              '" enabled="true" gemId="' +
              escape(g.gemIds[0]) +
              '" skillId="' +
              escape(g.id) +
              '" variantId="' +
              escape(g.variantIds[0] || g.id) +
              '" quality="0" level="' +
              (g.type === 'support' ? 1 : Math.min(g.naturalMaxLevel || 20, c.level < 40 ? 6 : c.level < 55 ? 9 : c.level < 65 ? 12 : c.level < 78 ? 14 : 17)) +
              '" count="1"/>',
          )
          .join('') +
        '</Skill>',
    )
    .join('')
  return (
    '<PathOfBuilding2><Build level="' +
    c.level +
    '" characterLevelAutoMode="false" mainSocketGroup="1" className="' +
    c.cls.name +
    '" ascendClassName="' +
    c.ascend.name +
    '" targetVersion="0_1"/><Tree activeSpec="1">' +
    spec +
    '</Tree><Skills activeSkillSet="1"><SkillSet id="1">' +
    skills +
    '</SkillSet></Skills><Items activeItemSet="1">' +
    items +
    '<ItemSet id="1" useSecondWeaponSet="false">' +
    slots +
    '</ItemSet></Items><Config/></PathOfBuilding2>'
  )
}
export async function designBuild(
  input: DesignInput,
  data: DesignData,
  calculate: CharacterCalculation,
  signal: AbortSignal,
  progress: (s: string) => void,
) {
  const c = resolveCore(input, data)
  const gear = equipment(c, data.bases)
  const gem = (name: string) => data.skills.find((x) => x.name === name && x.gemIds.length && x.userVisible)
  const supports = [
    c.spell ? 'Rapid Casting II' : 'Rapid Attacks II',
    c.spell ? 'Considered Casting' : c.gem.tags.includes('melee') ? 'Close Combat II' : 'Elemental Armament II',
    ...(c.gem.tags.includes('projectile') ? ['Heavy Projectiles II'] : []),
    ...(c.gem.tags.some((t) => ['lightning', 'fire', 'cold'].includes(t)) ? ['Elemental Penetration'] : []),
  ]
  const aux = c.gem.tags.includes('cold')
    ? 'Frost Bomb'
    : c.gem.tags.includes('projectile') && c.spell
      ? 'Flame Wall'
      : ''
  const groups = [[c.gem, ...(c.level<55 ? [] : supports).map(gem).filter((g): g is SkillCatalogEntry => !!g)]]
  const secondary = gem(aux)
  if (secondary && secondary !== c.gem) groups.push([secondary])
  const candidates = []
  for (const defensive of [true, false]) {
    signal.throwIfAborted()
    const name = defensive ? '生存优先' : '输出优先'
    progress(name + ' · 连接核心与升华')
    const { path, ascend } = selectPath(c, data.tree, defensive)
    const xml = xmlFor(c, gear, groups, data.tree, path, ascend)
    if (c.node && !readTree(xml).nodes.includes(c.node.id)) throw Error('核心节点写入失败。')
    const group = skillChoices(xml, 1)[0]?.id
    if (!group) throw Error('主技能无法载入。')
    progress(name + ' · PoB 战斗试算')
    const response = await calculate({
      xml,
      calcMode: 'COMBAT',
      characterOnly: false,
      configOverrides: {},
      skillGroupId: group,
    })
    signal.throwIfAborted()
    const r = response.data
    if (!response.success || response.error || !r) throw Error('PoB 无法载入该组合，未创建构筑。')
    if (r.ClassName !== c.cls.name || r.AscendClassName !== c.ascend.name)
      throw Error('PoB 的职业或升华和设计不一致，已停止生成。')
    const dps = r.SkillDetails?.groupId === group ? r.SkillDetails.totalDps : undefined
    const issues: string[] = []
    const requirements=gear.map(g=>{
      const item=parseEquipmentItemRaw(g.raw)
      return Math.max(data.bases[item.baseType]?.requirements?.level||0,Number(item.levelReq)||0)
    })
    const equipmentLevel=Math.max(...requirements)
    const skillLevel=r.SkillDetails?.levelReferenceCurrent||r.SkillLevel
    const need=r.SkillDetails?.levelReferences?.find(x=>x.level===skillLevel)?.requiredLevel
    if(equipmentLevel>c.level)issues.push('底材或装备要求 '+equipmentLevel+' 级')
    if(need!=null&&need>c.level)issues.push('主技能要求 '+need+' 级')
    const resource=r.SkillDetails?.manaPerSecondCost
    const criteria='底材最高 '+equipmentLevel+' 级 · 主技能 '+(skillLevel??'未知')+' 级（需求 '+(need||'未知')+' 级） · 力敏智 '+[r.Str,r.Dex,r.Int].join('/')+'，需 '+[r.ReqStr??'?',r.ReqDex??'?',r.ReqInt??'?'].join('/')+' · 火冰电 '+[r.FireResist,r.ColdResist,r.LightningResist].join('/')+'% · 连通性已验证'
    const upkeep=resource==null?'主技能耗蓝未知':('主技能每秒耗蓝 '+resource.toFixed(1)+'，回复 '+r.ManaRegen.toFixed(1)+(resource>r.ManaRegen?'，持续使用存在缺口':'，未计其他技能'))

    if (!dps || !Number.isFinite(dps)) issues.push('主技能伤害未核实，请检查武器和技能条件')
    for (const key of ['Str', 'Dex', 'Int'] as const) {
      const required = r[('Req' + key) as 'ReqStr' | 'ReqDex' | 'ReqInt']
      const label={Str:'力量',Dex:'敏捷',Int:'智慧'}[key]
      if (required == null) issues.push(label + '需求缺少数据')
      else if (r[key] < required) issues.push(label + '不足 ' + Math.ceil(required - r[key]))
    }
    if (r.ReqLevel != null && r.ReqLevel > c.level) issues.push('未达等级要求')
    if ((r.SpiritUnreserved ?? 0) < 0) issues.push('精魂不足')
    for (const [k, key] of [
      ['火', 'FireResist'],
      ['冰', 'ColdResist'],
      ['电', 'LightningResist'],
      ['混沌', 'ChaosResist'],
    ] as const)
      if (r[key] < 75) issues.push(k + '抗 ' + r[key] + '%')
    if (r.ManaUnreserved <= 0) issues.push('无可用魔力')
    const ehp = getPowerStatValue(r, 'TotalEHP')
    candidates.push({
      name,
      xml,
      path,
      ascend,
      group,
      issues,criteria,upkeep,
      dps: dps && Number.isFinite(dps) ? dps : null,
      ehp,
      metrics: {
        生命: r.Life,
        能量护盾: r.EnergyShield,
        魔力: r.Mana,
        可用魔力: r.ManaUnreserved,
        每秒回魔: r.ManaRegen,
        剩余精魂: r.SpiritUnreserved,
        精魂: r.Spirit,
        力量: r.Str,
        敏捷: r.Dex,
        智慧: r.Int,
        火抗: r.FireResist,
        冰抗: r.ColdResist,
        电抗: r.LightningResist,
        混沌抗性: r.ChaosResist,
      },
    })
  }
  if (!candidates.some((p) => p.dps))
    throw Error('两条路线都没有得到主技能伤害，未切换构筑。请确认技能的武器或触发条件。')
  const survival = /生存|防御|稳|硬/.test(input.text)
  const value = (v: { ehp?: number | null; dps: number | null }) => (survival ? v.ehp : v.dps) ?? -1
  candidates.sort((a, b) => Number(!a.dps) - Number(!b.dps) || value(b) - value(a))
  const main = cn(c.gem)
  return {
    question: input.text,
    core: [c.core?.name, c.node && data.label(c.node), main].filter(Boolean).join(' · '),
    nodeId: c.node?.id,
    main,tier:c.gem.tier,
    level: c.level,
    profession: classes[c.cls.name] || c.cls.name,
    ascendancy: ascNames[c.ascend.name] || c.ascend.name,
    compare: input.compare,
    gear,
    budget: c.budget,
    candidates,
    groups: groups.map((list) =>
      list.map((g) => ({
        name: cn(g),
        icon: g.icon,
        description: g.localizedDescriptions?.['zh-rCN'] || g.description,
      })),
    ),
  }
}
export type DesignResult = Awaited<ReturnType<typeof designBuild>>
