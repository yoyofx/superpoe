// Only called in the opt-in dev desktop test, with isolated chat history.
import type {BrowserWindow} from 'electron'
import {readFile,writeFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {deflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {readTree,route} from '../../src/agent/core/lab.js'
import type {AgentService} from './agentService.js'
const pause=(n:number)=>new Promise(r=>setTimeout(r,n))
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
export async function compoundJourney(win:BrowserWindow,service:AgentService,dir:string,run:(s:string)=>Promise<any>,click:(s:string)=>Promise<void>,fill:(s:string,v:string)=>Promise<void>,wait:(l:string,s:string)=>Promise<void>){
 const script=await readFile('docs/ai-agent/compound-acceptance.md','utf8')
 const fixture=await readFile('scripts/spec/fixtures/stormweaver.xml','utf8')
 const tree=JSON.parse(await readFile('public/data/tree-web-1_0.json','utf8'))
 const base=fixture.replace(/<Tree[^>]*>[\s\S]*?<\/Tree>/,'<Tree activeSpec="1"><Spec treeVersion="1_0" classId="7" classInternalId="7" ascendClassId="1" ascendancyInternalId="Sorceress1" masteryEffects="" nodes=""></Spec></Tree>')
 const state=readTree(base)
 const socket=route(state,tree,{budget:90,targets:['28544']}).path
 const dual=base.replace('nodes=""></Spec>','nodes="'+socket.join(',')+'"><Sockets><Socket nodeId="28544" itemId="99"/></Sockets></Spec>').replace('<Item id="1">','<Item id="99">Rarity: MAGIC\nSapphire\nItem Level: 70\nImplicits: 0\n10% increased Spell Damage</Item><Item id="1">')
 const target=route(readTree(dual),tree,{budget:80,targets:['45918']}).path
 if(!target.includes('45918')||!dual.includes('itemId="9" name="Weapon 1 Swap"')||!dual.includes('<Item id="99">'))throw Error('fixture invalid')
 const large=base.replace('nodes=""></Spec>','nodes="'+route(state,tree,{budget:97,targets:['28544','45918','32763','26196','61419'].filter(id=>tree.nodes[id]?.type==='JewelSocket'||id==='45918')}).path.join(',')+'"></Spec>')
 const duplicate=base.replace(/mainSocketGroup="1"/,'').replace(/<Skill\b[^>]*>\s*<Gem [^>]*skillId="FirestormPlayer"[\s\S]*?<\/Skill>/,s=>s+'\n'+s.replace(/<Gem [^>]*skillId="Support[^>]+\/>/,''))
 const page=win.webContents
 const filter=process.env.SUPERPOE_CASES?.split(',')
 const extra=process.env.SUPERPOE_TASK_AUDIT==='1'
 const docs=script.split(/^### S/gm).slice(1)
 if(extra){
   const tasks=JSON.parse(await readFile('docs/ai-agent/task-audit/batch.template.json','utf8'))
   for(const task of tasks.cases.filter((c:{id:string})=>c.id.startsWith('D'))){
     docs.push([task.id,...task.turns.map((t:{question:string},i:number)=>'| '+(i+1)+' | '+t.question+' |')].join('\n'))
   }
   docs.sort((a,b)=>Number(b.startsWith('D'))-Number(a.startsWith('D')))
 }
 const input='.desk-compose:last-child .desk-input textarea'
 const blocked:Record<string,string>={'07':'仅当前知识库版本，未安装第二个历史版本。','08':'开发环境，未在干净安装环境注入下载与登录故障。','09':'无游戏测试客户端与隔离测试账号，未对真实账号操作。'}
 for(const doc of docs){
   const n=doc.startsWith('D')?doc.split('\n')[0]:doc.slice(0,2)
   if(filter&&!filter.includes(n))continue
   const qs=[...doc.matchAll(/^\| ([123]) \| (.+?) \|/gm)]
   const xml=n==='02'?dual:n==='04'?duplicate:n==='10'?large:base
   const attached=!['01','05','08','09'].includes(n)
   let session=''
   const prefix=n.startsWith('D')?n:'S'+n
   const output=join(dir,prefix)
   if((await readdir(dir)).some(s=>s===prefix+'-1.json'))continue
   const init=async()=>{
     await click('新建对话')
     await pause(750)
     session=service.getConversation().sessionId
     if(service.getConversation().tasks.length)throw Error('nonempty session')
     if(attached){
       await click('临时 BD')
       await wait('paste tab','const tab=document.querySelector(".bd-picker-switch button:last-child");if(tab&&!tab.disabled){tab.click();return true}')
       await fill('textarea[aria-label="临时构筑码"]',deflateSync(xml).toString('base64url'))
       await click('载入快照')
       await wait('temporary snapshot','return !!button("解除固定")')
     }
     if(n==='07'||n==='08')await run('const e=[...document.querySelectorAll("select")].find(s=>s.offsetWidth&&s.querySelector("option[value=local]"));if(!e)throw Error("local mode missing");e.value="local";e.dispatchEvent(new Event("change",{bubbles:true}))')
     if(n==='06')await wait('recovery enabled','const b=document.querySelector(".desk-resume input[type=checkbox]");if(b&&!b.checked)b.click();return !!b?.checked')
     await pause(500)
   }
   let setup=''
   if(n!=='09')try{await init()}catch(e){setup=String(e).slice(0,140)}
   for(const [,i,question] of qs){
     // Supply the referents in the public fixture, preserving the original test question.
     const context:Record<string,string>={
       'D06-1':"主手 Adonia's Ego",
       'D06-2':'#45918',
       'D08-1':'副手 Sacred Flame，Shrine Sceptre，物等 86，Gain 71% of Damage as Extra Fire Damage',
     }
     const reference=context[n+'-'+i]
     const q=reference?question+'（引用：'+reference+'）':question
     const start=Date.now(),file=output+'-'+i
     const record:any={q,session:hash(session),at:new Date().toISOString(),blocked:blocked[n],fixture:attached?hash(xml):undefined,points:n==='02'?{socket,target}:undefined,actions:[]}
     try{
       if(setup)throw Error(setup)
       if(n==='09'||n==='08'&&i!=='1'){record.status='blocked';continue}
       if(n==='D07'&&i==='2'){
         process.env.SUPERPOE_TEST_TRADE_FAILURE='429'
         record.actions.push('测试环境注入 HTTP 429')
       }
       if(service.getConversation().sessionId!==session)throw Error('session changed')
       const count=service.getConversation().tasks.length
       const before=await run('return document.querySelectorAll(".bd-design").length')
       if(n==='06'&&i==='2'){
         await run('const data=new DataTransfer();data.setData("text/plain","Rarity: RARE\nDusk Stride\nSekhema Sandals\nItem Level: 81\nImplicits: 0\n+35% to Chaos Resistance".replaceAll("\\n","\\n"));document.querySelector(".desk-input textarea").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}))'.replaceAll('\n','\\n'))
         await pause(400)
       }
       await fill(input,q)
       await wait('send','const b=document.querySelector(".desk-input button[aria-label=发送]");if(b&&!b.disabled){b.click();return true}')
       for(let j=0;j<275;j++){
         await pause(500)
         if(service.getConversation().sessionId!==session)throw Error('unexpected session')
         const task=service.getConversation().tasks[count]
         if(task?.result.status==='running'&&n==='06'&&i==='2'&&!record.cancel){
           record.cancel=await run('const b=document.querySelector(".desk-input button[aria-label=停止]");if(b){b.click();return true}')
         }
         if(task&&task.result.status!=='running'){
           if(task.result.status==='answered'&&task.result.workbench==='design'){
             const ready=await run('const cards=document.querySelectorAll(".bd-design");const c=cards[cards.length-1];return cards.length>'+before+'&&c&&(c.querySelector("nav")||c.innerText.includes("重新编辑"))?c.innerText:null')
             if(!ready)continue
             record.answer=ready
           }
           record.status=task.result.status
           record.sent=task.question
           record.stages=task.stages
           record.result=JSON.parse(JSON.stringify(task.result,(key,v)=>['raw','xml','localRaw','buildCode','importedBuildCode'].includes(key)?undefined:v))
           break
         }
         const local=await run('const cards=document.querySelectorAll(".bd-design");if(cards.length>'+before+'){const c=cards[cards.length-1];if(c.querySelector("nav")||c.innerText.includes("重新编辑"))return c.innerText}const a=document.querySelector(".desk-local");if(a?.innerText.includes('+JSON.stringify(q)+')&&!/等待本地|正在核对/.test(a.innerText))return a.innerText;if(button("确认保存副本")&&document.querySelector(".desk-resume .conversation-plan"))return document.querySelector(".desk-resume .conversation-plan").innerText')
         if(local){record.status='local';record.answer=local;break}
         if(j>20&&!task&&!await run('return !!button("取消试算")')){record.status='no-task';break}
       }
       if(!record.status)record.status='timeout'
       await pause(850)
       if(n==='01'&&i==='2'&&process.env.SUPERPOE_VERIFY_QUOTES==='1'){
         const card='const card=[...document.querySelectorAll(".bd-design")].at(-1);'
         await run(card+'const btn=[...card.querySelectorAll("button")].find(b=>b.textContent==="查询整套实价并试穿");if(!btn)throw Error("quote missing");btn.click()')
         record.actions.push('逐槽搜索官方集市，不购买')
         for(let k=0;k<500;k++){
           await pause(500)
           const text=await run(card+'return card.innerText')
           if(!text.includes('取消查价')){record.answer=text;break}
         }
         console.info('[quote]',record.answer?.split('\n').filter((s:string)=>/快照|未取得|未试穿|实际挂牌/.test(s)).join(' '))
       }
       if(n==='10'&&i==='3'){
         for(const [label,ext] of [['导出 PPTX','pptx'],['离线网页','html']]){
           if(!await run('return !!button('+JSON.stringify(label)+')'))continue
           const saved=new Promise<boolean>(resolve=>{
             const timer=setTimeout(()=>{page.session.removeListener('will-download',handler);resolve(false)},25000)
             const handler=(_:Electron.Event,item:Electron.DownloadItem,source:Electron.WebContents)=>{
               if(source!==page||item.getFilename()!=='SuperPoE2-Build.'+ext)return
               page.session.removeListener('will-download',handler)
               item.setSavePath(join(dir,'S10.'+ext))
               item.once('done',(_e,state)=>{clearTimeout(timer);resolve(state==='completed')})
             }
             page.session.on('will-download',handler)
           })
           await click(label)
           record.actions.push(label+' '+await saved)
           await pause(600)
         }
       }
       const ui=await run('const d=document.querySelector(".desk");const last=[...d.querySelectorAll("[data-turn]")].at(-1);last?.scrollIntoView({block:"end"});const {x,y,width,height}=d.getBoundingClientRect();return {rect:{x:Math.ceil(x),y:Math.ceil(y),width:Math.floor(width),height:Math.floor(height)},text:last?.innerText?.slice(0,4000),maps:d.querySelectorAll("canvas").length,images:d.querySelectorAll(".ev-picture").length,errors:[...d.querySelectorAll("[role=alert]")].map(e=>e.innerText)}')
       record.ui=ui
       await pause(400)
       await writeFile(file+'.png',(await page.capturePage(ui.rect)).toPNG(),{flag:'wx'})
       if(n==='06'&&i==='2'){
         await click('新建对话');await pause(600)
         record.switched=service.getConversation().sessionId!==session
         service.switchConversation(session);await pause(600)
         page.reload()
         await pause(3000);await click('AI 工作台')
         await wait('chat','if(document.querySelector(".desk-main")?.offsetWidth)return true;const b=button("智能对话");if(b)b.click()')
         await pause(1400)
         record.restored=await run('return !!button("解除固定")')
         record.sameSession=service.getConversation().sessionId===session
         record.actions.push('切换会话并重载渲染器，未重启主进程')
       }
     }catch(e){record.error=String(e).slice(0,180);record.status||='failed'}
     finally{
       delete process.env.SUPERPOE_TEST_TRADE_FAILURE
       record.elapsed=Date.now()-start
       await writeFile(file+'.json',JSON.stringify(record,null,2),{flag:'wx'})
       console.info('[compound]',n,i,record.status,record.error||'')
     }
   }
   if(n==='06')await run('const b=document.querySelector(".desk-resume input[type=checkbox]");if(b?.checked)b.click()')
   if(n==='07'||n==='08')await run('const e=[...document.querySelectorAll("select")].find(s=>s.offsetWidth&&s.querySelector("option[value=local]"));if(e){e.value="auto";e.dispatchEvent(new Event("change",{bubbles:true}))}')
 }
 console.info('[compound] finished')
}
