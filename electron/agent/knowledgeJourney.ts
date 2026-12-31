import type { BrowserWindow } from 'electron'
import type { AgentService } from './agentService.js'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

const defaultQuestion='电球（Spark）和烈焰风暴（Firestorm）哪个更适合新手清图？请查一下游戏知识库，用表格对比它们的机制、获取方式和使用门槛，我想点开技能资料看看。'

export async function knowledgeJourney(win:BrowserWindow,service:AgentService,model:string){
  const dir=await mkdtemp(join(tmpdir(),'superpoe-knowledge-report-'))
  console.info('[knowledge-test] report',dir)
  const page=win.webContents
  const onError=(_event:unknown,level:number,message:string)=>{
    if(level===3 && /Uncaught|React|Error:|above error|same key/.test(message))console.error('[knowledge-test]',message.slice(0,1600))
  }
  page.on('console-message',onError)
  const run=(body:string)=>page.executeJavaScript('(()=>{const el=s=>document.querySelector(s), buttons=s=>Array.from(document.querySelectorAll(s)).filter(b=>b.offsetWidth&&!b.disabled);'+body+'})()')
  const wait=async(label:string,body:string)=>{
    for(let i=0;i<180;i++){
      if(await run(body))return
      await pause(250)
    }
    throw Error('Timeout: '+label)
  }
  const click=(name:string)=>wait(name,'const b=buttons("button").find(x=>x.innerText.trim()==='+JSON.stringify(name)+');if(b){b.click();return true}')
  const term=process.env.SUPERPOE_TEST_ENTRY?.trim()
  const market=process.env.SUPERPOE_TEST_NO_BUILD_MARKET==='1'
  const buildName=process.env.SUPERPOE_TEST_MARKET_BUILD?.trim()
  const question=buildName?'帮我查官方集市，预算 3 神圣，想买 35% 移速的鞋子。请读取当前装备，查看挂单详情并实际试穿，比较换装前后的有效生命和抗性，推荐是否值得换。':market?'帮我看下 3D 能买到的最好的 35% 移速鞋子，请查官方集市并查看商品详情。':term?'请在本地游戏知识库查一下 '+term+'，用中文解释这个游戏机制，并提供可点击的条目引用。':defaultQuestion
  const report:Record<string,unknown>={question,model,passed:false}
  let restoreSession=''
  let originalMode=''
  let baseline: {context?:string;ehp:number|null}|undefined
  const switchMode=async(name:string)=>{
    await run('el(".think-trigger").click()')
    await wait('thinking level','const b=buttons(".think-dialog button").find(x=>x.innerText.trim()==='+JSON.stringify(name)+');if(b){b.click();return true}')
    await run('el(".think-dialog footer button:last-child").click()')
    await wait('thinking selection','return el(".think-trigger")?.innerText.trim()==='+JSON.stringify(name))
  }
  const capture=async(name:string)=>{
    await pause(650)
    const rect=await run('const {x,y,width,height}=el(".desk").getBoundingClientRect();return {x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(width),height:Math.floor(height)}')
    await writeFile(join(dir,name+'.png'),(await page.capturePage(rect)).toPNG())
  }
  try{
    if(!model)throw Error('No configured model')
    if(buildName){
      await wait('saved build','const b=buttons(".build-table .build-name-cell strong").find(b=>b.innerText.trim()==='+JSON.stringify(buildName)+');if(b){b.click();return true}')
      await wait('editor ready','const b=el(".build-chat-entry");if(b?.offsetWidth&&b.title.endsWith('+JSON.stringify(buildName)+')){b.click();return true}')
    }else await click('AI 工作台')
    await wait('local index','return !!el(".kw-results button")')
    let expected=''
    if(term){
      const input=JSON.stringify(term)
      if(!await run('return !!el(".desk-nav button")?.offsetWidth'))await run('el(".rp-left").click()')
      await click('知识库管理')
      await click('浏览资料')
      await wait('library search','return !!el(".kw-search input")?.offsetWidth')
      await run('const t=el(".kw-search input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(t,'+input+');t.dispatchEvent(new Event("input",{bubbles:true}))')
      await wait('matching entry','return el(".kw-detail .kw-hero")?.innerText.split("\\n").includes('+input+')')
      await pause(1200)
      expected=await run('return el(".kw-search input").value==='+input+'&&!el(".kw-detail .kr-panel")&&el(".kw-detail .kw-crumb small").title')
      if(!expected)throw Error('Library entry changed or AI panel visible')
      report.libraryEntry=expected
    }
    if(!await run('return !!el(".desk-main")?.offsetWidth'))await click('智能对话')
    await wait('composer ready','return !!el(".desk-input textarea")?.offsetWidth')
    await pause(1500)
    await click('新建对话')
    await pause(1200)
    const {sessionId,tasks}=service.getConversation()
    if(tasks.length)throw Error('Nonempty conversation')
    await wait('composer','return !!el(".desk-input textarea")?.offsetWidth')
    if(buildName){
      await wait('build header','return buttons(".desk-main header button").some(b=>b.innerText.includes('+JSON.stringify(buildName)+'))')
      restoreSession=sessionId
      originalMode=await run('return el(".think-trigger").innerText.trim()')
      if(originalMode!=='仅本地')await switchMode('仅本地')
      await wait('local check','const b=el(".desk-shortcuts button[aria-label=构筑体检]");if(b&&!b.disabled){b.click();return true}')
      for(let i=0;i<160;i++){
        await pause(500)
        const chat=service.getConversation()
        if(chat.sessionId!==sessionId)throw Error('Session changed')
        const task=chat.tasks[0]
        if(!task||task.result.status==='running')continue
        if(task.result.status!=='build-check'||!task.result.health||task.build?.name!==buildName)throw Error('Local check: '+task.result.status)
        baseline={context:task.build.contextId,ehp:task.result.health.ehp}
        report.local={name:task.build.name,weaponSet:task.build.weaponSet,revision:task.build.revision,health:task.result.health}
        console.info('[knowledge-test] local PoB',baseline.ehp)
        await capture('local')
        break
      }
      if(!baseline)throw Error('Local calculation timeout')
      await switchMode('标准')
    }
    if(!buildName&&market&&process.env.SUPERPOE_TEST_STANDARD==='1'&&await run('return el(".think-trigger")?.innerText.trim()==="仅本地"')){
      if(!await run('return !el(".desk-input textarea").value&&Array.from(document.querySelectorAll(".desk-main button")).some(b=>b.disabled&&b.innerText.trim()==="仅游戏资料")'))throw Error('Expected an empty build-free chat')
      restoreSession=sessionId
      await switchMode('标准')
    }
    await run('const t=el(".desk-input textarea");if(t.value)throw Error("Draft exists");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(question)+');t.dispatchEvent(new Event("input",{bubbles:true}))')
    await pause(1000)
    report.composer=await run('return {mode:el(".think-trigger")?.innerText,model:el(".desk-model")?.title}')
    console.info('[knowledge-test] composer',JSON.stringify(report.composer))
    const start=Date.now()
    if(service.getConversation().sessionId!==sessionId)throw Error('Session changed')
    await run('const b=el(".desk-input button[aria-label=发送]");if(!b||b.disabled||el(".desk-input textarea").value!=='+JSON.stringify(question)+')throw Error("Send unavailable");b.click()')
    for(let i=0;i<520;i++){
      await pause(500)
      const current=service.getConversation()
      if(current.sessionId!==sessionId)throw Error('Session changed')
      const task=current.tasks[buildName?1:0]
      if(!task){
        if(i>15){
          await capture('not-sent')
          throw Error('No task created after send')
        }
        continue
      }
      if(i===0||i===20){
        console.info('[knowledge-test] task',task.result.status,!!task.build)
        if(market&&task.result.status==='running')await capture('market-'+i)
      }
      if(task.result.status==='running'){
        if(!report.liveChain)report.liveChain=await run('return !!el(".rp-side .ab-progress[open] .ab-call:not([open]) summary")?.offsetWidth')
        continue
      }
      if(task.question!==question)throw Error('Unexpected task')
      const r=task.result
      Object.assign(report,{elapsedMs:Date.now()-start,status:r.status})
      if(buildName&&'offers' in r)report.trial={build:task.build?.name,slot:r.offers?.slotName,reason:r.offers?.error,rounds:r.offers?.rounds?.length,candidates:r.offers?.candidates.map(c=>({name:c.name,price:c.price,metrics:c.metrics.filter(m=>m.key==='TotalEHP'||m.key.endsWith('Resist')||m.key==='MovementSpeed')}))}
      if(r.status!=='answered')throw Error(r.status==='model-error'?r.reason:r.status)
      Object.assign(report,{answer:r.text,trace:r.trace,sources:r.sources})
      report.typing=await run('return !!el("[data-typing] .ab-instant")?.offsetWidth')
      await wait('answer animation','return !!el(".desk-scroll [data-turn] .ab-markdown")&&!el("[data-typing]")')
      await capture('answer')
      report.presentation=await run('const log=el(".desk-main>.desk-scroll"),chain=el(".rp-side .ab-progress");return {bottomGap:log.scrollHeight-log.clientHeight-log.scrollTop,inline:!!log.querySelector(".ab-progress"),collapsed:!!chain&&!chain.open,details:chain?.querySelectorAll("pre").length}')
      const checks:Record<string,boolean>={}
      report.checks=checks
      if(buildName){
        checks.sameBuild=!!baseline?.context&&task.build?.contextId===baseline.context&&task.build.name===buildName
        checks.localHealth=!!baseline?.ehp
        checks.search=!!r.offers?.rounds?.length
        checks.trial=!!r.offers?.candidates.length&&r.offers.slotName==='Boots'
        checks.baseline=!!r.offers?.candidates.length&&r.offers.candidates.every(c=>c.metrics.some(m=>m.key==='TotalEHP'&&Math.abs(m.before-(baseline?.ehp??0))<0.1))
        checks.budget=!!r.offers?.candidates.length&&r.offers.candidates.every(c=>c.price<=3)&&r.offers.currency==='divine'
        checks.panel=await run('return !!el(".rp-side .rp-pin")?.innerText.includes('+JSON.stringify(buildName)+')')
        report.passed=Object.values(checks).every(Boolean)
        console.info('[knowledge-test] build market',JSON.stringify(checks))
        return
      }
      if(market){
        checks.noBuild=!task.build
        checks.search=!!r.trace?.attempts.some(a=>a.tool==='search_market')
        checks.details=!!r.trace?.attempts.some(a=>a.tool==='fetch_listings')
        checks.noTrial=!r.trace?.attempts.some(a=>a.tool==='simulate_equipment')&&!r.offers?.candidates.length
        checks.listings=!!r.offers?.listings?.length
        checks.card=await run('return !!el(".ev-quotes summary")?.offsetWidth')
        report.passed=Object.values(checks).every(Boolean)
        console.info('[knowledge-test] market',JSON.stringify(checks))
        return
      }
      if(term){
        checks.source=r.sources.some(s=>s.entity?.id===expected)
        if(!checks.source)throw Error('Missing requested entity')
        const guard='if(!el(".rp-reading")?.offsetWidth||el(".rp-reading .kw-crumb small")?.title!=='+JSON.stringify(expected)+')throw Error("Selected entry changed");'
        await wait('localized content',guard+'return !!el(".rp-reading .kr-section")?.offsetWidth || !!el(".rp-reading .kr-actions button") && !!el(".rp-reading .kr-actions [role=status]")')
        report.outcome=await run(guard+'return el(".rp-reading .kr-actions").innerText')
        if(!await run(guard+'return !!el(".rp-reading .kr-section")?.offsetWidth'))throw Error('Localization failed: '+report.outcome)
        const detail=await run(guard+'return el(".rp-reading .kr-panel").innerText')
        report.detail=detail
        await capture('reading')
        for(const action of ['查看原文','查看译文']){
          await run(guard+'buttons(".rp-reading .kr-actions button").find(b=>b.innerText.trim()==='+JSON.stringify(action)+').click()')
          await wait(action,guard+'return !!el(".rp-reading .kr-section")==='+(action==='查看译文'))
        }
        checks.localized=!!detail&&!/[a-z]+_[a-z]+|Metadata\//.test(detail)
        report.passed=Object.values(checks).every(Boolean)
        console.info('[knowledge-test]',report.passed?'PASS':'FAIL','entry')
        return
      }
      checks.table=await run('return !!el(".ab-markdown table")?.offsetWidth')
      checks.chain=await run('return !!el(".rp-side .ab-progress")?.offsetWidth')
      checks.localDetail=!!r.trace?.attempts.some(a=>a.tool==='get_entity'&&a.outcome==='success')
      checks.withinBudget=!r.trace?.attempts.some(a=>a.code==='tool_budget_exceeded')
      for(const [id,name] of [['spark','电球'],['firestorm','烈炎风暴']]){
        if(service.getConversation().sessionId!==sessionId)throw Error('Session changed')
        const title=JSON.stringify(name)
        checks[id+'Link']=await run('const b=buttons(".ab-source,.ev-inline").find(x=>x.innerText.includes('+title+'));if(b)b.click();return !!b')
        if(!checks[id+'Link'])await run('buttons(".rp-reading nav button").find(x=>x.innerText.includes('+title+'))?.click()')
        await pause(800)
        checks[id+'Detail']=await run('return el(".rp-reading h2")?.innerText.trim()==='+title+' && !!el(".rp-reading .kw-facts")?.offsetWidth && !!el(".rp-acquire")')
        checks[id+'Native']=await run('return !el(".rp-reading .kr-panel")')
        checks[id+'Icon']=await run('return !!el(".rp-reading .kw-hero img")?.naturalWidth')
        await capture(id)
      }
      checks.fold=await run('const d=el(".rp-reading .rp-fold");if(!d)return false;const s=d.querySelector("summary"),before=d.open;s.click();const changed=d.open!==before;s.click();return changed&&d.open===before')
      report.passed=Object.values(checks).every(Boolean)
      console.info('[knowledge-test]',report.passed?'PASS':'FAIL',JSON.stringify(checks))
      return
    }
    throw Error('Answer timed out')
  }catch(e){
    report.error=String(e)
    throw e
  }finally{
    if(buildName&&restoreSession&&originalMode&&service.getConversation().sessionId===restoreSession){
      try{
        if(await run('return el(".think-trigger")?.innerText.trim()')!==originalMode)await switchMode(originalMode)
        report.restored=true
      }catch{report.restored=false}
    }
    if(!buildName&&restoreSession&&service.getConversation().sessionId===restoreSession&&await run('return el(".think-trigger")?.innerText.trim()==="标准"')){
      try{await switchMode('仅本地');report.restored=true}catch{report.restored=false}
    }
    page.removeListener('console-message',onError)
    await writeFile(join(dir,'result.json'),JSON.stringify(report,null,2))
  }
}
