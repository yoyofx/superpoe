// node scripts/check_agent_archive.mjs <app.asar> <folder containing node_modules/playwright-core>
import { createRequire } from 'node:module'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const { chromium } = createRequire(path.resolve(process.argv[3], 'package.json'))('playwright-core')
const archive = path.resolve(process.argv[2])

const { extractFile } = await import('@electron/asar')
const b = await chromium.launch({ channel: 'msedge', headless: true })
try {
  const page = await b.newPage({ viewport: { width: 1280, height: 810 } })
  const types = {
    html: 'text/html',
    json: 'application/json',
    js: 'text/javascript',
    css: 'text/css',
    woff2: 'font/woff2',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    wasm: 'application/wasm',
  }
  await page.route('**/*', async (r) => {
    const u = new URL(r.request().url())
    if (u.origin !== 'http://localhost:4119') return r.abort()
    const key = decodeURIComponent(u.pathname).slice(1) || 'index.html'
    try {
      const data = extractFile(archive, path.join('dist', key))
      await r.fulfill({ body: data, contentType: types[key.split('.').pop()] || 'application/octet-stream' })
    } catch {
      await r.fulfill({ status: 404 })
    }
  })
  page.on('pageerror', (e) => console.log('app error', e.message.slice(0, 130)))
  await page.goto('http://localhost:4119/')
  page.setDefaultTimeout(35000)
  const click = (t) => page.getByText(t, { exact: true }).first().click()
  await click('AI 工作台')
  await page.locator('.desk-input textarea').waitFor({state:'visible'})
  await page.getByPlaceholder('搜索名称或 ID').fill('电火花')
  await page.locator('.desk aside:last-child button').filter({ hasText: 'SparkPlayer' }).first().click()
  console.log('skill', await page.locator('.kw-detail small[title="SparkPlayer"]').innerText())
  await page.evaluate(() => {
    window.pob2Market = {
      listLibrary: async () => [{ id: 'test', view: { name: '对照物A' }, tags: ['戒指'], updatedAt: '1' }],
      getSidebar: async () => ({ searches: [] }),
    }
  })
  await page.locator('.desk-nav button').click()
  async function diagnostic() {
    const download = page.waitForEvent('download')
    await page.getByLabel('随包资料更多操作').click()
    await click('导出诊断报告')
    const file = await download
    const { manifest, report } = JSON.parse(readFileSync(await file.path(), 'utf8'))
    assert.ok(manifest && report)
    return { manifest, report }
  }
  const first = await diagnostic()
  await click('允许本次索引')
  await page.getByText(/装备 · 对照物A/).waitFor()
  await page.evaluate(
    () =>
      (window.pob2Market.listLibrary = async () => [
        { id: 'test', view: { name: '对照物B' }, tags: ['项链'], updatedAt: '2' },
      ]),
  )
  await click('同步变更')
  await page.getByText(/装备 · 对照物B/).waitFor()
  await click('撤销并清理索引')
  if (await page.getByText(/装备 · 对照物B/).count()) throw Error('leak')
  console.log('personal index revoked')
  await page.getByLabel('随包资料更多操作').click()
  await click('验证完整性')
  await page.waitForTimeout(5200)
  console.log(await page.locator('.kw-top').textContent())
  await page.getByText('随包资料校验通过', { exact: false }).first().waitFor({ state: 'attached' })
  console.log('verified')
  await page.getByLabel('随包资料更多操作').click()
  await click('清理随包索引')
  await click('确认清理')
  await page.getByText('随包索引已清理，下次进入自动重建', { exact: true }).first().waitFor()
  await page.reload()
  await click('AI 工作台')
  await page.locator('.desk-input textarea').waitFor({state:'visible'})
  await page.getByPlaceholder('搜索名称或 ID').fill('Spark')
  await page.locator('.desk aside:last-child button').filter({ hasText: 'SparkPlayer' }).first().waitFor()
  await page.locator('.desk-nav button').click()
  const second = await diagnostic()
  assert.deepEqual(first.manifest, second.manifest)
  assert.deepEqual(first.report, second.report)
  console.log('restored with identical input manifest and report')
} finally {
  await b.close()
}
