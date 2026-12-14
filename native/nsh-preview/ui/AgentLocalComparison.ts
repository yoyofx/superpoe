import { decodeCodeToXml } from '@/engine/buildCode'
import { getPowerStatValue } from '@/engine/calculationMetrics'
import { getPobXmlDirectChildren, parsePobXml, serializePobXml } from '@/engine/pobXmlAst'
import { isPobBuildClipboard, MAX_AGENT_BUILD_CODE_LENGTH } from '@/agent/core/pobItemInput'
import type { AgentBuildSnapshot, AgentEquipmentResult } from '@/types/agent'
import type { CalcResult } from '@/types/calc'

export type AgentLocalComparison =
  | { kind: 'items'; candidates: AgentEquipmentResult[]; slot?: string }
  | { kind: 'build'; metrics: Array<{ key: string; before: number; after: number; delta: number; percent?: number }> }
  | { kind: 'error'; reason: 'invalid-build' | 'unavailable' }

type Calculate = (request: { xml: string; characterOnly: false; configOverrides: AgentBuildSnapshot['configOverrides']; calcMode: 'COMBAT' }) => Promise<{ success: boolean; data?: CalcResult; error?: unknown }>

export async function compareAgentBuildCode(build: AgentBuildSnapshot, code: string, calculate: Calculate, signal: AbortSignal): Promise<AgentLocalComparison> {
  let xml: string
  try {
    if (code.length > MAX_AGENT_BUILD_CODE_LENGTH || !isPobBuildClipboard(code)) return { kind: 'error', reason: 'invalid-build' }
    const source = parsePobXml(build.xml)
    const candidate = parsePobXml(decodeCodeToXml(code, 10_000_000))
    const config = getPobXmlDirectChildren(source.root, 'Config')
    candidate.root.children = candidate.root.children.filter(node => node.kind !== 'element' || node.elem !== 'Config')
    candidate.root.children.push(...config)
    xml = serializePobXml(candidate)
  } catch { return { kind: 'error', reason: 'invalid-build' } }
  const run = (value: string) => calculate({ xml: value, characterOnly: false, configOverrides: build.configOverrides, calcMode: 'COMBAT' })
  signal.throwIfAborted()
  const before = await run(build.xml)
  signal.throwIfAborted()
  if (!before.success || before.error || !before.data) return { kind: 'error', reason: 'unavailable' }
  const after = await run(xml)
  signal.throwIfAborted()
  if (!after.success || after.error || !after.data) return { kind: 'error', reason: 'invalid-build' }
  const metrics = ['FullDPS', 'TotalEHP', 'Life', 'EnergyShield', 'PhysicalMaximumHitTaken', 'FireMaximumHitTaken', 'ColdMaximumHitTaken', 'LightningMaximumHitTaken', 'ChaosMaximumHitTaken'].flatMap(key => {
    const first = getPowerStatValue(before.data, key), second = getPowerStatValue(after.data, key)
    if (first === null || second === null) return []
    const delta = second - first
    return [{ key, before: first, after: second, delta, percent: first > 0 ? delta / first * 100 : undefined }]
  })
  return metrics.length ? { kind: 'build', metrics } : { kind: 'error', reason: 'unavailable' }
}
