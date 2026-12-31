import type { Entity } from './catalog'

// Keep translations tied to the verified PoB wording, including values and link targets.
const glossary = new Map([
  ['ElementalInfusion', {
    name: 'Elemental Infusions',
    zhCN: '元素灌注',
    original: 'Some Skills create Elemental Infusion [Remnant|Remnants] when specific conditions are met. Picking up the [Remnant] grants you the Infusion for 20 seconds or until it is Consumed by another Skill. You can have up to 3 of each Infusion by default. Skills that can Consume Infusions specifically mention the type(s) of Infusion they can Consume and the benefits for doing so. If a Skill repeats or reoccurs, each of them must Consume an Infusion separately to gain the effect.',
    description: '部分技能在满足特定条件时会生成元素灌注[Remnant|残迹]。拾取[Remnant|残迹]后，你会获得对应的灌注，持续 20 秒，或直到其他技能将其消耗。默认情况下，每种灌注最多可拥有 3 层。\n\n能消耗灌注的技能会注明可消耗的灌注类型及相应效果。技能重复施放或再次触发时，每次都需要单独消耗一层灌注才能获得该效果。',
  }],
  ['Remnant', {
    name: 'Remnants',
    zhCN: '残迹',
    original: 'Remnants are lingering objects in the world which are generally created by player Skills. Walking over a Remnant collects it to grant a bonus based on the type of Remnant. Remnants will generally disappear if not collected for some time.',
    description: '残迹是暂时留在场景中的物体，通常由玩家的技能生成。走过残迹即可拾取，并根据残迹类型获得相应加成。未拾取的残迹通常会在一段时间后消失。',
  }],
])

export function localizeKeyword(row: Entity): Entity {
  if (row.ref.kind !== 'keyword' || row.ref.source !== 'pob') return row
  const entry = glossary.get(row.ref.id)
  if (!entry || row.name !== entry.name) return row
  const matches = row.description?.replace(/\s+/g, ' ').trim() === entry.original
  return {
    ...row,
    evidence: { ...row.evidence, warnings: row.evidence.warnings.filter(w=>w!=='missing-zhCN') },
    zhCN: row.zhCN || entry.zhCN,
    descriptionZhCN: row.descriptionZhCN || (matches ? entry.description : undefined),
  }
}
