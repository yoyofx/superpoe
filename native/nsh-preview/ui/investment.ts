import { getAnalysisSkillScope, getInvestmentProbes, type AnalysisSkillScope, type ProbeSeriesResult } from '@/engine/attributeAnalysis'
import { getImportedCalculationMode } from '@/engine/calculationConfig'
import { runInvestmentProbeBatch } from '@/engine/investmentProbeBatch'
import { parseSkillsXml } from '@/engine/skills'
import type { AttributeProbeBatchEntry, AttributeProbeBatchResponse, AttributeProbeCalculationJob, CalcResult, SkillCalculationMode } from '@/types/calc'

export interface InvestmentReport {
  baseline: CalcResult
  defenseBaseline: CalcResult
  damageMetric: 'FullDPS' | 'AllDPS'
  calcMode: SkillCalculationMode
  scope: AnalysisSkillScope
  series: ProbeSeriesResult[]
}

interface NativeProbeTransport {
  calculate(selection: { calcMode?: SkillCalculationMode; characterOnly?: true }): Promise<CalcResult>
  calculateBatch(jobs: AttributeProbeCalculationJob[]): Promise<AttributeProbeBatchResponse>
}

// Bound the time spent on a stale revision and per-request Lua work. Jobs
// still reuse a single loaded PoB copy within each chunk.
const JOBS_PER_BATCH = 8

export async function runNativeInvestmentAnalysis(
  xml: string,
  transport: NativeProbeTransport,
  isCurrent: () => boolean,
  onProgress: (completed: number, total: number) => void,
): Promise<InvestmentReport | null> {
  const calcMode = getImportedCalculationMode(xml)
  const hasFullDpsSelection = parseSkillsXml(xml).groups.some((group) => group.enabled && group.includeInFullDps)
  const baseline = await transport.calculate({ calcMode })
  if (!isCurrent()) return null
  const defenseBaseline = await transport.calculate({ characterOnly: true })
  if (!isCurrent()) return null
  const customMods = baseline.CalculationConfig?.options.find((option) => option.key === 'customMods')?.value
  const series = await runInvestmentProbeBatch({
    calcMode, baseline, defenseBaseline, hasFullDpsSelection,
    baseOverrides: typeof customMods === 'string' ? { customMods } : {},
    probes: getInvestmentProbes(hasFullDpsSelection), isCurrent, onProgress,
  }, {
    async calculateBatch(jobs) {
      const data: AttributeProbeBatchEntry[] = []
      for (let index = 0; index < jobs.length && isCurrent(); index += JOBS_PER_BATCH) {
        const batch = await transport.calculateBatch(jobs.slice(index, index + JOBS_PER_BATCH))
        if (!batch.success || !batch.data) return batch
        data.push(...batch.data)
      }
      return { success: true, data }
    },
  })
  return isCurrent() ? {
    baseline, defenseBaseline, calcMode, series,
    damageMetric: hasFullDpsSelection ? 'FullDPS' : 'AllDPS',
    scope: getAnalysisSkillScope(baseline, hasFullDpsSelection),
  } : null
}
