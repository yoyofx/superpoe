// node scripts/check_agent_prototype.mjs <directory with playwright-core>
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const { chromium } = createRequire(resolve(process.argv[2] || '.', 'package.json'))('playwright-core')
const b = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const errors = []
  for (const test of [checkMap, checkShop]) {
    const p = await b.newPage({ viewport: { width: 1300, height: 810 } })
    p.setDefaultTimeout(6000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('requestfailed', (r) => errors.push(r.url().slice(0, 120)))
    await p.goto(pathToFileURL(resolve('docs/ai-agent/exports/SuperPoE2-AI.html')).href)
    const act = (t) =>
      p
        .locator('[data-do="' + t + '"]')
        .last()
        .click()
    const say = async (t) => {
      await p.fill('#question', t)
      await p.press('#question', 'Enter')
      await p.evaluate(() => finishJob())
    }
    await test(p, act, say)
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await b.close()
}
async function checkMap(p, act, say) {
  const results = await p.evaluate(() => {
    const names = Object.keys(sceneNames),
      failures = []
    for (const key of names) {
      try {
        go(key)
        if (job) finishJob()
        if (!popup.open && !$('thread').textContent.trim()) failures.push(key)
      } catch (e) {
        failures.push(key + e.message)
      }
    }
    return { n: names.length, failures }
  })
  console.log(results)
  assert.equal(results.n, 67)
  assert.deepEqual(results.failures, [])
  await p.evaluate(() => go('knowledgeHub'))
  await act('flow:allow')
  await act('flow:download')
  await act('flow:fail')
  await act('flow:retry')
  await p.waitForTimeout(1450)
  assert.equal(await p.evaluate(() => kb.extra), true)
  await p.evaluate(() => go('blank'))
  await say('帮我看看为什么总被秒')
  await say('用当前构筑')
  assert.ok((await p.innerText('#thread')).includes('17 个百分点'))
  await p.evaluate(() => go('pathing'))
  await p.evaluate(() => finishJob())
  await p.evaluate(() => map())
  console.log(
    await p.evaluate(() => [
      document.documentElement.scrollWidth,
      innerWidth,
      $('popup').scrollHeight,
      $('popup').clientHeight,
    ]),
  )
}
async function checkShop(p, act, say) {
  const last = async (r) => assert.match(await p.locator('#thread article').last().innerText(), r)
  await act('say:equip')
  await p.evaluate(() => finishJob())
  await last(/官方集市/)
  await last(/灰烬\s*行靴/)
  for (const [t, re] of [
    ['预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？', /混沌抗性从 42%/],
    ['只有 50 神圣',/幽夜/],
    ['预算 3 神圣，换鞋补满火抗', /火抗从 58%/],
    ['只有 2 神圣', /没有能验证/],
    ['可以掉 5% 伤害，尽量省钱', /选 暮影/],
    ['提高到 3 神圣，不掉伤害', /选 灰烬/],
    ['模拟登录失效', /需要登录/],
    ['模拟登录后继续搜索', /选 灰烬/],
    ['模拟商品下架', /已下架/],
    ['按原条件重新搜索', /没有能验证/],
    ['从仓库看看鞋', /装备仓库/],
    ['没选主技能，怎么比较装备', /光环/],
    ['用 Full DPS', /140 万/],
    ['还剩 3 点天赋，怎么加？', /闪电伤害/],
    ['换稳一点的路线', /生存路线/],
    ['规划到 100 级', /100/],
    ['帮我做一份PPT', /6 页/],
  ]) {
    console.log(t)
    await say(t)
    await last(re)
  }
  await p.evaluate(() => flowAction('studio'))
  await act('flow:page-5')
  await p.fill('#mark', '天赋')
  await act('flow:publish')
  const dl = p.waitForEvent('download', { timeout: 12000 })
  await act('flow:export')
  const file = await dl
  assert.match(file.suggestedFilename(), /\.pptx$/)
  assert.equal(await file.failure(), null)
  console.log('downloaded')
}
