// npm install --prefix <temp> playwright-core
// node scripts/check_agent_ui.mjs <temp>
import { createServer } from 'vite'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const require = createRequire(resolve(process.argv[2] || '.', 'package.json'))
const { chromium } = require('playwright-core')
// Replace only the login provider for this isolated Vite test. Never use a real account.
const server = await createServer({
  cacheDir: 'node_modules/.vite-agent-check',
  optimizeDeps: { include: ['wasmoon'] },
  plugins: [
    {
      name: 'agent-test-owner',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('/components/AuthGate.tsx')) return
        return code.replace(
          'if (!AUTH_ENABLED) return <AuthContext.Provider value={disabledAuthContext}>',
          `
 const [testOwner,setTestOwner]=useState('fixture-a')
 useEffect(()=>{window.changeTestOwner=setTestOwner},[])
 if (!AUTH_ENABLED) return <AuthContext.Provider value={{...disabledAuthContext,user:{id:testOwner}}}>`,
        )
      },
    },
  ],
  server: { watch:null, hmr:false, host: '127.0.0.1', port: 5194, strictPort: true },
})
const b = await chromium.launch({ channel: 'msedge', headless: true })
try {
  await server.listen()
  const q = await b.newPage({ viewport: { width: 520, height: 320 } })
  await q.addInitScript(() => {
    window.check = { sent: 0, closed: 0, opened: 0 }
    window.pob2AgentQuick = {
      getContext: async () => ({ language: 'zh-rCN' }),
      getConversation: async () => ({ revision: 1, sessionId: 'x', sessions: [], tasks: [] }),
      onConversation: () => () => {},
      onContext: (listener) => {
        window.switchLanguage = (language) => listener({ language })
        return () => {}
      },
      ask: async () => {window.check.sent++},
      close: async () => {
        window.check.closed++
      },
      openPanel: async () => {
        window.check.opened++
      },
    }
  })
  await q.goto('http://127.0.0.1:5194/?surface=agent-quick')
  const field = q.getByLabel('问题', { exact: true })
  await field.fill('感电')
  await field.press('Enter')
  await q.waitForFunction(()=>window.check.sent===1)
  assert.equal(await q.getByText('确认发送').count(),0)
  assert.equal(await field.inputValue(),'')
  await q.getByLabel('在助手中继续').click()
  await field.press('Escape')
  assert.deepEqual(await q.evaluate(() => window.check), { sent: 1, opened: 1, closed: 1 })
  console.log('quick direct send, resume and ESC passed')
  for (const [language, label, confirm] of [
    ['en', 'Question', 'Confirm send'],
    ['zh-rTW', '問題', '確認傳送'],
    ['ko-KR', '질문', '전송 확인'],
  ]) {
    await q.evaluate((lang) => window.switchLanguage(lang), language)
    const box = q.getByLabel(label, { exact: true })
    await box.fill('Spark')
    await box.press('Enter')
    assert.equal(await q.getByText(confirm, { exact: true }).count(),0)
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    assert.equal(await box.inputValue(), '')
  }
  assert.equal(await q.evaluate(() => window.check.sent), 4)
  console.log('four-language quick send passed')
  await q.close()
  for (const width of [1280, 780]) {
    const p = await b.newPage({ viewport: { width, height: 810 } })
    const errors = []
    p.on('pageerror', (err) => errors.push(err.message))
    if(process.argv.includes('--scroll-only'))await p.addInitScript(()=>{
      const session={sessionId:'one',sessions:[{id:'one',title:'测试'}]}
      const trace={plan:[],pending:[],revised:false,attempts:Array.from({length:6},(_,i)=>({tool:'search_entities',ok:true,input:'Spark',output:'2',outcome:i===2?'empty':'success'}))}
      window.pob2Agent={
        updateContext:async()=>{},onSnapshotRequested:()=>()=>{},onOpenPanel:()=>()=>{},
        getSettings:async()=>({model:{model:'demo',baseUrl:'https://example.invalid/v1',hasApiKey:true},shortcut:{enabled:false,accelerator:'Ctrl+Q'}}),
        getConversation:async()=>({...session,revision:1,tasks:[]}),
        onConversation:listener=>{
          window.pushAnswer=revision=>listener({...session,revision,tasks:[{id:'first',question:'技能',result:revision===2?
            {status:'running',preview:{metrics:[],sources:[],trace}}:
            {status:'answered',metrics:[],sources:[],trace,text:'**测试**技能资料及装备对比。\n\n'.repeat(90)}}]})
          return ()=>{}
        },
      }
    })
    await p.goto('http://127.0.0.1:5194/')
    const click = (t) => p.getByText(t, { exact: true }).first().click()
    p.setDefaultTimeout(20000)
    await click('AI 工作台')
    await p.locator('.kw-chat .desk-input textarea').waitFor({ state: 'visible' })
    assert.equal(await p.locator('.kw-top button[aria-pressed=true]').innerText(), '智能对话')
    if(process.argv.includes('--depth-only')){
      await p.getByLabel('思考深度 · 标准').click()
      const panel=p.locator('.think-dialog')
      await panel.getByLabel('参数说明').click()
      for(const [name,tools] of [['极速',6],['快速',12],['标准',30],['深入',60],['专家',100],['极致',160],['自主探索',200]]){
        await panel.getByRole('button',{name,exact:true}).click()
        assert.ok((await panel.locator('section').innerText()).includes(tools+' 次'))
      }
      await panel.getByRole('button',{name:'专家',exact:true}).click()
      await panel.screenshot({path:process.env.TEMP+'/sp-depth-'+width+'.png'})
      const rect=await panel.boundingBox()
      assert.ok(rect.x>=0&&rect.y>=0&&rect.x+rect.width<=width&&rect.y+rect.height<=810)
      await panel.getByText('完成',{exact:true}).click()
      await p.reload()
      await click('AI 工作台')
      await p.getByLabel('思考深度 · 专家').click()
      await panel.getByText('仅本地',{exact:true}).click()
      await p.keyboard.press('Escape')
      await p.getByLabel('思考深度 · 仅本地').waitFor()
      await p.reload()
      await click('AI 工作台')
      await p.getByLabel('思考深度 · 仅本地').click()
      const local=panel.getByRole('switch',{name:'仅本地'})
      assert.equal(await local.getAttribute('aria-checked'),'true')
      assert.match(await panel.locator('.think-effects').innerText(),/官方集市[\s\S]*PoB[\s\S]*恢复「专家」/)
      await panel.screenshot({path:process.env.TEMP+'/sp-local-'+width+'.png'})
      await local.click()
      assert.equal(await local.getAttribute('aria-checked'),'false')
      assert.equal(await panel.locator('header strong').innerText(),'专家')
      await local.click()
      await panel.getByRole('button',{name:'快速',exact:true}).click()
      assert.equal(await local.getAttribute('aria-checked'),'false')
      await panel.getByText('完成',{exact:true}).click()
      await p.getByLabel('思考深度 · 快速').waitFor()
      assert.deepEqual(errors,[])
      console.log('Thinking levels passed',width)
      await p.close()
      continue
    }
    if(process.argv.includes('--scroll-only')){
      await p.waitForFunction(()=>window.pushAnswer!==undefined)
      await p.evaluate(()=>window.pushAnswer(2))
      await p.locator('.poe-agent-feedback').waitFor()
      if(width>1000){
        const calls=p.locator('.rp-side .ab-progress[open] .ab-call')
        await calls.first().waitFor()
        assert.equal(await calls.locator('pre:visible, code:visible').count(),0)
        await calls.locator('[class=ab-node] .lucide-check').first().waitFor()
        assert.ok(await calls.count()<6)
        await calls.nth(5).locator('.lucide-check').waitFor()
        assert.equal(await calls.locator('.lucide-check').count(),5)
        assert.equal(await calls.locator('.lucide-minus').count(),1)
        await calls.first().locator('summary').click()
        await calls.first().locator('pre').first().waitFor()
      }
      await p.evaluate(()=>window.pushAnswer(3))
      await p.locator('[data-typing]').waitFor()
      const log=p.locator('.desk-main>.desk-scroll')
      await p.waitForFunction(()=>document.querySelector('.desk-main>.desk-scroll').scrollTop>200)
      await log.evaluate(el=>el.scrollTop=30)
      await p.getByText('↓ 回到最新').waitFor()
      await p.waitForTimeout(350)
      assert.ok(await log.evaluate(el=>el.scrollTop<100))
      await click('↓ 回到最新')
      if(width<1000)await click('立即显示')
      await p.locator('[data-typing]').waitFor({state:'detached'})
      await p.waitForFunction(()=>{const el=document.querySelector('.desk-main>.desk-scroll');return el.scrollHeight-el.clientHeight-el.scrollTop<2},null,{timeout:3000}).catch(async e=>{
        console.log(await log.evaluate(el=>[el.scrollHeight,el.clientHeight,el.scrollTop,el.parentNode.innerText.includes('回到最新'),el.innerText.slice(-120)]))
        throw e
      })
      assert.equal(await log.locator('.ab-progress').count(),0)
      if(width>1000){
        await p.locator('.rp-side .ab-progress:not([open])>summary').click()
        await p.locator('.ab-call summary').first().click()
        await p.locator('.ab-call pre').first().waitFor()
      }
      assert.deepEqual(errors,[])
      console.log('Scroll and presentation passed',width)
      await p.close()
      continue
    }
    if (process.argv.includes('--entry-only')) {
      if (width < 1060) await p.getByLabel('切换会话列表').click()
      assert.equal(await p.locator('.desk-nav button').count(), 1)
      await p.locator('.desk-nav').getByText('知识库管理', { exact: true }).click()
      await p.locator('.kw-management .kw-manage').waitFor({state:'visible'})
      await click('浏览资料')
      await p.locator('.kw-search input').waitFor({state:'visible'})
      assert.equal(await p.locator('.kw-top button[aria-pressed=true]').innerText(), '知识库管理')
      await click('资料管理')
      await p.locator('.kw-chat').waitFor({ state: 'hidden' })
      await p.locator('.kw-top').getByText('智能对话', { exact: true }).click()
      await p.locator('.kw-chat .desk-input textarea').waitFor({ state: 'visible' })
      assert.deepEqual(errors, [])
      console.log('Chat entry and tab switching passed', width)
      await p.close()
      continue
    }
    const input = p.locator('.desk-input textarea')
    await input.fill('保留问题')
    await input.press('Shift+Enter')
    await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.equal(await input.inputValue(), '保留问题\n')
    await p.getByRole('button', { name: '天赋规划', exact: true }).press('Enter')
    const xml =
      '<PathOfBuilding2><Build/><Tree><Spec treeVersion="1_0" classId="0" nodes="13828,56651"/></Tree><Skills activeSkillSet="3"><SkillSet id="3"><Skill><Gem nameSpec="Spark"/><Gem nameSpec="Echo"/></Skill></SkillSet></Skills><Items activeItemSet="1"><Item id="1">Rarity: NORMAL\nGold Ring\nItem Level: 50</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>'
    await p.getByLabel('临时构筑码').fill(require('zlib').deflateSync(xml).toString('base64url'))
    await click('载入快照')
    await click('继续天赋规划')
    await p.locator('[data-intent=tree]:focus').waitFor()
    assert.equal(await input.inputValue(), '保留问题\n')
    await p.getByLabel('关闭实验室').click()
    await click('解除固定')
    await click('临时 BD')
    await p.getByLabel('临时构筑码').fill(require('zlib').deflateSync(xml).toString('base64url'))
    await click('载入快照')
    await p.getByText('解除固定', { exact: true }).waitFor()
    await p.getByLabel('对话伤害基准').selectOption({ index: 1 })
    for (const name of ['装备比较', '预算升级', '天赋规划']) {
      await click(name)
      await p.locator('.lab').waitFor()
      assert.equal(
        await p.evaluate(() => document.activeElement.dataset.intent),
        { 装备比较: 'gear', 预算升级: 'budget', 天赋规划: 'tree' }[name],
      )
      await p.getByLabel('关闭实验室').click()
    }
    assert.deepEqual(errors, [])
    const dimensions = await p
      .locator('.desk,.desk-main,.desk-main > .desk-scroll,.desk-input')
      .evaluateAll((els) => els.map((e) => [e.className, e.clientWidth, e.scrollWidth, e.clientHeight]))
    assert.equal(dimensions.length, 4)
    for (const [name, visible, total, height] of dimensions) assert.ok(total <= visible + 1 && height > 0, name)
    console.log(width, dimensions)
    if (width === 1280) {
      await p.evaluate(() => {
        window.pob2Market = {}
      })
      await click('预算升级')
      await p.getByLabel('组合预算').fill('12')
      await p.evaluate(() => {
        window.searchLog = []
        Object.assign(window.pob2Market, {
          preparePriceCheck: async ({ realm }) => ({
            realm,
            baseType: 'Gold Ring',
            modifiers: [
              { id: 'one', searchable: true, valueMode: 'numeric', lines: ['火焰抗性'] },
              { id: 'bad', searchable: false, lines: ['未知词缀'] },
            ],
          }),
          runPriceCheck: async (req) => {
            window.searchLog.push(req)
            return { total: 17, resolvedModifierCount: 1, unresolvedModifierCount: 0 }
          },
        })
      })
      await p.getByPlaceholder('赛季 ID').fill('test')
      await click('按当前装备搜索官方集市')
      await click('读取集市词缀')
      await p.getByRole('checkbox', { name: '火焰抗性' }).check()
      await p.getByPlaceholder('最低值（留空仅要求存在）').fill('25')
      await click('搜索官方集市')
      await p.getByText(/命中 17/).waitFor()
      const log = await p.evaluate(() => window.searchLog)
      if (log.length !== 1 || log[0].criteria.modifiers[0].min !== 25 || JSON.stringify(log).includes('PathOfBuilding'))
        throw Error('unexpected request')
      assert.deepEqual(log[0].criteria.xiletrade.trade.price, { max: 12, currency: 'divine' })
      assert.equal(log[0].leagueId, 'test')
      await p.getByLabel('关闭实验室').click()
      await click('预算升级')
      await click('按当前装备搜索官方集市')
      await click('读取集市词缀')
      assert.equal(await p.getByPlaceholder('最低值（留空仅要求存在）').inputValue(), '25')
      await p.getByLabel('关闭实验室').click()
      console.log('direct trade search, query constraints and restore passed')

      await p.getByRole('button',{name:'知识库管理',exact:true}).first().click()
      await p.evaluate(() => {
        window.pob2Market = {
          listLibrary: async () => [{ id: 'same', updatedAt: 'same', view: { name: '账户甲装备' }, tags: [] }],
          getSidebar: async () => ({ searches: [] }),
        }
      })
      await click('允许本次索引')
      await p.getByText('装备 · 账户甲装备').waitFor()
      await p.evaluate(() => {
        window.pob2Market.listLibrary = () =>
          new Promise((resolve) => {
            window.late = resolve
          })
      })
      await click('同步变更')
      await p.waitForFunction(() => !!window.late)
      await p.evaluate(() => window.changeTestOwner('fixture-b'))
      await p.getByText('允许本次索引', { exact: true }).waitFor()
      await p.evaluate(() => {
        window.pob2Market.listLibrary = async () => [
          { id: 'same', updatedAt: 'same', view: { name: '账户乙装备' }, tags: [] },
        ]
      })
      await click('允许本次索引')
      await p.getByText('装备 · 账户乙装备').waitFor()
      await p.evaluate(() => window.late([{ id: 'same', updatedAt: '2', view: { name: '账户甲迟到回复' }, tags: [] }]))
      await p.waitForTimeout(100)
      assert.equal(await p.getByText(/账户甲/).count(), 0)
      await p.getByText('装备 · 账户乙装备').waitFor()
      await click('撤销并清理索引')
      assert.equal(await p.getByText(/账户乙装备/).count(), 0)
      console.log('personal index owner switch, delayed reply and revoke passed')
      await p.getByLabel('随包资料更多操作').click()
      const download = p.waitForEvent('download')
      await click('导出诊断报告')
      const file = await download
      const raw = fs.readFileSync(await file.path(), 'utf8'),
        j = JSON.parse(raw)
      console.log(file.suggestedFilename(), Object.keys(j), raw.length)
      if (!j.manifest || !j.report || !j.bytes || /PathOfBuilding|POESESSID|apiKey|C:\\\\Users/i.test(raw))
        throw Error('unsafe report')
      p.setDefaultTimeout(14000)
      await p.evaluate(async (xml) => {
        const { saveLabCopy } = await import('/src/agent/labSnapshot.ts')
        await saveLabCopy(xml, 'SampleBuild', 'abc', {}, () => {})
      }, '<PathOfBuilding2><Build/><Tree><Spec treeVersion="1_0" classId="0" nodes="13828,56651"/></Tree><Skills activeSkillSet="3"><SkillSet id="3"><Skill><Gem nameSpec="Spark"/><Gem nameSpec="Echo"/></Skill></SkillSet></Skills><Items activeItemSet="1"><Item id="1">Rarity: NORMAL\nGold Ring\nItem Level: 50</Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>')
      await p.addInitScript(() => {
        window.pob2Agent = {
          updateContext: async () => {},
          onConversation: (listener) => {
            window.emitConversation = listener
            return () => {}
          },
          cancel: async (id) => {
            window.cancelled = id
          },
          getConversation: async () => ({
            revision: 1,
            sessionId: 'one',
            sessions: [{ id: 'one', title: '测试' }],
            tasks: [],
          }),
          onSnapshotRequested: () => () => {},
          onOpenPanel: () => () => {},
          getSettings: async () => ({
            model: { model: 'demo', baseUrl: 'https://example.invalid/v1', hasApiKey: true },
            shortcut: { enabled: false, accelerator: 'Ctrl+Q' },
          }),
          testModel: async () => 'ok',
          saveModel: async (v) => {
            window.saved = v
            return { ok: true }
          },
        }
      })
      await p.reload()
      await click('AI 工作台')
      await p.locator('.kw-chat .desk-input textarea').waitFor({ state: 'visible' })
      await p.evaluate(() => {
        window.pob2Agent.preview = async () => {throw Error('Unexpected preview')}
        window.pob2Agent.ask = async (q,signature) => {window.shopRequest={q,signature}}
      })
      await click('临时 BD')
      await click('粘贴构筑码')
      await p.getByLabel('临时构筑码').fill(require('zlib').deflateSync(xml.replace('Ring 1','Boots').replace('Gold Ring','Iron Greaves')).toString('base64url'))
      await click('载入快照')
      await p.locator('.desk-shortcuts button[aria-label="装备比较"]').click()
      await p.waitForFunction(()=>window.shopRequest)
      const request=await p.evaluate(()=>window.shopRequest)
      assert.equal(request.signature,undefined)
      assert.equal(request.q.policy.online,true)
      assert.equal(await p.getByText('允许本次搜索并发送').count(),0)
      assert.equal(request.q.text,'预算 3 神圣，这两双鞋哪双能补满火抗，又不掉伤害？')
      assert.ok(request.q.build.slots.some(s=>s.name==='Boots'))
      console.log('conversation direct shopping passed')
      await p.reload()
      await click('SampleBuild')
      await p.waitForTimeout(1900)
      console.log('capture', await p.getByLabel('截取讲解图').count())
      for (const tab of ['装备', '技能', '天赋']) {
        if (tab !== '装备') await click(tab)
        await p.waitForTimeout(650)
        console.log(tab, await p.getByLabel('截取讲解图').count())
        await p.getByLabel('截取讲解图').first().click()
        await p.locator('.lab img').waitFor()
        assert.deepEqual(
          await p.locator('.lab img').evaluate((img) => [img.naturalWidth, img.naturalHeight]),
          [1600, 1000],
        )
        await p.getByLabel('关闭实验室').click()
      }
      await p.evaluate(() => {
        window.calls = 0
        Object.assign(window.pob2Agent, {
          preview: async () => ({ kind: 'chat', signature: 'session-check', host: 'test.invalid', history: [] }),
          ask: async (q, s) => {
            if (s !== undefined) throw Error('unexpected preview')
            window.calls++
          },
        })
      })
      await p.locator('.poe-agent-launcher').first().click()
      const ask = p.locator('#poe-agent .poe-agent-form input:not([type=hidden])').first()
      await ask.fill('感电')
      await ask.press('Enter')
      await p.waitForFunction(() => window.calls === 1)
      console.log('legacy panel single send passed')
      await p.evaluate(() =>
        window.emitConversation({
          revision: 2,
          sessionId: 'one',
          sessions: [],
          tasks: [{ id: 'first', question: '感电', result: { status: 'running', stage: 'model' } }],
        }),
      )
      await p.getByLabel('取消提问', { exact: true }).waitFor()
      await click('技能')
      if (!(await p.getByLabel('取消提问', { exact: true }).isVisible()))
        await p.locator('.poe-agent-launcher').first().click()
      await p.getByLabel('取消提问', { exact: true }).click()
      await p.waitForFunction(() => window.cancelled === 'first')
      await p.evaluate(() =>
        window.emitConversation({
          revision: 3,
          sessionId: 'one',
          sessions: [],
          tasks: [{ id: 'first', question: '感电', result: { status: 'cancelled' } }],
        }),
      )
      await p.getByLabel('取消提问', { exact: true }).waitFor({ state: 'hidden' })
      console.log('cross-page cancel preserved task id')
    }
    await p.close()
  }
} finally {
  await b.close()
  await server.close()
}
