import type { AgentBuildSnapshot, AgentTaskResult } from '../../types/agent.js'
import type { ModelMessage } from './modelProtocol.js'

export interface ModelHistoryTurn {
  modelScope?: string
  question: string
  result: AgentTaskResult
}

export const AGENT_SESSION_TASK_LIMIT = 40

/** Input to the platform's SHA-256 implementation. Only the digest is persisted. */
export function buildHistoryScopeInput(build: AgentBuildSnapshot): string {
  const overrides = Object.entries(build.configOverrides).sort(([first], [second]) => first.localeCompare(second))
  return JSON.stringify([build.buildId || build.name, build.weaponSet, overrides]) + build.xml
}

const MODEL_HISTORY_TOKEN_BUDGET = 24_000

function estimateTokens(text: string): number {
  const asciiLength = text.replace(/[^\x00-\x7F]/g, '').length
  return Math.ceil(asciiLength / 3 + (text.length - asciiLength) * 1.25) + 6
}

export function modelHistory(tasks: readonly ModelHistoryTurn[], scope: string): ModelMessage[] {
  const turns: [ModelMessage, ModelMessage][] = []
  let remaining = MODEL_HISTORY_TOKEN_BUDGET
  for (let index = tasks.length - 1; index >= 0; index--) {
    const { modelScope, question, result } = tasks[index]
    if (modelScope !== scope || result.status !== 'answered' || typeof result.text !== 'string') continue
    const evidence = new Map(result.metrics?.map(({ metric, value }) => [metric, value]))
    const answer = result.text.replace(/\[\[metric:(\w+)\]\]/g, (token, key: string) => String(evidence.get(key) ?? token))
    const cost = estimateTokens(question) + estimateTokens(answer)
    if (cost > remaining) break
    remaining -= cost
    turns.push([{ role: 'user', content: question }, { role: 'assistant', content: answer }])
  }
  return turns.reverse().flat()
}
