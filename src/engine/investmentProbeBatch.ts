import {
  buildProbePoint,
  classifyProbeSeries,
  getMetricDefinition,
  getAnalysisSkillScope,
  isProbeApplicable,
  normalizeProbePoint,
  type AttributeProbeDefinition,
  type ProbePointResult,
  type ProbeSeriesResult,
} from '@/engine/attributeAnalysis'
import type { AttributeProbeBatchResponse, AttributeProbeCalculationJob, CalcResult, SkillCalculationMode } from '@/types/calc'

interface InvestmentProbeTransport {
  calculateBatch(jobs: AttributeProbeCalculationJob[]): Promise<AttributeProbeBatchResponse>
  calculateFallback?(job: AttributeProbeCalculationJob): Promise<CalcResult>
}

export interface InvestmentProbeRequest {
  calcMode: SkillCalculationMode
  baseOverrides: Record<string, boolean | number | string>
  baseline: CalcResult
  /** Character-only MAIN output used by the equipment panel for defence values. */
  defenseBaseline?: CalcResult
  probes: AttributeProbeDefinition[]
  hasFullDpsSelection: boolean
  isCurrent: () => boolean
  onProgress?: (completed: number, total: number) => void
  onPartialResults?: (series: ProbeSeriesResult[]) => void
}

function withCustomMod(base: Record<string, boolean | number | string>, mod: string): Record<string, boolean | number | string> {
  const existing = typeof base.customMods === 'string' ? base.customMods.trim() : ''
  return { ...base, customMods: [existing, mod].filter(Boolean).join('\n') }
}

const AMPLIFIED_PROBE_POINT = 10

// These modifiers are locally smooth enough to use one larger sample when a
// direct +1 probe falls below the metric resolution. Threshold, cap, crit and
// skill-level probes remain exact +1 calculations.
const LOCALLY_LINEAR_PROBE_IDS = new Set([
  'base-physical-damage', 'base-fire-damage', 'base-cold-damage', 'base-lightning-damage', 'base-chaos-damage',
  'generic-damage', 'attack-damage', 'spell-damage', 'elemental-damage', 'physical-damage',
  'fire-damage', 'cold-damage', 'lightning-damage', 'chaos-damage', 'gain-extra-elemental',
  'attack-speed', 'cast-speed',
  'base-life', 'base-energy-shield', 'base-armour', 'base-evasion', 'base-deflection', 'base-ward',
  'maximum-life', 'maximum-energy-shield', 'armour', 'evasion', 'deflection', 'ward',
])

function shouldAmplifyProbe(probe: AttributeProbeDefinition, point: ProbePointResult): boolean {
  if (probe.pointUnit === 'level' || !LOCALLY_LINEAR_PROBE_IDS.has(probe.id)) return false
  const primaryDelta = point.metrics[probe.primaryMetric]?.absoluteDelta
  if (primaryDelta == null || !Number.isFinite(primaryDelta)) return false
  return Math.abs(primaryDelta) < (getMetricDefinition(probe.primaryMetric)?.epsilon ?? 0)
}

interface ProbeJob {
  probe: AttributeProbeDefinition
  input: number
  baseline: CalcResult
  job: AttributeProbeCalculationJob
}

function createProbeJob(
  request: InvestmentProbeRequest,
  probe: AttributeProbeDefinition,
  point: number,
  index: number,
  baseline: CalcResult,
): ProbeJob {
  const isDefenseProbe = probe.primaryDimension === 'defense'
  return {
    probe,
    input: point,
    baseline,
    job: {
      id: `${probe.id}:${point}:${index}`,
      characterOnly: isDefenseProbe,
      ...(isDefenseProbe ? {} : { calcMode: request.calcMode }),
      includeAllDps: !isDefenseProbe && !request.hasFullDpsSelection,
      configOverrides: withCustomMod(request.baseOverrides, probe.mutation.format(point)),
    },
  }
}

function hasStableLocalSlope(points: Array<{ samplePoint: number; point: ProbePointResult }>, metricKey: string): boolean {
  const slopes = points.map(({ samplePoint, point }) => {
    const delta = point.metrics[metricKey]?.absoluteDelta
    return delta == null || !Number.isFinite(delta) ? null : delta / samplePoint
  })
  if (slopes.some((value): value is null => value == null)) return false
  const values = slopes as number[]
  const scale = Math.max(1, ...values.map((value) => Math.abs(value)))
  const spread = Math.max(...values) - Math.min(...values)
  return spread / scale < .08
}

