// Opt-in development test only. Uses the production input, preview, IPC and UI.
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {deflateSync} from 'node:zlib'
import type {BrowserWindow} from 'electron'
import type {AgentService} from './agentService.js'
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
export async function desktopJourney(win:BrowserWindow,service:AgentService,dir:string){
  const page=win.webContents
  const fixture=(await readFile('scripts/spec/fixtures/stormweaver.xml','utf8')).replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="6" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>')
  const code=deflateSync(fixture).toString('base64url')
  const run=(src:string)=>page.executeJavaScript('(()=>{const button=t=>Array.from(document.querySelectorAll("button")).find(b=>b.offsetWidth&&!b.disabled&&b.innerText.trim()===t);'+src+'})()')
  const wait=async(label:string,src:string)=>{
    for(let i=0;i<100;i++){if(await run(src))return;await pause(250)}
    throw Error('timeout '+label)
  }
  const click=async(label:string)=>wait(label,'const b=button('+JSON.stringify(label)+');if(b){b.click();return true}')
  const fill=async(selector:string,value:string)=>wait(selector,'const t=document.querySelector('+JSON.stringify(selector)+');if(!t)return;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(value)+');t.dispatchEvent(new Event("input",{bubbles:true}));return true')
  await click('AI 工作台')
  await wait('chat','if(document.querySelector(".desk-main")?.offsetWidth)return true;const b=button("智能对话");if(b)b.click()')
  await click('新建对话')
  await pause(600)
  if(process.env.SUPERPOE_SCENARIO==='joint')return (await import('./compoundJourney.js')).compoundJourney(win,service,dir,run,click,fill,wait)
  const audit=process.env.SUPERPOE_SCENARIO==='audit'
  const recheck=process.env.SUPERPOE_SCENARIO==='recheck'
  if(recheck){
    const submission=async(q:string,count:number)=>{
      await fill('.desk-compose:last-child .desk-input textarea',q)
      await wait('submit design','const b=document.querySelector(".desk-input button[aria-label=发送]");if(b&&!b.disabled){b.click();return true}')
      await wait('ready design','return document.querySelectorAll(".bd-design nav").length==='+count)
    }
    const capture=async(name:string)=>{
      await pause(700)
      const rect=await run('const {x,y,width,height}=document.querySelector(".desk").getBoundingClientRect();return {x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(width),height:Math.floor(height)}')
      await writeFile(join(dir,name+'.png'),(await page.capturePage(rect)).toPNG(),{flag:'wx'})
    }
    await submission('围绕猎首做一套电球 BD，预算 30 神圣，生存优先',1)
    await capture('build')
    await submission('改成 20 神圣',2)
    await capture('budget')
    await submission('围绕 #45918 做一套电球 BD',3)
    await run('const c=[...document.querySelectorAll(".bd-design")].at(-1);[...c.querySelectorAll("nav button")].find(b=>b.innerText==="天赋").click()')
    await wait('tree','const c=document.querySelector(".bd-design canvas");if(c){c.scrollIntoView({block:"center"});return true}')
    await capture('tree')
    await writeFile(join(dir,'build.json'),JSON.stringify(await run('return [...document.querySelectorAll(".bd-design")].map(c=>c.innerText)')),{flag:'wx'})
    console.info('[desktop-journey] designer passed')
    const prior=service.getConversation().sessionId
    await click('新建对话')
    await wait('separate session','return !document.querySelector(".bd-design")')
    if(prior===service.getConversation().sessionId)throw Error('reused local design session')
    console.info('[desktop-journey] design isolation passed')
    await pause(600)
  }
  if(!audit){
  await click('临时 BD')
  await fill('textarea[aria-label="临时构筑码"]',code)
  await click('载入快照')
  await wait('snapshot','return !!button("解除固定")')
  }
  const session=service.getConversation().sessionId
  const combo=process.env.SUPERPOE_SCENARIO==='combo'
  const prompts=recheck?['预算 3 神圣，这两双鞋哪双能补满火抗，又不掉伤害？','我的电球和烈炎风暴哪个伤害高？说明比较口径。','只看防御，按有效生命比较可验证的词缀投入。','帮我退回两点天赋，不能破坏原有连线。','还有 3 点天赋，比较生存优先和输出优先。']:audit?['感电是什么？查本地资料并给我可以点开的来源。','结合当前构筑检查生存，为什么总被秒？','计算当前构筑的伤害构成，列出主技能与 Full DPS 的贡献。','还有 3 点天赋怎么提高生存？','退回两点天赋，尽量保生存']:combo?['预算 3 神圣，这两双鞋哪双能补满火抗，又不掉伤害？','按上一轮的候选 A 试穿，再用 3 点天赋提高生存。请对比原构筑和组合方案。','还剩 3 点天赋，怎么加？','计算当前构筑的伤害构成，列出主技能与 Full DPS 的贡献。','结合当前构筑检查生存，为什么总被秒？']:['预算 100 神圣，哪双鞋可以加混沌抗性，又不掉伤害？','只有 50 神圣','可以掉 5% 伤害，尽量省钱','提高到 3 神圣，不掉伤害','还剩 3 点天赋，怎么加？','换稳一点的路线','规划到 100 级','帮我做一份带装备图和天赋图的两页 PPT','把第二页改成提醒新手先核对抗性，保留第一页']
  for(const [i,q] of prompts.entries()){
    if(service.getConversation().sessionId!==session||service.getConversation().tasks.length!==i)throw Error('session changed')
    if(audit&&i===1){
      await click('临时 BD')
      await fill('textarea[aria-label="临时构筑码"]',code)
      await click('载入快照')
      await wait('snapshot','return !!button("解除固定")')
    }
    await fill('.desk-compose:last-child .desk-input textarea',q)
    await wait('submit','const b=document.querySelector(".desk-input button[aria-label=发送]");if(b&&!b.disabled){b.click();return true}')
    let complete=false
    for(let n=0;n<360;n++){
      await pause(500)
      const c=service.getConversation()
      if(c.sessionId!==session)throw Error('session changed')
      const task=c.tasks[i]
      if(!task||task.result.status==='running')continue
      await pause(600)
      const evidence=await run('const count=s=>Array.from(document.querySelectorAll(s)).filter(el=>el.offsetWidth).length;return {offers:count(".offer-picks button"),maps:count(".route-map canvas"),levels:count(".growth-list>div"),pictures:count(".ev-picture"),decks:count(".ev-card button")}')
      await writeFile(join(dir,'desktop-'+i+'.json'),JSON.stringify({q,task,evidence}),{flag:'wx'})
      const rect=await run('const {x,y,width,height}=document.querySelector(".desk").getBoundingClientRect();return {x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(width),height:Math.floor(height)}')
      await writeFile(join(dir,'desktop-'+i+'.png'),(await page.capturePage(rect)).toPNG(),{flag:'wx'})
      console.info('[desktop-journey]',i,task.result.status,JSON.stringify(evidence))
      if(audit&&i===3&&task.result.status==='answered'&&task.result.project?.plans.length){
        await wait('apply','const b=Array.from(document.querySelectorAll("aside button")).find(b=>b.innerText.trim()==="基于此方案继续");if(b){b.click();return true}')
        await wait('branch','return !!button("撤销上一步")')
      }
      if(combo&&i===1&&task.result.status==='answered'&&task.result.project?.plans.some(p=>p.steps?.some(s=>s.kind==='offer'))){
        await click('基于此方案继续')
        await wait('branch','return !!button("撤销上一步")')
        await click('撤销上一步')
        await wait('undo','return !button("撤销上一步")&&!!button("解除固定")')
        console.info('[desktop-journey] branch undo passed')
      }
      complete=true
      break
    }
    if(!complete)throw Error('task timeout')
  }
}
