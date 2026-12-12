import { calculationCache, createCalculationCacheKeys } from '@/engine/calculationCache'
import { calculateAttributeProbeBatch, calculateBuild } from '@/engine/pobLuaClient'
import { runInvestmentProbeBatch as runProbeBatch, type InvestmentProbeRequest } from '@/engine/investmentProbeBatch'
import { analysisSkillDamage, findAnalysisSkill, getAnalysisFormSelections, getAnalysisSkillScope, type AnalysisFormSelection, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import type { CalcResult, SkillCalculationActorSelection, SkillCalculationMode, SkillDpsEntry, SkillDamageBreakdown } from '@/types/calc'

export interface InvestmentAnalysisRequest extends InvestmentProbeRequest {
  code: string
  xml: string
  weaponSet: 1 | 2
}

export async function calculateAnalysisResult(
  code: string,
  xml: string,
  weaponSet: 1 | 2,
  calcMode: SkillCalculationMode | undefined,
  configOverrides: Record<string, boolean | number | string>,
  options: { characterOnly?: boolean; skillGroupId?: string; activeSkillIndex?: number; skillPartIndex?: number; statSetIndex?: number; actor?: SkillCalculationActorSelection; minionSkillIndex?: number; minionStatSetIndex?: number } = {},
): Promise<CalcResult> {
  const selection = {
    calcMode,
    characterOnly: options.characterOnly,
    skillGroupId: options.skillGroupId,
    activeSkillIndex: options.activeSkillIndex,
    skillPartIndex: options.skillPartIndex,
    statSetIndex: options.statSetIndex,
    actor: options.actor,
    minionSkillIndex: options.minionSkillIndex,
    minionStatSetIndex: options.minionStatSetIndex,
  }
  const keys = createCalculationCacheKeys({ code, xml, weaponSet, calcMode, configOverrides, selection })
  const cached = calculationCache.get(keys.resultKey)
  if (cached) return cached
  const response = await calculateBuild({
    code,
    xml,
    calcMode,
    characterOnly: options.characterOnly,
    skillGroupId: options.skillGroupId,
    activeSkillIndex: options.activeSkillIndex,
    skillPartIndex: options.skillPartIndex,
    statSetIndex: options.statSetIndex,
    actor: options.actor,
    minionSkillIndex: options.minionSkillIndex,
    minionStatSetIndex: options.minionStatSetIndex,
    configOverrides,
  })
  if (!response.success || response.error || !response.data) throw new Error(response.error || 'Calculation returned no data')
  calculationCache.set(keys, response.data)
  return response.data
}

/**
 * Resolves the same skill details that drive the analysis page. The aggregate
 * result is kept for the scope overview, while each successful entry is also
 * returned so the report can inspect skills independently.
 */
export interface AnalysisSkillDetail {
  id: string
  entry: SkillDpsEntry
  detail: CalcResult
  finalDamageDps: Record<string, number>
  isDefault: boolean
}

export interface AnalysisScopeDetailResult {
  representative: CalcResult
  skills: AnalysisSkillDetail[]
  finalDamageDps: Record<string, number>
}

function analysisSkillId(entry: SkillDpsEntry, index: number, selection: AnalysisFormSelection): string {
  return [
    entry.groupId || '', entry.skillId || '', entry.skillPart || '', entry.name, entry.kind || '', index,
    selection.actor || 'auto', selection.statSetIndex ?? 'default',
    selection.skillPartIndex ?? 'default',
    selection.minionSkillIndex ?? 'default', selection.minionStatSetIndex ?? 'default',
  ].join('|')
}

async function resolveScopeEntryDetail(
  code: string,
  xml: string,
  weaponSet: 1 | 2,
  calcMode: SkillCalculationMode,
  configOverrides: Record<string, boolean | number | string>,
  entry: SkillDpsEntry,
  baseline: CalcResult,
  selection: AnalysisFormSelection = {},
): Promise<CalcResult> {
  if (!entry.groupId) return baseline
  const baselineDetails = baseline.SkillDetails
  const currentSkill = baselineDetails?.activeSkills.find((skill) => skill.index === baselineDetails.activeSkillIndex)
  const matchesCurrentSkill = Boolean(currentSkill && entry.skillId && currentSkill.skillId === entry.skillId
    && (!entry.skillPart || !currentSkill.skillPart || currentSkill.skillPart === entry.skillPart))
  const requestedActor = selection.actor
  const isDefaultActor = requestedActor == null || requestedActor === 'auto'
  if (matchesCurrentSkill && isDefaultActor
    && selection.minionSkillIndex == null
    && selection.minionStatSetIndex == null
    && (selection.statSetIndex == null || baselineDetails?.statSetIndex === selection.statSetIndex)) return baseline

  const groupResult = await calculateAnalysisResult(code, xml, weaponSet, calcMode, configOverrides, { skillGroupId: entry.groupId })
  const groupDetails = groupResult.SkillDetails
  const activeSkills = groupDetails?.activeSkills || []
  const activeSkillIndex = findAnalysisSkill(activeSkills, entry)?.index
  if (activeSkillIndex === undefined) return groupResult
  if (activeSkillIndex === groupDetails?.activeSkillIndex
    && isDefaultActor
    && selection.minionSkillIndex == null
    && selection.minionStatSetIndex == null
    && (selection.statSetIndex == null || groupDetails?.statSetIndex === selection.statSetIndex)) return groupResult
  return calculateAnalysisResult(code, xml, weaponSet, calcMode, configOverrides, {
    skillGroupId: entry.groupId,
    activeSkillIndex,
    ...selection,
  })
}

export async function calculateAnalysisScopeDetail(
  code: string,
  xml: string,
  weaponSet: 1 | 2,
  calcMode: SkillCalculationMode,
  configOverrides: Record<string, boolean | number | string>,
  baseline: CalcResult,
  hasFullDpsSelection: boolean,
): Promise<AnalysisScopeDetailResult> {
  const scope = getAnalysisSkillScope(baseline, hasFullDpsSelection)
  const entries = [...scope.entries].sort((left, right) => right.dps - left.dps)
  const primary = entries[0]
  if (!primary) return { representative: baseline, skills: [], finalDamageDps: {} }

  const finalDamageDps: AnalysisScopeDetailResult['finalDamageDps'] = {}
  const skills: AnalysisSkillDetail[] = []
  let representative = baseline
  for (const [index, entry] of entries.entries()) {
    if (!entry.groupId && entry !== primary) continue
    let defaultDetail: CalcResult
    try {
      defaultDetail = await resolveScopeEntryDetail(code, xml, weaponSet, calcMode, configOverrides, entry, baseline)
    } catch {
      continue
    }
    if (entry === primary) representative = defaultDetail

    for (const [formIndex, selection] of getAnalysisFormSelections(defaultDetail).entries()) {
      let detail = defaultDetail
      if (formIndex > 0) {
        try {
          detail = await resolveScopeEntryDetail(code, xml, weaponSet, calcMode, configOverrides, entry, baseline, selection)
        } catch {
          // One unavailable form should not hide the other forms of the skill.
          continue
        }
      }
      // For summon builds the selected actor is the minion, while the
      // top-level TotalDPS still belongs to the player environment.
      const { dps, finalDamageDps: skillFinalDamageDps } = analysisSkillDamage(detail, entry)
      if (formIndex === 0) {
        for (const [type, value] of Object.entries(skillFinalDamageDps)) {
          finalDamageDps[type] = (finalDamageDps[type] || 0) + value
        }
      }
      skills.push({
        id: analysisSkillId(entry, index, selection),
        entry: { ...entry, dps },
        detail,
        finalDamageDps: skillFinalDamageDps,
        isDefault: formIndex === 0,
      })
    }
  }
  return { representative, skills, finalDamageDps }
}

export function runInvestmentProbeBatch(request: InvestmentAnalysisRequest): Promise<ProbeSeriesResult[]> {
  return runProbeBatch(request, {
    async calculateBatch(jobs) {
      const startedAt = performance.now()
      const batch = await calculateAttributeProbeBatch({ code: request.code, xml: request.xml, jobs })
      if (import.meta.env.DEV) {
        if (batch.success && batch.data) console.debug('[Analysis] attribute probe batch', {
          jobs: jobs.length,
          wallMs: Math.round(performance.now() - startedAt),
          runtimeMs: Math.round(batch.performance?.elapsedMs || 0),
        })
        else console.warn('[Analysis] attribute probe batch unavailable; falling back to individual calculations', batch.error)
      }
      return batch
    },
    calculateFallback: (job) => calculateAnalysisResult(
      request.code, request.xml, request.weaponSet, job.calcMode, job.configOverrides,
      { characterOnly: job.characterOnly },
    ),
  })
}