/** Owns the probe queue so renderer state only receives context-valid series. */
export async function runInvestmentProbeBatch(request: InvestmentProbeRequest, transport: InvestmentProbeTransport): Promise<ProbeSeriesResult[]> {
  const skillScope = getAnalysisSkillScope(request.baseline, request.hasFullDpsSelection)
  const defenseBaseline = request.defenseBaseline || request.baseline
  const probes = request.probes.filter((probe) => isProbeApplicable(probe, probe.primaryDimension === 'defense' ? defenseBaseline : request.baseline, request.hasFullDpsSelection, skillScope))
  const directJobs = probes.flatMap((probe) => probe.points.map((point, index) => createProbeJob(
    request,
    probe,
    point,
    index,
    probe.primaryDimension === 'defense' ? defenseBaseline : request.baseline,
  )))
  const total = directJobs.length
  let progressTotal = total
  let completed = 0
  request.onProgress?.(0, total)

  const runJobs = async (jobs: ProbeJob[]): Promise<Map<string, ProbePointResult>> => {
    const results = new Map<string, ProbePointResult>()
    if (!jobs.length) return results
    if (!request.isCurrent()) return results

    const batch = await transport.calculateBatch(jobs.map(({ job }) => job))
    if (!request.isCurrent()) return results
    if (batch.success && batch.data) {
      const entries = new Map(batch.data.map((entry) => [entry.id, entry]))
      for (const job of jobs) {
        const entry = entries.get(job.job.id)
        if (entry?.success && entry.data) {
          results.set(job.job.id, buildProbePoint(job.probe, job.input, job.baseline, entry.data))
        } else {
          results.set(job.job.id, {
            input: job.input,
            mod: job.probe.mutation.format(job.input),
            metrics: {},
            error: entry?.error || batch.error || 'Attribute probe calculation returned no data',
          })
        }
        completed += 1
        request.onProgress?.(completed, progressTotal)
      }
      return results
    }

    const calculateFallback = transport.calculateFallback
    if (!calculateFallback) throw new Error(batch.error || 'Attribute probe batch returned no data')
    for (const job of jobs) {
      if (!request.isCurrent()) return results
      try {
        const result = await calculateFallback(job.job)
        if (!request.isCurrent()) return results
        results.set(job.job.id, buildProbePoint(job.probe, job.input, job.baseline, result))
      } catch (error) {
        results.set(job.job.id, {
          input: job.input,
          mod: job.probe.mutation.format(job.input),
          metrics: {},
          error: error instanceof Error ? error.message : String(error),
        })
      }
      completed += 1
      request.onProgress?.(completed, progressTotal)
    }
    return results
  }

  const buildSeries = (
    phaseProbes: AttributeProbeDefinition[],
    directResults: Map<string, ProbePointResult>,
    amplifiedJobs: Array<ProbeJob & { direct: ProbePointResult }>,
    amplifiedResults: Map<string, ProbePointResult>,
  ): ProbeSeriesResult[] => phaseProbes.map((probe) => {
    const points: ProbePointResult[] = []
    for (const job of directJobs.filter((entry) => entry.probe === probe)) {
      const direct = directResults.get(job.job.id)
      if (!direct) continue
      let displayPoint = direct
      const amplified = amplifiedJobs.find((entry) => entry.probe === probe)
      const amplifiedPoint = amplified ? amplifiedResults.get(amplified.job.id) : undefined
      if (amplified && amplifiedPoint && !amplifiedPoint.error
        && hasStableLocalSlope([
          { samplePoint: job.input, point: direct },
          { samplePoint: AMPLIFIED_PROBE_POINT, point: amplifiedPoint },
        ], probe.primaryMetric)) {
        displayPoint = normalizeProbePoint(amplifiedPoint, AMPLIFIED_PROBE_POINT, job.input, probe.mutation.format(job.input))
      }
      points.push(displayPoint)
    }
    const classification = classifyProbeSeries(points, probe.primaryMetric)
    const sampledPoint = points.find((point) => point.sampleInput != null)?.sampleInput
    return {
      probe,
      points,
      ...classification,
      sampling: sampledPoint != null ? { mode: 'amplified', samplePoint: sampledPoint } : { mode: 'direct' },
    }
  })

  const runPhase = async (phaseProbes: AttributeProbeDefinition[]) => {
    const phaseJobs = directJobs.filter((entry) => phaseProbes.includes(entry.probe))
    const directResults = await runJobs(phaseJobs)
    if (!request.isCurrent()) return []

    const amplifiedJobs: Array<ProbeJob & { direct: ProbePointResult }> = []
    for (const job of phaseJobs) {
      const direct = directResults.get(job.job.id)
      if (!direct || direct.error || job.input !== 1 || !shouldAmplifyProbe(job.probe, direct)) continue
      amplifiedJobs.push({
        ...createProbeJob(request, job.probe, AMPLIFIED_PROBE_POINT, 0, job.baseline),
        direct,
      })
    }

    let amplifiedResults = new Map<string, ProbePointResult>()
    if (amplifiedJobs.length) {
      progressTotal += amplifiedJobs.length
      request.onProgress?.(completed, progressTotal)
      amplifiedResults = await runJobs(amplifiedJobs)
    }
    return buildSeries(phaseProbes, directResults, amplifiedJobs, amplifiedResults)
  }

  const attackProbes = probes.filter((probe) => probe.primaryDimension === 'attack')
  const defenseProbes = probes.filter((probe) => probe.primaryDimension === 'defense')
  const series: ProbeSeriesResult[] = []
  const attackSeries = await runPhase(attackProbes)
  if (!request.isCurrent()) return []
  series.push(...attackSeries)
  request.onPartialResults?.(series.slice())
  const defenseSeries = await runPhase(defenseProbes)
  if (!request.isCurrent()) return []
  series.push(...defenseSeries)
  request.onPartialResults?.(series.slice())
  return series
}
