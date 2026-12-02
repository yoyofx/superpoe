import { getPowerStatValue } from '../../../engine/calculationMetrics.js'
import type { AgentBuildSnapshot, AgentConfigValues } from '../../../types/agent.js'
import type { CalcApiResponse, CalcResult, SkillCalculationSelection } from '../../../types/calc.js'

export type CharacterCalculation = (input: SkillCalculationSelection & {
  xml: string
  characterOnly: boolean
  configOverrides: AgentConfigValues
}) => Promise<CalcApiResponse>

export const DEFENCE_METRICS = [
  'TotalEHP', 'Life', 'EnergyShield', 'Armour', 'Evasion', 'EvadeChance', 'DeflectionRating', 'DeflectChance', 'DeflectEffect',
  'BlockChance', 'PhysicalDamageReduction', 'Ward', 'FireResist', 'ColdResist', 'LightningResist', 'ChaosResist',
  'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken',
  'Mana', 'ManaUnreserved', 'ManaRegen', 'Spirit', 'LifeUnreserved', 'LifeRegen', 'EnergyShieldRegen',
] as const
export const ATTACK_METRICS = ['FullDPS'] as const
export const BUILD_METRICS = [...DEFENCE_METRICS, ...ATTACK_METRICS] as const
export type BuildMetric = typeof BUILD_METRICS[number]

export async function calculateBuildStats(build: AgentBuildSnapshot, calculate: CharacterCalculation, characterOnly: boolean) {
  const result = await calculate({ xml: build.xml, characterOnly, configOverrides: build.configOverrides })
  return result.success && !result.error ? result.data : undefined
}

export async function readBuildEhp(build: AgentBuildSnapshot, calculate: CharacterCalculation): Promise<number | null> {
  return getPowerStatValue(await calculateBuildStats(build, calculate, true), 'TotalEHP')
}

/** The read-only health task shared by the Agent tool and native quick action. */
export function inspectBuildHealth(attack: CalcResult, defence: CalcResult) {
  const resistance = (['Fire', 'Cold', 'Lightning'] as const).map((type) => {
    const current = getPowerStatValue(defence, type + 'Resist')
    const total = getPowerStatValue(defence, type + 'ResistTotal')
    const cap = getPowerStatValue(defence, type + 'ResistMax') ?? getPowerStatValue(defence, 'Max' + type + 'Resist')
    return { type, current, total, cap, gap: cap !== null && current !== null ? Math.max(0, cap - current) : null, belowDefaultReference: current !== null && current < 75 }
  })
  const fullDpsCount = (attack.FullSkillDPS ?? attack.SkillDPS ?? []).length
  return { source: 'PoB2' as const, resistance, ehp: getPowerStatValue(defence, 'TotalEHP'), fullDps: attack.FullDPS, fullDpsCount,
    resources: { unreservedMana: getPowerStatValue(defence, 'ManaUnreserved'), manaRegen: defence.ManaRegen,
      unreservedLife: defence.LifeUnreserved, lifeRegen: defence.LifeRegen, spirit: defence.Spirit },
  }
}

/** Describe the configured main skill using the observed PoB2 result, not its display name. */
export function inspectCurrentSkill(result: CalcResult, groupId: string) {
  const details = result.SkillDetails
  const active = details?.activeSkills.find((skill) => skill.index === details.activeSkillIndex)
  if (!details || !active?.label) return null
  const matchesSkill = (row: NonNullable<CalcResult['FullSkillDPS']>[number]) =>
    !!active.skillId && row.groupId === groupId && row.skillId === active.skillId
  const fullRows = result.FullSkillDPS
  const included = !active.skillId || !fullRows ? null : fullRows.some(matchesSkill) ? true
    : fullRows.some((row) => !row.groupId || !row.skillId) ? null : false
  const runtime = result.AllSkillDPS?.find(matchesSkill) ?? fullRows?.find(matchesSkill)
  return {
    name: active.label, skillId: active.skillId, groupId, included, actor: details.actor,
    skillType: details.skillType, damageSource: details.damageSource, mode: details.mode,
    trigger: active.trigger || runtime?.trigger, parentSkillName: active.parentSkillName || runtime?.parentSkillName,
    skillPart: active.skillPart || details.skillParts.find((part) => part.index === details.skillPartIndex)?.label,
    dps: details.totalDps, averageHit: details.averageHit,
  }
}
