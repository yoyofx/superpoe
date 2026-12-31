import { describe, it, expect } from 'vitest'
import { breakdown, reconcilePanel, revisedSlide, ringLines } from '../agent/resultModels'
import type { AgentTask } from '../types/agent'

describe('agent result views', () => {
  const old = { active: 'a', ids: ['a'], seen: 'a' }
  const row = (id: string) => ({ id, title: '技能诊断', question: id })
  it('clears stale results for a text-only turn except an explicitly pinned tab',()=>{
    const entries=[row('a'),{...row('b'),title:''}]
    const empty=reconcilePanel(old,entries)
    expect(empty).toMatchObject({active:'',ids:['a']})
    expect(reconcilePanel({...old,pinned:'a'},entries).active).toBe('a')
    expect(reconcilePanel(empty,[row('a'),row('b')]).active).toBe('b')
  })
  it('keeps the pinned result and caps history', () => {
    let state: ReturnType<typeof reconcilePanel> = { ...old, pinned: 'a' }
    const rows = [row('a')]
    for (let i = 0; i < 10; i++) {
      rows.push(row(String(i)))
      state = reconcilePanel(state, rows)
    }
    expect(state.active).toBe('a')
    expect(state.ids).toHaveLength(8)
    expect(state.seen).toBe('9')
    expect(state.ids).toContain('a')
  })
  it('ignores pending responses and closed entries', () => {
    expect(
      reconcilePanel({ ...old, ids: [], active: '' }, [row('a'), { ...row('b'), title: '' }]).active,
    ).toBe('')
  })
  it('clears deleted pins', () => {
    expect(reconcilePanel({ ...old, pinned: 'a' }, [row('b')])).toMatchObject({
      active: 'b',
      pinned: undefined,
    })
  })
  const lines = [
    'Firestorm · xml:1:8 · 战斗模式 COMBAT，逐个移除已装辅助并复算，保留原构筑。',
    '当前连法 · DPS 20.0（0.0%） · 每秒蓝耗未知',
    '去掉 Test · DPS 10.0（-50.0%） · 每秒耗蓝 3.0 / 回复 1.0 · 净值 -2.0',
    '仅为该技能的持续使用估算，未计其他技能并发、受击和药剂，不能保证不断蓝。',
  ]
  it('distinguishes missing mana from a deficit', () => {
    const data = breakdown(lines.join('\n'))
    expect(data?.rows[0].net).toBeNull()
    expect(data?.rows[1]).toMatchObject({ delta: -50, name: 'Test', net: -2 })
  })
  it('keeps unrecognized answers intact', () => {
    expect(breakdown(lines.slice(0, -1).join('\n'))).toBeUndefined()
    expect(breakdown(lines.join('\n') + '\n其他说明')).toBeUndefined()
  })
  it('supports historical and current ring rows and preserves disqualification', () => {
    const line = '左A / 右原装 · 10 divine · DPS 100 · EHP 未知 · 火冰电 70/75/75% · 溢出 0/0/0% · 降抗或降伤'
    for (const text of [line, line.replace('DPS', '余 10 · DPS')])
      expect(ringLines(text)[0]).toMatchObject({ right: '原装', reason: '降抗或降伤' })
  })
  it('only focuses a single changed page within one build revision', () => {
    function task(body: string, revision = 1): AgentTask {
      return {
        id: body,
        question: '',
        build: { contextId: 'b', revision, weaponSet: 1, name: 'b' },
        result: {
          status: 'answered',
          text: '',
          metrics: [],
          sources: [],
          project: {
            assets: [],
            plans: [],
            slides: ['first', body].map((id) => ({ id, title: id, body: id, notes: '' })),
          },
        },
      }
    }
    const before = task('old'),
      now = task('new')
    expect(revisedSlide([before, now], now)).toBe(1)
    expect(revisedSlide([task('old', 0), now], now)).toBe(0)
  })
})
