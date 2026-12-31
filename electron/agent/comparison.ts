import { parseSkillsXml } from '../../src/engine/skills.js'
import { parseEquipmentXml } from '../../src/engine/equipment.js'
import type { AgentBuildSnapshot } from '../../src/types/agent.js'

function summary(xml: string, weapon?: number) {
  const eq = parseEquipmentXml(xml)
  const set = eq?.itemSets.find((s) => s.id === eq.activeItemSetId) ?? eq?.itemSets[0]
  const active = weapon ?? set?.weaponSet ?? 1
  const groups = parseSkillsXml(xml).groups.filter(
    (g) => g.enabled && g.weaponSets.includes(active) && g.gems[0]?.enabled,
  )
  const skills = groups.slice(0, 60).map((g) =>
    g.gems
      .filter((x) => x.enabled)
      .slice(0, 12)
      .map((x) => x.name.slice(0, 80) + ' Lv.' + x.level + ' Q' + x.quality)
      .join(' + '),
  )
  const equipment = (set?.slots ?? [])
    .filter((s) => (/^Weapon [12]( Swap)?$/.test(s.name) ? s.name.endsWith(' Swap') === (active === 2) : s.active))
    .flatMap((s) => {
      const item = eq?.itemsById[s.itemId]
      return item
        ? [s.name.slice(0, 60) + ' · ' + [item.name, item.baseType].filter(Boolean).join(' ').slice(0, 140)]
        : []
    })
    .slice(0, 32)
  return { groups, detail: { weapon: active, skills, equipment } }
}
export function comparisonPlan(build: AgentBuildSnapshot, xml: string) {
  const a = summary(build.xml, build.weaponSet),
    b = summary(xml)
  const selected = build.damageBasis?.startsWith('group:') ? build.damageBasis.slice(6) : undefined
  const source = a.groups.find((g) => g.id === selected)?.gems[0]
  const matches = source
    ? b.groups.filter((g) => {
        const gem = g.gems[0]
        if (source.variantId && gem.variantId && source.variantId !== gem.variantId) return false
        if (source.skillId && gem.skillId) return source.skillId === gem.skillId
        if (source.gemId && gem.gemId) return source.gemId === gem.gemId
        return source.name !== 'Unknown skill' && !!source.name && source.name === gem.name
      })
    : []
  return {
    detail: [a.detail, b.detail],
    selected,
    match: matches.length === 1 ? matches[0].id : undefined,
    ambiguous: matches.length > 1,
    skill: source?.name.slice(0, 80),
  }
}
