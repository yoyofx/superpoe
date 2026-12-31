// Run after build:electron:main. Real sidecar, no model or user data.
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { AgentService } from '../dist-electron/electron/agent/agentService.js'
import { deflateSync } from 'node:zlib'
import { createLab, skillChoices, revise } from '../dist-electron/src/agent/core/lab.js'
import { getPowerStatValue } from '../dist-electron/src/engine/calculationMetrics.js'
import { createAgentBuildTools } from '../dist-electron/electron/agent/agentBuildTools.js'
import { createTrialQueue } from '../dist-electron/electron/agent/trialQueue.js'
const xml = readFileSync('scripts/spec/fixtures/stormweaver.xml', 'utf8')
const folder = process.platform === 'darwin' ? 'darwin-arm64' : process.platform + '-' + process.arch
const child = spawn(
  resolve('native/bin', folder, process.platform === 'win32' ? 'luajit.exe' : 'luajit'),
  [resolve('native/pob-lua-runner.lua'), resolve('public/pob-lua'), resolve('public/superpoe-lua')],
  { cwd: resolve('public/pob-lua'), windowsHide: true },
)
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const timeout = setTimeout(() => child.kill(), 60000)
let id = 0
async function request(type, payload) {
  child.stdin.write(JSON.stringify({ type, id: ++id, payload }) + '\n')
  const reply = JSON.parse((await lines.next()).value)
  assert.equal(reply.id, id)
  assert.equal(reply.data.success, true)
  return reply.data
}
try {
  assert.equal(JSON.parse((await lines.next()).value).type, 'ready')
  const choices = skillChoices(xml, 1)
  const ranked = await request('rankSkills', { xml, groupIds: choices.map((g) => g.id) })
  const chosen = ranked.data.filter((g) => g.valid && g.dps > 0).sort((a, b) => b.dps - a.dps)[0]
  assert.ok(chosen)
  const evaluate = createLab(
    { xml, weaponSet: 1, configOverrides: {} },
    (q) => request('calculate', q),
    new AbortController().signal,
  )
  const base = await evaluate(xml, chosen.groupId)
  assert.equal(base.FullDPS, null)
  const dual = await new Promise((resolve) => {
    const agent = new AgentService(
      (q) => request('calculate', q),
      (conversation) => {
        const result = conversation.tasks[0]?.result
        if (result && result.status !== 'running') resolve(result)
      },
    )
    agent.ask({
      text: '',
      build: {
        xml,
        name: 'fixture',
        revision: 1,
        weaponSet: 1,
        configOverrides: {},
        damageBasis: 'group:' + chosen.groupId,
      },
      comparisonCode: deflateSync(xml).toString('base64url'),
    })
  })
  assert.equal(dual.status, 'build-comparison')
  assert.equal(dual.metrics[0].key, 'SkillDPS')
  assert.equal(dual.metrics[0].before, base.SkillDPS)
  assert.ok(dual.metrics.every((row) => Math.abs(row.delta) < 1e-6))
  assert.deepEqual(dual.detail[0], dual.detail[1])
  console.log('Same-build parity', dual.skill, dual.metrics.length, dual.detail[0].equipment.length)
  const fullXml = xml.replaceAll('includeInFullDPS="nil"', 'includeInFullDPS="true"')
  const full = await evaluate(fullXml, chosen.groupId)
  console.log({ full: full.FullDPS, single: full.SkillDPS })
  assert.ok(full.FullDPS > 0)
  assert.equal((await evaluate(fullXml)).SkillDPS, null)
  await assert.rejects(evaluate(xml, 'xml:1:99999'), /技能组已变更/)
  // Only one reader may consume the native response stream at any time.
  const order = []
  let pending = true
  const input = { xml, calcMode: 'COMBAT', skillGroupId: chosen.groupId, characterOnly: false, configOverrides: {} }
  const queue = createTrialQueue(
    async (q) => {
      order.push(q.configOverrides.enemyIsBoss)
      return request('calculate', q)
    },
    () => pending,
  )
  const cancel = new AbortController()
  const queued = ['Boss', 'Pinnacle', 'Uber'].map((enemyIsBoss, i) =>
    queue({ ...input, configOverrides: { enemyIsBoss } }, i === 1 ? cancel.signal : undefined),
  )
  const cancelled = assert.rejects(queued[1], { name: 'AbortError' })
  const active = request('calculate', input)
  cancel.abort()
  await cancelled
  await active
  order.push('foreground')
  pending = false
  const [boss, uber] = await Promise.all([queued[0], queued[2]])
  assert.deepEqual(order, ['foreground', 'Boss', 'Uber'])
  const values = [boss, uber].map((r) => getPowerStatValue(r.data, 'TotalEHP'))
  console.log(values)
  assert.ok(values[0] > values[1] && values[1] > 0)
  console.log({ order })
  function probe(damageBasis,dimension='attack',query='spell-damage') {
    const tools = createAgentBuildTools({
      build: { xml, weaponSet: 1, damageBasis, configOverrides: {} },
      language: 'zh-rCN',
      calculate: (q) => request('calculate', q),
      baseline: async () => (await request('calculate', input)).data,
      signal: new AbortController().signal,
      addAction() {},
      publishStage() {},
    })
    return tools
      .find((t) => t.schema.function.name === 'compare_affix_investment')
      .invoke({dimension,query})
  }
  assert.equal((await probe()).error, 'select_damage_basis')
  const probeResult = await probe('group:' + chosen.groupId)
  console.log(JSON.stringify(probeResult))
  assert.equal(probeResult.calculatedCount, 1)
  assert.equal(probeResult.tested[0].delta.baseline, base.SkillDPS)
  const defense=await probe('group:'+chosen.groupId,'defense','base-energy-shield')
  assert.equal(defense.metric,'TotalEHP')
  assert.equal(defense.tested[0].delta.baseline,base.TotalEHP)
  const scenarios = {}
  for (const enemyIsBoss of ['None', 'Boss', 'Pinnacle', 'Uber']) {
    const evaluateEnemy = createLab(
      { xml, weaponSet: 1, configOverrides: { enemyIsBoss } },
      (q) => request('calculate', q),
      new AbortController().signal,
    )
    const trial = await evaluateEnemy(xml, chosen.groupId)
    assert.ok(trial.SkillDPS > 0 && trial.TotalEHP > 0)
    scenarios[enemyIsBoss] = [trial.SkillDPS, trial.TotalEHP]
  }
  console.log({ scenarios })
  assert.notDeepEqual(scenarios.None, scenarios.Uber)
  assert.deepEqual(await evaluate(xml, chosen.groupId), base)
  const copy = revise(xml, { level: 99 })
  const result = await evaluate(copy.xml, chosen.groupId)
  console.log({ group: chosen.groupId, base: base.SkillDPS, after: result.SkillDPS, ehp: result.TotalEHP })
  assert.ok(base.SkillDPS > 0 && result.SkillDPS > 0 && result.TotalEHP > 0)
  assert.notEqual(copy.xml, xml)
  assert.equal((await evaluate(xml)).SkillDPS, null)
} finally {
  clearTimeout(timeout)
  child.kill()
}
