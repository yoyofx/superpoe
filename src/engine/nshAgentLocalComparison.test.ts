import { describe, expect, it, vi } from 'vitest'
import { encodeXmlToCode } from './buildCode'
import { isPobBuildClipboard } from '@/agent/core/pobItemInput'
import { compareAgentBuildCode } from '../../native/nsh-preview/ui/AgentLocalComparison'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { CalcResult } from '@/types/calc'

const current: AgentBuildSnapshot = {
  name: 'Current', revision: 5, weaponSet: 1, configOverrides: { enemyLevel: '83' },
  xml: '<PathOfBuilding2><Build/><Config><Input name="condition" string="current"/></Config></PathOfBuilding2>',
}
const data = (fullDps: number, ehp: number) => ({ FullDPS: fullDps, PowerStats: { TotalEHP: ehp } }) as unknown as CalcResult
function candidateCode() {
  let state = 12345
  const text = Array.from({ length: 800 }, () => { state = (state * 1664525 + 1013904223) >>> 0; return 'abcdefghijklmnopqrstuvwxyz0123456789'[state % 36] }).join('')
  return encodeXmlToCode(`<PathOfBuilding2><Build note="${text}"/><Config><Input name="condition" string="candidate"/></Config></PathOfBuilding2>`)
}

describe('NSH assistant build-code comparison', () => {
  it('calculates both builds with current config, and reports numeric deltas', async () => {
    const code = candidateCode()
    expect(isPobBuildClipboard(code)).toBe(true)
    const calculate = vi.fn().mockResolvedValueOnce({ success: true, data: data(100, 50) }).mockResolvedValueOnce({ success: true, data: data(160, 40) })
    const result = await compareAgentBuildCode(current, code, calculate, new AbortController().signal)
    expect(result).toEqual({ kind: 'build', metrics: [
      { key: 'FullDPS', before: 100, after: 160, delta: 60, percent: 60 },
      { key: 'TotalEHP', before: 50, after: 40, delta: -10, percent: -20 },
    ] })
    const [first, second] = calculate.mock.calls.map(([request]) => request)
    expect(first.xml).toBe(current.xml)
    expect(second.xml).toContain('string="current"')
    expect(second.xml).not.toContain('string="candidate"')
    expect(second.configOverrides).toEqual(current.configOverrides)
    expect(second.calcMode).toBe('COMBAT')
  })

  it('rejects malformed or oversized build codes before calculation', async () => {
    const calculate = vi.fn()
    expect(await compareAgentBuildCode(current, 'eJ' + 'a'.repeat(100), calculate, new AbortController().signal)).toEqual({ kind: 'error', reason: 'invalid-build' })
    expect(await compareAgentBuildCode(current, 'eJ' + 'a'.repeat(1_000_001), calculate, new AbortController().signal)).toEqual({ kind: 'error', reason: 'invalid-build' })
    expect(calculate).not.toHaveBeenCalled()
  })

  it('stops before the second calculation when cancelled', async () => {
    const controller = new AbortController()
    const calculate = vi.fn().mockImplementation(async () => { controller.abort(); return { success: true, data: data(1, 1) } })
    await expect(compareAgentBuildCode(current, candidateCode(), calculate, controller.signal)).rejects.toThrow()
    expect(calculate).toHaveBeenCalledTimes(1)
  })
})
