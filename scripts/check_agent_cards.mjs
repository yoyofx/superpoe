// node scripts/check_agent_cards.mjs <directory containing node_modules/playwright-core> [screenshot]
import {createServer} from 'vite'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const {chromium}=createRequire(resolve(process.argv[2]||'.','package.json'))('playwright-core')
const server=await createServer({optimizeDeps:{include:['react','react-dom/client','wasmoon']},server:{host:'127.0.0.1',port:5197,watch:null,hmr:false},cacheDir:'node_modules/.vite-cards'})
const browser=await chromium.launch({channel:'msedge'})
try{
  await server.listen()
  const page=await browser.newPage({viewport:{width:640,height:800}})
  page.on('pageerror',console.error)
  await page.route('**/fixture.html',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><style>*{box-sizing:border-box}body{background:#111;font-family:Microsoft Yahei,sans-serif;margin:18px}</style><main class="kw-shell"></main>'}))
  await page.goto(server.resolvedUrls.local[0]+'fixture.html')
  await page.evaluate(async()=>{
    const {createElement:h}=(await import('/node_modules/.vite-cards/deps/react.js')).default
    const {createRoot}=(await import('/node_modules/.vite-cards/deps/react-dom_client.js')).default
    await import('/src/knowledge/workspace.css')
    const {AnswerBlocks}=await import('/src/agent/AnswerBlocks.tsx')
    const {useTreeStore}=await import('/src/store/treeStore.ts')
    useTreeStore.setState({language:'zh-rCN'})
    const plans=[1200,1440].map((Life,i)=>({mode:'COMBAT',target:'123',objective:i?'Life':'TotalEHP',before:{TotalEHP:2500,Life:1100,SkillDPS:1500},after:{TotalEHP:i?2700:3400,Life,SkillDPS:1600}}))
    const offers={league:'Demo',currency:'divine',preferredId:'2',candidates:[1,2,3,4].map(i=>({
      id:String(i),name:'Test '+i,price:i,verdict:i===2?'pass':'fail'
    }))}
    const data={metrics:[],sources:[],project:{plans},offers,gear:[{name:'Boots',itemName:'Boots',modifiers:[{text:'+42 Life'}]}],ui:[
      {type:'MarketListing',evidence:['offers']},{type:'RadarChart',evidence:['revision-1','revision-2']},{type:'EquipmentCard',evidence:['gear']}]}
    const root=createRoot(document.querySelector('main'))
    root.render(h(AnswerBlocks,{data,inspectOffer:index=>window.selected=index}))
    window.drawTree=async()=>{
      const xml='<PathOfBuilding2><Build/><Tree><Spec treeVersion="1_0" classId="0" nodes=""/></Tree></PathOfBuilding2>'
      const {treeFor}=await import('/src/agent/labSnapshot.ts')
      const tree=await treeFor(xml)
      const path=Object.keys(tree.nodes).filter(k=>tree.nodes[k].name&&!tree.nodes[k].ascendancyName&&Number.isFinite(tree.nodes[k].x)).slice(0,1)
      const plan={...plans[0],path,refunds:[],steps:[{kind:'tree',budget:1,targets:path,refunds:[],exclude:[],locked:[]}]}
      root.render(h(AnswerBlocks,{data:{metrics:[],sources:[],project:{plans:[plan]},ui:[{type:'PassiveTree',evidence:['revision-1']}]},snapshot:{xml}}))
    }
  })
  const nav=page.locator('.ab-radar').first()
  await nav.waitFor({timeout:12000})
  assert.ok((await nav.locator('svg').boundingBox()).width>120)
  const before=await nav.innerText()
  await page.locator('nav button').last().click()
  assert.notEqual(await nav.innerText(),before)
  await page.locator('summary').click()
  assert.ok(await page.getByText('+42 Life').isVisible())
  assert.ok(await page.getByText('鞋子',{exact:true}).isVisible())
  const listings=page.locator('button.ab-line')
  assert.equal(await listings.count(),3)
  await listings.first().click()
  assert.equal(await page.evaluate(()=>window.selected),1)
  await page.getByText('查看全部',{exact:true}).click()
  assert.equal(await listings.count(),4)
  if(process.argv[3])await page.screenshot({path:process.argv[3]})
  await page.setViewportSize({width:340,height:820})
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth))
  await page.evaluate(()=>window.drawTree())
  const canvas=page.locator('canvas[data-interactive=true]')
  await canvas.hover({timeout:8000})
  const zoom=page.locator('.route-hint output')
  const scale=await zoom.innerText()
  await page.mouse.wheel(0,-250)
  await page.waitForFunction(s=>document.querySelector('.route-hint output').innerText!==s,scale,{timeout:3000})
  const beforeDrag=await canvas.evaluate(c=>c.toDataURL())
  await page.mouse.down()
  await page.mouse.move(100,240,{steps:5})
  await page.mouse.up()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.ok(await canvas.evaluate((c,prev)=>c.toDataURL()!==prev,beforeDrag))
  await canvas.dblclick()
  assert.equal(await zoom.innerText(),scale)
  console.log('Revision switch, gear, listings, narrow layout, tree zoom, drag and reset passed')
  await page.close()
  const p=await browser.newPage({viewport:{width:1450,height:940}})
  await p.addInitScript(()=>{
    window.pob2Agent={
      onConversation:fn=>{window.emitConversation=fn;return ()=>{}},
      getConversation:async()=>({revision:1,sessionId:'one',sessions:[],tasks:[]}),
      onOpenPanel:()=>()=>{},onSnapshotRequested:()=>()=>{},updateContext:async()=>{},
      getSettings:async()=>({model:{model:'demo',hasApiKey:true},shortcut:{enabled:false}}),
    }
  })
  await p.goto(server.resolvedUrls.local[0])
  await p.getByText('AI 工作台',{exact:true}).first().click()
  await p.locator('.desk-input textarea').waitFor({state:'visible'})
  await p.locator('.kw-browser').waitFor({state:'attached',timeout:60000})
  const rows=await p.evaluate(async()=>{
    const {queryKnowledge}=await import('/src/knowledge/agentReader.ts')
    return Promise.all([['Spark','skill'],['Divine Orb','currency'],['Raw Power','passive']].map(async ([query,kind])=>(await queryKnowledge({op:'search',query,kind,limit:4})).items[0]))
  })
  console.log(rows.map(r=>r?.title))
  const sources=rows.map(({title,ref},i)=>({title,entity:ref,handle:'entity-'+(i+1),url:'entity:'+JSON.stringify(ref)}))
  const result={status:'answered',text:'[电球](entity:entity-1) · [神圣石](entity:entity-2) · [天赋](entity:entity-3)\n\n|资料|分类|\n|---|---|\n|技能|法术|\n\n[未知](https://example.invalid/unknown)',sources,metrics:[],suggestions:['哪些辅助适合这个技能？'],ui:[{type:'KnowledgeCard',evidence:['sources']}]}
  await p.evaluate(result=>window.emitConversation({revision:6,sessionId:'one',sessions:[],tasks:[{id:'refs',question:'帮我查资料',result}]}),result)
  const turn=p.locator('[data-turn=refs]')
  await turn.waitFor()

  console.log('links and images',await turn.locator('.ev-inline').count(),await turn.locator('.ab-source img').count())
  await p.waitForFunction(()=>[...document.querySelectorAll('.ab-source img')].filter(img=>img.naturalWidth>0).length===3)
  if(process.argv[3])await turn.locator('.poe-agent-sources').screenshot({path:process.argv[3]+'.sources.png'})
  assert.equal(await turn.locator('.ev-inline').count(),3)
  assert.equal(await turn.locator('.ab-markdown table').count(),1)
  assert.equal(await turn.locator('a').count(),0)
  await turn.locator('.ab-suggestions button').click()
  assert.ok((await p.locator('.desk-input textarea').inputValue()).includes('辅助'))
  await turn.locator('.ev-inline').first().click()
  await p.locator('.kw-detail h2').filter({hasText:rows[0].title}).waitFor()
  console.log('detail',await p.locator('.kw-detail h2').innerText())
}finally{await browser.close();await server.close()}
