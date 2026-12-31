import type { AgentSettingsStore } from './agentSettings.js'
import { runAgentLoop } from './agentLoop.js'
import type { CatalogReader } from '../../src/types/agentKnowledge.js'

// Explicit developer opt-in only. No active build, player data, history, or external lookup.
export async function verifyProvider(store: AgentSettingsStore, read: CatalogReader) {
  const deep = process.env.SUPERPOE_SMOKE_MODE === 'deep'
  const start = Date.now()
  const trace = { reviews: 0, merged: false, calls: 0, tools: [] as string[], lookups: 0 }
  const signal = AbortSignal.timeout(deep ? 150000 : 60000)
  try {
    const provider = store.getModelProvider()
    if (!provider) return console.info('[agent-smoke] unconfigured')
    const answer = await runAgentLoop({
      question: {
        text: '请只使用随包知识库检索 SparkPlayer，告诉我这个技能的英文名和实体 ID。',
        policy: {
          mode: deep ? 'deep' : 'auto',
          goal: 'balanced',
          budget: 0,
          currency: 'divine',
          history: false,
          online: false,
          library: false,
        },
      },
      language: 'zh-rCN',
      history: [],
      signal,
      provider: {
        async complete(q, signal) {
          trace.calls++
          if (q.messages[0]?.content?.includes('Review only ')) trace.reviews++
          if (q.messages[0]?.content?.includes('Reconcile the reviews')) trace.merged = true
          const answer = await provider.complete(q, signal)
          for (const c of answer.tool_calls ?? []) trace.tools.push(c.function.name)
          return answer
        },
      },
      calculate: async () => ({ success: false }),
      publishStage: () => {},
      workflow: {
        listEquipment: () => [],
        realm: () => 'global',
        readCatalog: async (q, s) => {
          trace.lookups++
          return read(q, s)
        },
      },
    })
    console.info(
      '[agent-smoke]',
      JSON.stringify({
        ...trace,
        elapsed: Date.now() - start,
        status: answer.status,
        reason: answer.status === 'model-error' ? answer.reason : undefined,
        cited: answer.sources.some((s) => s.entity?.id === 'SparkPlayer'),
        correct: answer.status === 'answered' && /SparkPlayer/i.test(answer.text),
      }),
    )
  } catch (e) {
    console.info('[agent-smoke] failed', e instanceof Error ? e.name : 'unknown')
  }
}

import type { AgentService } from './agentService.js'
import type { AgentTaskResult } from '../../src/types/agent.js'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Development-only smoke. Separate conversation, public fixture, no saved player history.
export async function verifyJourneys(create: (publish: ConstructorParameters<typeof AgentService>[1]) => AgentService) {
  const fixture = await readFile('scripts/spec/fixtures/stormweaver.xml', 'utf8')
  const xml = fixture.replace(
    /<Tree[^>]*>[\s\S]*?<\/Tree>/,
    '<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>',
  )
  const build = {
    xml,
    configOverrides: {},
    weaponSet: 1 as const,
    revision: 0,
    name: 'Demo',
    slots: [{ name: 'Boots', itemId: '11', itemSetId: '1', raw: 'Sekhema Sandals', itemName: 'Sekhema Sandals' }],
  }
  for (const [index, text] of [
    '预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？',
    '还有 3 点天赋，怎么提高生存？',
    '战斗和无增益的有效生命差多少？',
  ].entries()) {
    const result = await new Promise<AgentTaskResult>((resolve) => {
      const service = create((c) => {
        const task = c.tasks[0]
        if (task && task.result.status !== 'running') resolve(task.result)
      })
      service.ask(
        {
          text,
          build,
          policy: {
            mode: 'auto',
            goal: 'balanced',
            history: false,
            online: index === 0,
            library: false,
            budget: 0,
            currency: 'divine',
          },
        },
        'zh-rCN',
      )
    })
    // Opt-in fixture replay for visual inspection. Only public sample questions and product results.
    const folder = process.env.SUPERPOE_JOURNEY_OUTPUT
    if (folder) await writeFile(join(folder, 'sample-'+index+'.json'), JSON.stringify({question:text,id:'sample-'+index,result}),{flag:'wx'})
    const market = 'offers' in result ? result.offers : undefined
    const project = 'project' in result ? result.project : undefined
    console.info(
      '[agent-journey]',
      JSON.stringify({
        index,
        status: result.status,
        reason: 'reason' in result ? result.reason : undefined,
        error: market?.error,
        fetched: market?.fetched,
        assessed: market?.assessed,
        plans: project?.plans.length,
        charts: project?.charts?.length,
        asksToEnable: result.status === 'answered' && /开启.*市场|开启.*集市|开通.*市场/.test(result.text),
      }),
    )
    if (result.status !== 'answered') break
  }
}
