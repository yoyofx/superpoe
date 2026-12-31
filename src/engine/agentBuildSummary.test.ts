import { describe, expect, it, vi } from 'vitest'
import { AgentService, parseAgentQuestion } from '../../electron/agent/agentService'
import { readBuildEhp } from '@/agent/core/tools/buildSummary'
import type { AgentBuildSnapshot } from '@/types/agent'
import type { CalcApiResponse, CalcResult } from '@/types/calc'

const snapshot: AgentBuildSnapshot = {
  name: 'Stormweaver',
  revision: 8,
  weaponSet: 2,
  profileName: 'Boss',
  xml: '<PathOfBuilding/>',
  configOverrides: { enemyLevel: 82 },
}

const response = (stats: Partial<CalcResult> & { TotalEHP?: number }): CalcApiResponse => ({
  success: true,
  data: stats as CalcResult,
})

describe('assistant build summary', () => {
  it('shares the defence analysis stat precedence and distinguishes zero from missing data', async () => {
    const calculate = vi.fn()
      .mockResolvedValueOnce(response({ TotalEHP: 0, PowerStats: { TotalEHP: 320 } }))
      .mockResolvedValueOnce(response({ PowerStats: { TotalEHP: 320 } }))
      .mockResolvedValueOnce(response({}))

    expect(await readBuildEhp(snapshot, calculate)).toBe(0)
    expect(calculate).toHaveBeenCalledWith({ xml: snapshot.xml, calcMode: 'COMBAT', characterOnly: false, configOverrides: { enemyLevel: 82 } })
    expect(await readBuildEhp(snapshot, calculate)).toBe(320)
    expect(await readBuildEhp(snapshot, calculate)).toBeNull()
  })

  it.each(['我现在 EHP 多少？', '当前 EHP', '我現在 EHP 多少？', 'What is my EHP?', '현재 EHP 얼마인가요?'])('routes %s and publishes result evidence without the build XML', async (text) => {
    const publish = vi.fn()
    const agent = new AgentService(async () => response({ TotalEHP: 1202 }), publish, () => '0.23.0')
    agent.ask(parseAgentQuestion({ text, build: snapshot }))
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 1 }))
    await vi.waitFor(() => expect(agent.getConversation().tasks[0].result.status).toBe('complete'))

    expect(agent.getConversation().tasks[0]).toMatchObject({
      build: { name: 'Stormweaver', revision: 8, profileName: 'Boss', weaponSet: 2 },
      result: { status: 'complete', evidence: { metric: 'TotalEHP', source: 'PoB2', version: '0.23.0', value: 1202 } },
    })
    expect(agent.getConversation().tasks[0].build).not.toHaveProperty('xml')
    expect(agent.getConversation().tasks[0].build).not.toHaveProperty('configOverrides')
  })

  it('accepts an EHP retry after cancel and ignores the cancelled calculation result', async () => {
    const pending: Array<(result: CalcApiResponse) => void> = []
    const calculate = vi.fn(() => new Promise<CalcApiResponse>((resolve) => { pending.push(resolve) }))
    const agent = new AgentService(calculate, () => {})
    const question = { text: 'ehp', build: snapshot }
    agent.ask(question)
    agent.cancel(agent.getConversation().tasks[0].id)
    agent.ask(question)
    expect(calculate).toHaveBeenCalledTimes(2)
    expect(agent.getConversation().tasks.map(({ result }) => result.status)).toEqual(['cancelled', 'running'])

    pending[0](response({ TotalEHP: 42 }))
    await new Promise((resolve) => setImmediate(resolve))
    expect(agent.getConversation().tasks.map(({ result }) => result.status)).toEqual(['cancelled', 'running'])
    pending[1](response({ TotalEHP: 890 }))
    await vi.waitFor(() => expect(agent.getConversation().tasks[1].result).toMatchObject({ status: 'complete', evidence: { value: 890 } }))
  })

  it('expects an open build and reports failed calculations', async () => {
    const calculate = vi.fn().mockRejectedValue(new Error('sidecar unavailable'))
    const agent = new AgentService(calculate, () => {})
    agent.ask({ text: 'ehp' })
    agent.ask({ text: 'What is deflection?', build: snapshot })
    expect(calculate).not.toHaveBeenCalled()
    expect(agent.getConversation().tasks.map(({ result }) => result.status)).toEqual(['needs-build', 'unsupported'])
    agent.ask({ text: 'ehp', build: snapshot })
    await vi.waitFor(() => expect(agent.getConversation().tasks[2].result.status).toBe('unavailable'))
  })
})
