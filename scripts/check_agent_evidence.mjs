// npm install --prefix <temp> playwright-core
// Run node scripts/check_agent_journeys.mjs <temp>, then node scripts/check_agent_evidence.mjs <temp>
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

  const { tasks, code } = globalThis.calculateDesign?{tasks:[]}:JSON.parse(fs.readFileSync(resolve(process.argv[2], 'journeys.json'), 'utf8'))
  // The journey generator also includes independent two-ring cases.
  const start=tasks.findIndex(t=>t.question.includes('预算 100 神圣，哪双鞋'))
  const ringCases=start>0?tasks.splice(0,start):[]
  const live = process.argv.includes('--replay')
  if(live){
    tasks.length=0
    for(let i=0;i<3;i++)tasks.push(JSON.parse(fs.readFileSync(resolve(process.argv[2],'sample-'+i+'.json'),'utf8')))
  }
  const p = await b.newPage({ viewport: { width: 1450, height: 940 } })
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => console.log(e.message))
  const click = (t) => p.getByText(t, { exact: true }).first().click()
  await p.addInitScript(() => {
    window.pob2Agent = {
      updateContext: async ctx => { window.latestContext=ctx },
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

  const picker=process.argv.includes('--picker')
  const entry=process.argv.includes('--entry')
  const installSessions=()=>{
    let revision=5
    let rows=Array.from({length:6},(_,i)=>({id:'chat'+i,title:'已有对话'+i}))
    let current='chat0'
    const state=()=>({revision:++revision,sessionId:current,sessions:rows,tasks:current==='empty'?[]:[{id:'task'+current,question:'问题'+current,result:{status:'answered',text:'回答'+current,sources:[],metrics:[]}}]})
    Object.assign(window.pob2Agent,{
      newConversation:async()=>{current='empty';rows=[{id:'empty',title:''},...rows];window.emitConversation(state())},
      switchConversation:async id=>{current=id;window.emitConversation(state())},
      clearConversation:async(id,next)=>{rows=rows.filter(r=>r.id!==id);current=next||'empty';window.emitConversation(state())},
      getConversation:async()=>state(),
    })
  }
  if(live||entry)await p.addInitScript(code=>localStorage.setItem('pob2-saved-builds',JSON.stringify([{id:'recovery',treeVersion:'1_0',selectedClassId:'6',selectedAscendancyId:'1',createdAt:'2026-12-30',realm:'global',weaponSetMode:0,nodeWeaponSets:{},nodeAttributeSelections:{},masterySelections:{},allocatedNodes:[],name:'风暴测试',updatedAt:'2026-12-30',importedBuildCode:code}])),code)
  if(picker)await p.addInitScript(code=>{
    const rows=['风暴编织者 · 烈炎风暴','闪电箭 · 速刷','冰霜新星 · 生存方案'].map((name,i)=>({id:'test'+i,name,treeVersion:'1_0',selectedClassId:'6',selectedAscendancyId:'1',createdAt:'2026-12-20',updatedAt:'2026-12-'+(29-i),realm:'global',characterLevel:94-i*3,weaponSetMode:0,nodeWeaponSets:{},nodeAttributeSelections:{},masterySelections:{},allocatedNodes:[],tags:[['法术','弓','冰霜'][i]],importedBuildCode:code}))
    localStorage.setItem('pob2-saved-builds',JSON.stringify(rows))
  },code)
  await p.goto('http://127.0.0.1:5194/')
  if(entry){
    await p.getByText('风暴测试',{exact:true}).first().click()
    const nav=p.locator('.workspace-tabs')
    const button=nav.getByRole('button',{name:'AI 工作台',exact:true})
    await button.waitFor()
    await nav.getByText('天赋',{exact:true}).click()
    for(const width of [1450,1280,1080]){
      await p.setViewportSize({width,height:850})
      await p.waitForTimeout(450)
      await button.locator('span').waitFor()
      assert.ok(await p.locator('.context-tools').evaluate(el=>Array.from(el.querySelectorAll('.mode-control,.zoom-control')).every(group=>group.scrollWidth<=group.clientWidth+1&&group.getBoundingClientRect().right<=innerWidth)))
      await p.locator('.workbench-header').screenshot({path:resolve(process.argv[2],'entry-'+width+'.png')})
    }
    await p.evaluate(installSessions)
    await button.click()
    await p.locator('.desk-main>header').getByText(/风暴测试/).waitFor()
    assert.equal(await p.locator('.desk-library .desk-row').count(),6)
    assert.equal(await p.locator('.desk-main [data-turn]').count(),0)
    await click('已有对话3')
    await p.locator('[data-turn=taskchat3]').waitFor()
    await p.locator('.desk-input textarea').fill('保留草稿')
    await click('已有对话2')
    await p.locator('[data-turn=taskchat2]').waitFor()
    p.once('dialog',d=>d.accept())
    await click('删除当前会话')
    await p.locator('[data-turn=taskchat3]').waitFor()
    assert.equal(await p.locator('.desk-library .desk-row').count(),5)
    assert.equal(await p.locator('.desk-input textarea').inputValue(),'保留草稿')
    await p.locator('.back-command').first().click()
    await nav.locator('button.active').filter({hasText:'天赋'}).waitFor()
    console.log('editor chat and back passed')
  }else{
    await click('AI 工作台')
    await p.locator('.desk-input textarea').waitFor({state:'visible'})
  }
  await p.evaluate(() => {
    window.pob2Agent.preview = async () => ({ kind: 'chat', signature: 'demo', history: [] })
    window.pob2Agent.ask = async (q) => {
      window.sentQuestion=q
      window.lastBuild = q.build
    }
  })
  await p.waitForTimeout(400)
  if(entry){
    assert.equal(await p.evaluate(()=>window.lastBuild),undefined,'opening the workspace must not submit a question')
  }else if(process.argv.includes('--library')){
    await p.evaluate(()=>{
      const gear=[
        ['Yoke of Suffering','Bloodstone Amulet','accessory.amulet','build','Unique','苦痛羁绊','血石护身符'],
        ['Dusk Stride','Iron Greaves','armour.boots','market','Rare','暮色之步','铁胫甲'],
        ['Alpha’s Howl','Runesmarted Plumed Cap','armour.helmet','build','Unique','阿尔法的咆哮','羽饰帽'],
        ['Storm Spiral','Gold Ring','accessory.ring','custom','Rare','风暴螺旋','金戒指'],
        ['Frost Grip','Gold Ring','accessory.ring','market','Rare','霜寒之握','金戒指'],
        ['Honour Bliss','Time-Lost Sapphire','jewel','build','Rare','荣光','失落的蓝宝石']
      ].map(([name,baseType,tradeCategory,collectionRoot,rarity,cn,base],i)=>{
        const mods=['+30 to Strength','+84 to maximum Life','+32% to Fire Resistance','+21% to Cold Resistance']
        return {id:'gear'+i,updatedAt:'2026-12-31',collectionRoot,sources:[],tags:[],item:{raw:['Rarity: '+rarity,name,baseType,...mods].join('\n')},view:{name,baseType,rarity,tradeCategory,localized:{'zh-CN':{name:cn,baseType:base}},modifiers:mods.map((text,j)=>({id:String(j),text,sourceTags:[],group:'explicit',tier:{rank:j+1},affixKind:j<2?'prefix':'suffix'}))}}
      })
      window.pob2Market={listLibrary:async()=>gear}
      window.pob2Agent.ask=async q=>{window.testQuestion=q}
    })
    await click('临时 BD')
    await p.getByLabel('临时构筑码').fill(code)
    await click('载入快照')
    await click('＋ 引用与工具')
    await click('仓库试穿')
    const dlg=p.locator('.try-picker')
    await dlg.locator('.try-row').first().waitFor()
    await p.waitForTimeout(600)
    await dlg.screenshot({path:resolve(process.argv[2],'try-items.png')})
    assert.equal(await dlg.locator('.try-row').count(),5)
    await dlg.getByRole('searchbox').fill('风暴螺旋')
    await dlg.locator('.try-add').click()
    await dlg.locator('.try-replace button').first().waitFor()
    await p.waitForTimeout(250)
    await dlg.screenshot({path:resolve(process.argv[2],'try-slots.png')})
    assert.ok(await dlg.locator('.try-replace').evaluate(el=>el.scrollHeight<=el.clientHeight+1))
    await p.setViewportSize({width:800,height:650})
    assert.ok(await dlg.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await dlg.locator('.try-replace button').nth(1).click()
    await p.setViewportSize({width:1450,height:940})
    await dlg.getByRole('searchbox').fill('')
    await dlg.getByText('集市收藏',{exact:true}).click()
    await dlg.locator('.try-add').click()
    await p.waitForTimeout(300)
    await dlg.screenshot({path:resolve(process.argv[2],'try-selected.png')})
    await dlg.locator('.try-confirm').click()
    await dlg.waitFor({state:'hidden'})
    assert.equal(await p.evaluate(()=>window.testQuestion),undefined)
    await p.getByRole('button',{name:'发送',exact:true}).click()
    await p.waitForFunction(()=>window.testQuestion)
    assert.deepEqual(await p.evaluate(()=>[window.testQuestion.comparisonSlot,window.testQuestion.itemTexts.length]),['Ring 2',2])
    console.log('warehouse comparison passed')
  }else if(picker){
    await click('临时 BD')
    const dlg=p.locator('.bd-picker')
    await dlg.locator('.bd-picker-rows button').first().waitFor()
    await p.screenshot({path:resolve(process.argv[2],'build-picker.png')})
    await dlg.getByRole('searchbox').fill('弓')
    assert.equal(await dlg.locator('.bd-picker-rows button').count(),1)
    await click('粘贴构筑码')
    await p.waitForTimeout(350)
    await p.screenshot({path:resolve(process.argv[2],'build-code.png')})
    await dlg.getByLabel('临时构筑码').fill('bad-code')
    await click('载入快照')
    await dlg.locator('[role=alert]').waitFor()
    await dlg.getByRole('button',{name:/我的构筑/}).click()
    await dlg.locator('.bd-picker-rows button').click()
    await dlg.waitFor({state:'hidden'})
    await click('临时 BD')
    await p.keyboard.press('Escape')
    await dlg.waitFor({state:'hidden'})
    await click('临时 BD')
    await dlg.locator('input[type=file]').setInputFiles({name:'invalid.spoelab',mimeType:'application/octet-stream',buffer:Buffer.from('invalid')})
    await dlg.locator('[role=alert]').waitFor()
    await p.keyboard.press('Escape')
    await dlg.waitFor({state:'hidden'})
    assert.equal(await p.getByText('发送前确认',{exact:true}).count(),0)
    await p.locator('.desk-input textarea').fill('计算当前构筑的伤害构成')
    await p.locator('.desk-input textarea').press('Enter')
    await p.waitForFunction(()=>window.lastBuild?.xml)
    console.log('picker and direct send passed')
  }else if(globalThis.calculateDesign){
    await p.exposeFunction('calculateDesign',globalThis.calculateDesign)
    await p.evaluate(()=>{
      window.pob2Desktop={calculatePobLua:window.calculateDesign}
      window.pob2Agent.quoteGear=async (id,base,unique,max)=>{
        window.quotes??=[]
        window.quotes.push({id,base,unique,max})
        return {realm:'global',league:'fixture',offers:[]}
      }
    })
    const send=async text=>{
      await p.locator('.desk-input textarea').last().fill(text)
      await p.locator('.desk-input button[aria-label=发送]').last().click()
    }
    await send('围绕猎首做一套电球 BD，预算 30 神圣，生存优先')
    const card=p.locator('.bd-design').last()
    try{await card.locator('nav').waitFor()}catch(e){console.log(await p.locator('.desk').innerText());throw e}
    console.log(await card.innerText())
    await card.getByText('查询整套实价并试穿').click()
    await card.getByText(/缺 12 件，未试穿/).waitFor({timeout:65000})
    const quotes=await p.evaluate(()=>window.quotes)
    assert.equal(quotes.length,12)
    assert.equal(quotes[0].unique,'Headhunter')
    assert.ok(quotes.every(x=>x.max===30&&x.base))
    assert.equal(quotes.filter(x=>x.unique).length,1)
    for(const label of ['总览','装备','技能','分析','预算','天赋']){
      await card.getByText(label,{exact:true}).click()
      await p.waitForTimeout(400)
      if(label==='天赋'){
        await card.locator('canvas').waitFor()
        assert.match(await card.innerText(),/剩余 0 点/)
        await card.locator('canvas').screenshot({path:resolve(process.argv[2],'map.png')})
        await card.locator('.route-sequence button').nth(5).click()
        await card.locator('.route-inspect').waitFor()
      }
      await card.screenshot({path:resolve(process.argv[2],label+'.png')})
    }
    await card.locator('.bd-variants button').nth(1).click()
    await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async code=>{window.trialCode=code}}}))
    await card.getByText('复制 PoB Code').click()
    await card.getByText('已复制 PoB Code').waitFor()
    const {inflateSync}=await import('node:zlib')
    const exported=inflateSync(Buffer.from(await p.evaluate(()=>window.trialCode),'base64url')).toString()
    assert.ok(exported.includes('Headhunter')&&exported.includes('SparkPlayer'))
    const checked=await globalThis.calculateDesign({xml:exported,calcMode:'COMBAT',characterOnly:false,configOverrides:{},skillGroupId:'xml:1:1'})
    assert.ok(checked.success&&checked.data.SkillDetails.totalDps>0)
    await card.getByText('另存为独立构筑').click()
    await card.getByText('确认保存').click()
    await card.getByText('已另存到我的构筑').waitFor()
    await send('改成 20 神圣')
    await p.locator('.bd-design').nth(1).getByText(/20 神圣的总价/).waitFor()
    await send('围绕 #45918 做一套电球 BD')
    await p.locator('.bd-design').nth(2).getByText(/已连接核心/).waitFor()
    const prompts=[...fs.readFileSync('docs/ai-agent/compound-acceptance.md','utf8').split('### S05 ')[1].split('### S06')[0].matchAll(/^\| [123] \| (.+?) \|/gm)]
    for(const [i,m] of prompts.entries()){
      await send(m[1])
      await p.locator('.bd-design').nth(3+i).getByText(/三个构筑码/).waitFor()
    }
    const guide=p.locator('.bd-design').nth(5)
    for(const level of [30,65,90]){
      await guide.locator('summary').filter({hasText:level+' 级 · 构筑码已重开复算'}).click()
      await guide.locator('textarea[aria-label="'+level+' 级构筑码"]').waitFor()
      const code=await guide.locator('textarea[aria-label="'+level+' 级构筑码"]').inputValue()
      const xml=inflateSync(Buffer.from(code,'base64url')).toString()
      assert.ok(xml.includes('level="'+level+'"')&&!xml.includes('Rarity: UNIQUE'))
      assert.equal(xml.match(/ nodes="([0-9,]+)"/)[1].split(',').length,level-1)
      const check=await globalThis.calculateDesign({xml,calcMode:'COMBAT',characterOnly:false,configOverrides:{},skillGroupId:'xml:1:1'})
      assert.ok(check.data.SkillDetails.totalDps>0)
      console.log('reopen',level,check.data.SkillDetails.totalDps)
    }
    await p.locator('.bd-design').nth(2).locator('.bd-variants button').first().click()
    await send('计算当前构筑的伤害构成')
    assert.equal(await p.getByText('发送前确认',{exact:true}).count(),0)
    await p.waitForFunction(()=>window.lastBuild?.xml?.includes('45918'))
    console.log('designer passed')
  }else {await p.screenshot({path:resolve(process.argv[2],'home-check.png')})
  if(live){
    await p.evaluate(question=>window.emitConversation({revision:4,sessionId:'one',sessions:[{id:'one',title:question}],tasks:[
      {id:'history',question,build:{name:'风暴测试',revision:2,contextId:'old',weaponSet:1},result:{status:'answered',text:'请先开启在线市场访问',metrics:[],sources:[]}}
    ]}),tasks[0].question)
    await p.getByText('历史回答没有试穿数据').waitFor()
    await p.screenshot({path:resolve(process.argv[2],'history-check.png')})
    await click('载入已保存版本并继续')
  }else{
  await p.locator('.desk-input textarea').fill(tasks[0].question)
  await p.locator('.desk-input textarea').press('Enter')
  await p.waitForFunction(()=>window.sentQuestion)
  await p.evaluate(question=>window.emitConversation({revision:3,sessionId:'one',sessions:[],tasks:[
    {id:'build',question,result:{status:'answered',workbench:'build',text:'需要构筑',metrics:[],sources:[]}}
  ]}),tasks[0].question)
  await click('选择构筑并继续')
  await p.getByText(/需要一个构筑来核对实际变化/).waitFor()
  assert.equal(await p.evaluate(()=>window.lastBuild),undefined)
  await p.getByLabel('临时构筑码').fill(code)
  await click('载入快照')
  await p.getByText('解除固定', { exact: true }).waitFor()
  assert.equal(await p.locator('.desk-input textarea').inputValue(),tasks[0].question)
  await click('继续原问题')
  }
  await p.waitForFunction(()=>window.lastBuild)
  assert.equal(await p.evaluate(()=>window.sentQuestion.policy.online),true)
  assert.equal(await p.evaluate(()=>window.sentQuestion.policy.library),true)
  assert.equal(await p.getByText('查看本次集市授权').count(),0)
  if(process.argv.includes('--progress')){
    await p.evaluate(()=>window.emitConversation({revision:5,sessionId:'one',sessions:[],tasks:[
      {id:'running',question:'500D 以内提升 DPS 最高的项链',result:{status:'running',stage:'pob',progress:{
        phase:'trial',round:2,limit:4,slotName:'Amulet',maxPrice:500,currency:'divine',assessed:5,fetched:20,best:12.8,strategy:'法术等级 + 施法速度'
      }}}
    ]}))
    await p.locator('.upgrade-live').waitFor()
    assert.match(await p.locator('.upgrade-live').innerText(),/12.8%/)
    await p.screenshot({path:resolve(process.argv[2],'progress.png')})
    tasks[0].result.offers.rounds=[{strategy:'法术等级',fetched:10,assessed:2}]
  }
  const translatedItem=process.argv.includes('--item-i18n')
  if(translatedItem)for(const c of tasks[0].result.offers.candidates)Object.assign(c,{
    name:'Hate Medallion',rarity:'RARE',baseType:'Solar Amulet',
    mods:['Allocates Dominion','+14 to Spirit','41% increased Armour','+33% to Cold Resistance','33% increased Spell Damage','+48 to Spirit','+3 to Level of all Spell Skills','40% increased Mana Regeneration Rate']
  })
  for (const [i, task] of tasks.entries()) {
    await p.evaluate(
      ({ task, i }) =>
        window.emitConversation({
          revision: 6 + i,
          sessionId: 'one',
          sessions: [],
          tasks: [
            { ...task, build: { name: window.lastBuild.name, revision: 0, contextId: window.lastBuild.contextId, weaponSet: 1 } },
          ],
        }),
      { task, i },
    )
    await p.locator('.ev-card').first().waitFor()
    if(live){
      if(i===0){
        await p.locator('.offer-data table').waitFor()
        assert.equal(await p.locator('.offer-picks button').count(),task.result.offers.candidates.length)
        const analysis=p.locator('.answer-content summary')
        if(await analysis.count())await analysis.click()
        const inline=p.locator('.poe-agent-answer .ev-inline').first()
        if(await inline.count())await inline.click()
        else await p.locator('.offer-picks button[aria-pressed=true]').first().click()
        await p.locator('.ev-item').waitFor()
        if(translatedItem){
          const card=p.locator('.ev-item').first()
          console.log(await card.innerText())
          await card.screenshot({path:resolve(process.argv[2],'translated-item.png')})
          assert.doesNotMatch(await card.innerText(),/Hate|Medallion|Solar|Amulet|Allocates|Dominion|Spirit|increased|Cold|Level|Skills/)
        }
        await p.locator('.ev-card .ev-warning').waitFor()
        if(await analysis.count())await analysis.click()
        await p.mouse.move(1,1)
      }
      if(i===1)await click('展开天赋图与试算')
      if(i===2)await p.locator('.ev-bar').first().waitFor()
      await p.waitForTimeout(550)
      await p.screenshot({path:resolve(process.argv[2],'replay'+i+'.png')})
      if(i===1)await p.keyboard.press('Escape')
      continue
    }
    if (i === 0) {
      await p.locator('.offer-picks button').nth(1).click()
      await p.locator('.ev-item').waitFor()
      assert.equal(await p.locator('.ev-item h3').getAttribute('title'),'Dusk Stride')
      const displayed=await p.locator('.ev-item h3').innerText()
      console.log('Selected candidate',displayed)
      assert.equal(displayed.trim(),'暮色行靴')
      assert.ok((await p.innerText('.ev-item')).includes('候选 B · 50'))
    }
    if (i === 1) {
      await p.locator('.ev-card canvas').waitFor()
      await p.waitForTimeout(500)
      await p.screenshot({path:resolve(process.argv[2],'route-workspace.png')})
      const sequence=p.locator('.route-sequence button')
      assert.equal(await sequence.count(),task.result.project.plans[0].path.length)
      await sequence.first().click()
      await p.locator('.route-inspect').getByText('引用到对话').click()
      assert.ok((await p.locator('.desk-input textarea').inputValue()).includes('#'+task.result.project.plans[0].path[0]))
      await p.locator('.desk-input textarea').fill('')
      await p.locator('.route-inspect').getByText('收起').click()
      await p.locator('.ev-card button').filter({ hasText: '放大' }).click()
      await p.getByText('定位路线', { exact: true }).click()
      await click('展开天赋图与试算')
      const maps=p.locator('dialog[open] canvas')
      await maps.first().waitFor()
      assert.equal(await maps.count(),task.result.project.plans.length)
      const map=maps.first(), ratio=p.locator('dialog[open] .route-hint output').first()
      await map.scrollIntoViewIfNeeded()
      const box=await map.boundingBox()
      const x=box.x+box.width/2,y=box.y+box.height/2
      await p.mouse.move(x,y)
      await p.mouse.wheel(0,-150)
      await p.waitForFunction(()=>document.querySelector('dialog[open] .route-hint output')?.textContent!=='100%')
      const pixels=()=>map.evaluate(el=>el.toDataURL().slice(-30000))
      const before=await pixels()
      await p.mouse.down()
      await p.mouse.move(x+38,y+16,{steps:6})
      await p.waitForTimeout(120)
      assert.notEqual(before===await pixels(),true,'map did not move during drag')
      await p.mouse.up()
      await map.dblclick()
      await p.waitForFunction(()=>document.querySelector('dialog[open] .route-hint output')?.textContent==='100%')
      assert.equal(await ratio.innerText(),'100%')
      await p.waitForTimeout(350)
      await p.screenshot({path:resolve(process.argv[2],'route.png')})
      await p.keyboard.press('Escape')
      await p.locator('dialog[open]').waitFor({state:'hidden'})
      await p.evaluate(value=>{
        window.pob2Desktop={calculatePobLua:async()=>({success:true,data:{PowerStats:{TotalEHP:value}}})}
        const save=Storage.prototype.setItem
        let fail=true
        Storage.prototype.setItem=function(k,v){
          if(k==='pob2-saved-builds'&&fail){fail=false;throw new DOMException('test','QuotaExceededError')}
          return save.call(this,k,v)
        }
      },task.result.project.plans[0].after.TotalEHP)
      await click('另存为副本')
      await p.getByLabel('副本名称').fill('自动化测试的独立副本')
      await click('确认保存副本')
      await p.getByText(/本地空间不足/).waitFor()
      await click('确认保存副本')
      await p.getByText(/已另存为「自动化测试的独立副本」/).waitFor()
      const saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('pob2-saved-builds')))
      assert.equal(saved.filter(b=>b.name==='自动化测试的独立副本').length,1)
      assert.notEqual(saved[0].importedBuildCode,code)
      await p.evaluate(()=>{delete window.pob2Desktop})
      console.log('copy recovery passed')
    }
    if (i === 2) await p.getByText('按原条件重试', { exact: true }).waitFor()
    if (i === 3) await p.locator('.ev-bar').first().waitFor()
    if (i === 4) await p.locator('.ev-picture').waitFor()
    await p.locator('.desk-main>.desk-scroll').evaluate((el) => (el.scrollTop = 0))
    await p.locator('.desk>aside').last().evaluate(el=>el.scrollTop=0)
    await p.waitForTimeout(350)
    await p.screenshot({ path: resolve(process.argv[2], 'journey' + i + '.png') })
    if (i === 0) {
      await p.locator('.rp-history summary').click()
      await p.getByLabel('关闭装备详情').click()
      await p.locator('.desk-input textarea').fill('只有 50 神圣')
      await p.locator('.desk-input textarea').press('Enter')
      await p.waitForFunction(()=>window.sentQuestion?.text==='只有 50 神圣')
      assert.equal(await p.evaluate(()=>window.sentQuestion.policy.online),true)
      await p.locator('.desk-input textarea').fill('')
    }
    if (i === 4) {
      const rendered = await p.locator('.ev-picture').evaluate((img) => img.naturalWidth)
      assert.equal(rendered, 1600)
    }
    if(i===6){
      await click('下一页')
      await p.getByText(/同时检查冰抗和电抗/).waitFor()
      const [download] = await Promise.all([p.waitForEvent('download'),click('导出 PPTX')])
      await download.saveAs(resolve(process.argv[2],'guide.pptx'))
    }
    if(i===6){
      await p.evaluate(tasks=>{
        tasks=tasks.map(t=>({...t,build:{name:window.lastBuild.name,revision:0,contextId:window.lastBuild.contextId,weaponSet:1}}))
        window.past=tasks
        window.emitConversation({revision:19,sessionId:'one',sessions:[],tasks})
      },tasks)
      const open=async name=>p.locator('.desk-main button').filter({hasText:'在右侧查看'+name}).first().click()
      await open('换装对比')
      await p.locator('.offer-data table').waitFor()
      await open('天赋与方案')
      await p.locator('aside .route-map canvas').first().waitFor()
      await p.locator('.rp-history summary').click()
      await p.locator('.desk-task-tabs span[aria-current=true] button').last().click()
      await p.locator('.offer-data table').waitFor()
      await p.evaluate(()=>window.emitConversation({revision:20,sessionId:'two',sessions:[],tasks:[]}))
      await p.locator('.desk-task-tabs').waitFor({state:'hidden'})
      assert.equal(await p.locator('.route-map canvas,.offer-data table').count(),0)
      await p.evaluate(()=>window.emitConversation({revision:21,sessionId:'one',sessions:[],tasks:window.past}))
      await p.locator('.offer-data table').waitFor()
      assert.equal(await p.locator('.desk-task-tabs span').count(),2)
      console.log('tabs restored')
      await p.locator('.rp-head button[aria-pressed=false]').click()
      await p.evaluate(()=>window.emitConversation({revision:22,sessionId:'one',sessions:[],tasks:[...window.past,{...window.past[1],id:'next'}]}))
      await p.locator('.rp-pin').waitFor()
      await p.locator('.offer-data table').waitFor()
      await p.locator('.rp-head button[aria-pressed=true]').click()
      await p.locator('aside .route-map canvas').first().waitFor()
      await p.setViewportSize({width:960,height:800})
      await p.locator('.rp-side').waitFor({state:'hidden'})
      await p.locator('.rp-left').click()
      await p.locator('.desk-library').waitFor()
      await p.locator('.rp-shade').click({position:{x:650,y:300}})
      await p.locator('.rp-open').click()
      await p.locator('.rp-side').waitFor()
      await p.keyboard.press('Escape')
      await p.locator('.rp-side').waitFor({state:'hidden'})
      await p.setViewportSize({width:1200,height:840})
      await p.locator('.rp-side').waitFor()
      console.log('pin and drawers passed')
      const records=fs.readFileSync('docs/ai-agent/joint/verification.json','utf8')
      const samples=[]
      JSON.parse(records,(key,value)=>{if(key==='text'&&typeof value==='string'&&value.startsWith('Firestorm · xml:1:8 · '))samples.push(value);return value})
      assert.ok(samples.length)
      for(const [j,text] of samples.entries()){
        await p.evaluate(({j,text})=>window.emitConversation({revision:23+j,sessionId:'one',sessions:[],tasks:[{id:'skill'+j,question:'这组技能能持续释放吗？',result:{status:'answered',text,metrics:[],sources:[]}}]}),{j,text})
        const table=p.locator('.rp-side .rp-skill tbody')
        await table.waitFor()
        assert.equal(await table.locator('tr').count(),text.split('\n').length-2)
        await table.locator('button').last().click()
        assert.match(await p.locator('.desk-input textarea').inputValue(),/xml:1:8/)
        await p.waitForTimeout(400)
        await p.screenshot({path:resolve(process.argv[2],'skill-'+j+'.png')})
      }
      console.log('skill comparisons passed',samples.length)
      for(const [language,name] of [['en','Results'],['zh-rTW','結果'],['ko-KR','결과'],['zh-rCN','结果']]){
        await p.evaluate(async lang=>(await import('/src/store/treeStore.ts')).useTreeStore.getState().setLanguage(lang),language)
        await p.locator('.rp-tabs button').getByText(name,{exact:true}).or(p.locator('.rp-tabs button').filter({hasText:name})).first().waitFor()
        assert.ok(await p.locator('.rp-grid').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      }
      console.log('four locale headers passed')
      await p.locator('.desk-input textarea').fill('')
      for(const [j,ring] of ringCases.entries()){
        await p.evaluate(({ring,j})=>window.emitConversation({revision:40+j,sessionId:'one',sessions:[],tasks:[ring]}),{ring,j})
        await p.locator('.offer-board .rp-skill').waitFor()
        const expected=ring.result.offers.ringSummary.match(/成功 (\d+) 次/)[1]
        await p.waitForFunction(n=>document.querySelectorAll('.offer-board .rp-skill tbody tr').length===n,Number(expected))
        assert.equal(await p.locator('.offer-conclusion').count(),0)
        await p.screenshot({path:resolve(process.argv[2],'rings-'+j+'.png')})
      }
      console.log('ring comparisons passed',ringCases.length)
      await click('偏好与权限')
      const network=p.getByRole('checkbox',{name:/联网查资料/})
      assert.ok(await network.isChecked())
      await network.uncheck()
      await p.waitForFunction(()=>window.latestContext?.online===false)
      await p.reload()
      await click('AI 工作台')
      await p.locator('.desk-input textarea').waitFor({state:'visible'})
      await click('偏好与权限')
      assert.equal(await network.isChecked(),false)
      await network.check()
      await p.waitForFunction(()=>window.latestContext?.online===true)
      console.log('network setting persists and syncs to quick questions')
    }
    console.log(i, 'passed')
  }
  }
} finally {
  await b.close()
  await server.close()
}
