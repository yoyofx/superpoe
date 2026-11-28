import { describe, expect, it } from 'vitest'
import { defaultFilterPlan } from './filterPlanDefaults.js'
import { decodeFilterShareCode, encodeFilterShareCode } from './filterShareCode.js'

describe('filterShareCode', () => {
  it('round-trips a plan', () => {
    const plan = defaultFilterPlan()
    plan.rules[0].name = '规则 1'
    const code = encodeFilterShareCode('我的方案', plan)
    expect(code.startsWith('POE2F')).toBe(true)
    const decoded = decodeFilterShareCode(code)
    expect(decoded.name).toBe('我的方案')
    expect(decoded.plan).toEqual(plan)
  })

  it('survives whitespace added by copy-paste', () => {
    const code = encodeFilterShareCode('测试', defaultFilterPlan())
    expect(() => decodeFilterShareCode(`  ${code.slice(0, 8)} ${code.slice(8, 20)}\n${code.slice(20)} `)).not.toThrow()
  })

  it('rejects malformed input', () => {
    expect(() => decodeFilterShareCode('POE2F!!!')).toThrow()
    expect(() => decodeFilterShareCode('XXXX')).toThrow()
    expect(() => decodeFilterShareCode('POE2F' + btoa('not json'))).toThrow()
  })
})
