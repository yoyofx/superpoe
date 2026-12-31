import { getPowerStatValue } from '../../../engine/calculationMetrics.js'
import type { AgentBuildSnapshot, AgentConfigValues } from '../../../types/agent.js'
import type { CalcApiResponse, SkillCalculationSelection } from '../../../types/calc.js'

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
  const result = await calculate({ xml: build.xml, calcMode:'COMBAT', characterOnly,...(!characterOnly&&build.damageBasis?.startsWith("group:")?{skillGroupId:build.damageBasis.slice(6)}:{}), configOverrides: build.configOverrides })
  return result.success && !result.error ? result.data : undefined
}

export async function readBuildEhp(build: AgentBuildSnapshot, calculate: CharacterCalculation): Promise<number | null> {
  return getPowerStatValue(await calculateBuildStats(build, calculate, false), 'TotalEHP')
}
