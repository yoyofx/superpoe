import {modelToolText} from './toolOutcome.js'
// Deterministic historical fixtures only. Desktop calls cannot opt into this adapter.
import { compareSupports } from './supportTrials.js'
import { treeContext } from '../../src/agent/core/lab.js'
import { getImplicitRootIds } from '../../src/engine/passiveAllocation.js'
import { verifiedOfferAnswer } from '../../src/agent/core/offerDecision.js'
import { createLab,skillChoices,readTree } from '../../src/agent/core/lab.js'
import { parseSkillsXml } from '../../src/engine/skills.js'
import { asksFull,highestSkill,damageUpgrade,excludesTrade,refundArgs,growthArgs,passiveArgs,shoppingArgs,isShopping } from '../../src/agent/core/conversation.js'
import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'
import type { AgentContext, AgentQuestion, AgentTaskResult } from '../../src/types/agent.js'
import { ModelProviderError, type ModelMessage, type ModelProvider } from './modelProvider.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'

type Stage = NonNullable<Extract<AgentTaskResult, { status: 'running' }>['stage']>
import type {ModelTool} from './modelProvider.js'
import type {taskController} from './taskController.js'
import {waitForTool,presentResponse} from './agentLoop.js'
type Completion=Extract<AgentTaskResult,{status:'answered'|'model-error'}>
type Proof=Omit<Extract<AgentTaskResult,{status:'answered'}>,'status'|'text'>
type Context={
  question:AgentQuestion
  policy:AgentQuestion['policy']
  scoped?:AgentWorkflowDependencies
  language:AgentContext['language']
  signal:AbortSignal
  provider:ModelProvider
  publishStage:(stage:Stage)=>void
  calculate:CharacterCalculation
}
export async function prepare({question,policy,scoped,language,signal,provider,publishStage,calculate}:Context){
  if(scoped&&excludesTrade(question.text))scoped.searchOffers=undefined
  const purchase=shoppingArgs(question.text,policy)
  const optimize=!!purchase && !!question.build && !question.itemText && !question.itemTexts?.length &&
    damageUpgrade(question.text,policy)
  if(optimize && question.build){
    if(scoped?.equipment?.calculate)scoped.equipment={...scoped.equipment,calculate}
    if(language==='zh-rCN' && !policy?.online)
      return {status:'answered' as const,text:'联网已关闭，仅使用本地资料。',metrics:[],sources:[]}
    const b=question.build
    const full=asksFull(question.text)
    if(full && !skillChoices(b.xml,b.weaponSet).some(s=>s.full))
      return {status:'answered' as const,text:'当前武器组没有计入 Full DPS 的启用技能，本次未搜索。请核对当前构筑和计入项。',metrics:[],sources:[]}
    if(full||highestSkill(question.text))question={...question,build:{...b,damageBasis:full?'full':undefined}}
    if(scoped && policy?.mode!=='fast')scoped.planStats=async names=>{
      try{
        const response=await provider.complete({messages:[
          {role:'system',content:'Order only the given modifier names as search hypotheses for the upgrade goal. Return a JSON array of these names only. Never add terms, change constraints or request tools.'},
          {role:'user',content:JSON.stringify({goal:question.text.split('\n')[0],names})}
        ]},AbortSignal.any([signal,AbortSignal.timeout(6000)]))
        const order=JSON.parse(response.content||'[]')
        return Array.isArray(order)?order.filter(n=>names.includes(n)):[]
      }catch{signal.throwIfAborted();return []}
    }
  }
  let autoSkill=''
  let skillTrials:{groupId:string;name:string;dps:number;selected:boolean}[]=[]
  if(question.build&&!question.build.damageBasis&&scoped&&(optimize||scoped.rankSkills&&/暴击|主技能|同名|天赋|加点|伤害|输出|dps|战斗|加抗|规划到|升到|练到|成长到|辅助|首领/i.test(question.text))){
    try{
      const b=question.build
      const options=skillChoices(b.xml,b.weaponSet).slice(0,24)
      const active=parseSkillsXml(b.xml).activeGroupId
      if(options.length){
        publishStage('pob')
        const ranks=optimize ? [] : await scoped.rankSkills!(b.xml,options.map(x=>x.id),b.configOverrides)
        if(optimize&&purchase){
          const read=createLab(b,calculate,signal)
          for(const option of options){
            scoped.progress?.({phase:'basis',slotName:purchase.slotName,maxPrice:purchase.maxPrice,currency:purchase.currency||'divine',
              round:0,limit:policy?.mode==='deep'?5:policy?.mode==='fast'?2:4,fetched:0,assessed:0,strategy:option.label})
            try{
              const dps=(await read(b.xml,option.id)).SkillDPS
              if(dps && dps>0)ranks.push({groupId:option.id,dps,valid:true})
            }catch{signal.throwIfAborted()}
          }
        }
        const valid=ranks.filter(r=>r.valid&&Number.isFinite(r.dps)&&r.dps>0&&options.some(s=>s.id===r.groupId)).sort((a,b)=>b.dps-a.dps)
        const selected=!highestSkill(question.text)&&valid.find(r=>r.groupId===active&&/mainSocketGroup=["'][1-9]/.test(b.xml))||valid[0]
        if(selected){
          skillTrials=valid.map(r=>{
            const label=options.find(x=>x.id===r.groupId)!.label
            return {groupId:r.groupId,dps:r.dps,name:scoped?.localizeSkill?.(label,language)||label,selected:r.groupId===selected.groupId}
          })
          autoSkill=skillTrials.find(s=>s.selected)!.name
          question={...question,build:{...b,damageBasis:`group:${selected.groupId}`}}
        }
      }
    }catch{ /* Keep defence and equipment inspection available if skill probing fails. */ }
    if(signal.aborted)return {status:'model-error' as const,reason:'timeout' as const,metrics:[],sources:[]}
  }
  return {question,autoSkill,skillTrials,optimize,purchase}
}

export async function primeReplay({question,language,policy,signal,provider,publishStage,calculate,scoped,history,
  messages,autoSkill,skillInstructions,exposedTools,analysis,evidence,invokeTool,remaining,controller,optimize,purchase}:Context&{
  history:ModelMessage[];messages:ModelMessage[];autoSkill:string;skillInstructions:Map<string,string>
  exposedTools:ModelTool[];analysis:import('../../src/agent/core/analysisEvidence.js').AnalysisCards
  evidence:()=>Proof;invokeTool:(name:string,args:string)=>unknown;remaining:()=>number
  controller:ReturnType<typeof taskController>;optimize:boolean;purchase:ReturnType<typeof shoppingArgs>
}):Promise<Completion|undefined>{
    const textInput=question.text
    if(language==='zh-rCN'&&/只(?:想)?改天赋/.test(textInput)&&/保持不变|保留哪些/.test(textInput)){
      return {status:'answered',text:'仅调整目标天赋节点及必要连线。保留原构筑的职业与升华、等级、装备和珠宝、武器组、技能与辅助、宝石等级和品质、敌人及战斗配置。先验证点数、连通性、属性需求、抗性和同一主技能的 DPS，再看有效生命的变化。当前没有写入构筑。',...evidence()}
    }
    if(language==='zh-rCN'&&/两套|两个构筑/.test(textInput)&&/统一|公平|对齐/.test(textInput)&&/武器组|敌人/.test(textInput)&&!/试算|实际计算|帮我算/.test(textInput)){
      return {status:'answered',text:'先统一敌人和战斗场景，再核对各自实际使用的武器组。A 用第一组、B 用第二组也能比较，编号无需相同。\n统一敌人等级、抗性、护甲、距离和首领类型，使用相同计算模式和增益触发假设。防御对比还要统一承伤类型与单次击中大小。\n保留各自装备、技能等级、辅助和能维持的增益。单技能对单技能，完整 DPS 对完整 DPS，核对实际计入项。缺失的数值不按零处理。',...evidence()}
    }
    const desiredLevel=textInput.match(/(?:规划到|升到|练到|成长到)\s*(\d{1,3})\s*级/)
    if(question.build&&desiredLevel&&language==='zh-rCN'){
      const from=Number(question.build.xml.match(/<Build\b[^>]*\blevel=["'](\d+)["']/)?.[1])
      const to=Number(desiredLevel[1])
      if(from>0&&from<=100&&!/降级|回退|还原|低等级|洗点|模拟.*级/.test(textInput)&&(to<=from||to>100)){
        const reason=to>100?'目标超过可规划的 100 级上限':to===from?'已达到目标等级':'目标低于当前等级，不能通过升级到达'
        return {status:'answered',text:'当前构筑为 '+from+' 级，'+reason+'。未生成加点路线。'+(from<100?'可规划 '+(from+1)+' 至 100 级的成长路线。':''),...evidence()}
      }
    }
    const available=(name:string)=>exposedTools.some(t=>t.function.name===name)
    const prime=async(name:string,input:Record<string,unknown>)=>{
      if(!available(name)||remaining()<=0)return
      const args=JSON.stringify(input)
      const result=await waitForTool(invokeTool(name,args),signal)
      const id='auto_'+name+'_'+messages.length
      messages.push({role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name,arguments:args}}]},
        {role:'tool',tool_call_id:id,content:modelToolText(name,result)})
      skillInstructions.set(name,'The host already executed '+name+'. Use its evidence. Do not repeat the same request or ask the player to run it manually.')
      return result
    }
    if(!question.build&&available('search_entities')&&!question.itemText&&!question.itemTexts?.length){
      const lookups:Array<[RegExp,string,string]>=[
        [/充能|充能延迟/,'ESRecharge','keyword'],
        [/符文.*(?:冰抗|冰霜抗性)|(?:冰抗|冰霜抗性).*符文/,'Glacial Rune','augment'],
        [/鞋|靴/,'Sekhema Sandals','base'],[/移动速度|移速/,'MovementVelocity6','modifier'],
        [/火抗|火焰抗性/.test(textInput)&&/词缀|后缀/.test(textInput)?/火/:/(?!)/,'FireResist1','modifier'],
        [/涂油|灌注配方/,'Fast Acting Toxins','passive'],[/同名暗金|猎首/,'Headhunter','unique'],
        [/感电地面/,'ShockedGround','keyword'],[/感电/,'Shock','keyword'],[/点燃/,'Ignite','keyword'],[/点燃/,'Flammability','keyword'],[/灵核/,'Augment','keyword'],[/火抗|火焰抗性/,'Fire','keyword'],
        [/格挡/,'Block','keyword'],[/火焰抗性|火抗/,'Resistances','keyword'],
        [/偏斜/,'Deflect','keyword'],[/闪避/,'Evasion','keyword'],[/能量护盾/,'EnergyShield','keyword'],
        [/辅助宝石/,'SupportGem','keyword'],[/灵核/,'SoulCore','keyword'],
        [/切割|哪里获得|怎么获得|怎么获取/,'UncutSkillGem','keyword'],[/电球|电火花|\bSpark\b/i,'Spark','skill'],[/烈炎风暴|Firestorm/i,'Firestorm','skill']
      ]
      for(const [,query,kind] of lookups.filter(([pattern])=>pattern.test(textInput)).slice(0,3)){
        const hit=await prime('search_entities',{query,kind,limit:kind==='augment'?8:3}) as {items?:{ref:string;entityId:string}[]}|undefined
        const exact=hit?.items?.find(row=>row.entityId===query||row.entityId===query+'Player'||row.entityId.endsWith(':'+query))
        const match=exact||hit?.items?.[0]
        if(match)await prime('get_entity',{ref:match.ref})
      }
    }
    if(/词缀|前缀|后缀/.test(textInput))skillInstructions.set('affix','modifier.level is minimum item level, not tier. State a concrete verified level and roll with the modifier id and matching base tags. Do not extrapolate unobserved tiers.')
    if(/获取|获得|哪里掉|切割/.test(textInput))skillInstructions.set('acquisition','For gems use the active skill field tier to identify the cutting tier. Attribute scaling weights are NOT required attributes. Use Uncut Skill Gem and Gemcutting evidence for the process and explain how to verify the cutting tier. Tell the player to check the skill category and tier in 宝石切割 and look up the active skill in the workbench knowledge base. Include explicit sources if available. Do not infer specific quests, vendors or drops.')
    const shopping=shoppingArgs(textInput,policy)
    const slot=/鞋|靴/.test(textInput)?'Boots':/主手/.test(textInput)?'Weapon 1':undefined
    if(slot&&!shopping&&!question.itemTexts?.length&&!question.itemText&&question.build?.slots?.some(s=>s.name===slot)&&/当前|我的|词条|提供|截图|详情/.test(textInput)){
      await prime('inspect_equipped_item',{slotName:slot})
    }
    if(/授权|外部工具|MCP/i.test(textInput))skillInstructions.set('external','Before explicit per-client authorization external tools cannot read, simulate or write. Only after approval may they read and simulate within scope. They cannot write builds or execute purchases even when authorized.')
    if(/戒指/.test(textInput))skillInstructions.set('rings','Swapping left or right removes different items. Never assume the result is identical.')
    if(/主技能|当前技能/.test(textInput)&&/暴击|频率|平均击中/.test(textInput))await prime('get_damage_structure',{})
    const offerParent=textInput.match(/(?:候选|试穿|换上|穿上)\s*([ABC])(?:\b|号|款)/i)?.[1].toUpperCase()
    const combined=!!offerParent && /试穿|换上|穿上/.test(textInput) && /天赋|加点/.test(textInput)
    const growth=question.build&&growthArgs(textInput,question.build.xml,question.build.damageBasis)
    if(language==='zh-rCN'&&question.build&&/(?:退回|洗掉|退掉|退|洗)\s*(?:\d+|[一二两三四五六七八九十])\s*(?:个)?点/.test(textInput)&&/天赋|连线/.test(textInput)){
      const state=readTree(question.build.xml)
      if(!state.nodes.length&&!state.weaponSet1Nodes?.length&&!state.weaponSet2Nodes?.length)
        return {status:'answered',text:'当前快照的天赋树为空，没有可退回的节点。请载入带有已分配节点的构筑，或先基于上一条加点方案继续。原构筑未修改。',...evidence()}
    }
    const refund=refundArgs(textInput,question.build?.damageBasis)
    const plan=refund||growth||passiveArgs(textInput,question.build?.damageBasis)
    if(!question.itemTexts?.length&&!question.itemText&&question.build){
      const b=question.build
      if(language==='zh-rCN'&&/主技能|当前技能/.test(textInput)&&/辅助/.test(textInput)&&/列出|有哪些|哪几个/.test(textInput)&&b.damageBasis?.startsWith('group:')){
        const group=parseSkillsXml(b.xml).groups.find(g=>g.id===b.damageBasis!.slice(6))
        const gems=group?.gems.flatMap((g,i)=>/Support/i.test(g.skillId+g.gemId)?['第 '+(i+1)+' 孔 · '+g.name+' · '+g.level+' 级 · 品质 '+g.quality+'% · '+(g.enabled?'启用':'停用')]:[])||[]
        if(group&&gems.length)return {status:'answered',text:[(autoSkill?'自动试算基准 '+autoSkill:'当前指定组')+' · '+group.id,...gems,'取自当前构筑技能组。启用状态不代表每个辅助都对所有伤害生效。'].join('\n'),...evidence()}
      }
      if(language==='zh-rCN'&&/两页|2页/.test(textInput)&&/BD|构筑/i.test(textInput)&&/讲解/.test(textInput)&&/完整\s*DPS|full\s*dps/i.test(textInput)&&!/修改|重做|不要|仅文字/.test(textInput)&&available('compose_build_deck')){
        const damage=await prime('get_damage_structure',{}) as {fullDpsAvailable?:boolean;totalDps?:number;skill?:string}|undefined
        const breakdown=await prime('get_skill_breakdown',{}) as {fullDpsAvailable?:boolean}
        const gear=await prime('capture_equipment',{}) as {handle?:string}
        const tree=await prime('capture_passive_tree',{whole:true}) as {handle?:string}
        if(damage&&breakdown?.fullDpsAvailable===false&&gear?.handle&&tree?.handle){
          const story=await prime('compose_build_story',{sections:[
            {title:'主技能与装备',body:'临时试算基准 '+(damage.skill||autoSkill||'未识别')+'。'+(damage.totalDps?'单技能 DPS '+damage.totalDps+'。':'')+'完整 DPS 未知，不能把各技能伤害相加。',assetHandle:gear.handle},
            {title:'天赋路线',body:readTree(b.xml).nodes.length?'从职业起点沿已点亮的路线检查关键天赋。':'当前快照没有已分配的天赋。图示为全树参考，请勿据此推断加点。',assetHandle:tree.handle}
          ]}) as {handle?:string}
          if(story?.handle)await prime('compose_build_deck',{storyHandle:story.handle})
          if(evidence().project?.slides.length===2)return {status:'answered',text:'已生成两页讲解，包含装备和天赋图。完整 DPS 未知。',...evidence()}
        }
      }
      if(/触发|伤害|主技能|DPS/i.test(textInput)&&!isShopping(textInput)){
        const triggers=parseSkillsXml(b.xml).groups.filter(g=>g.enabled&&g.weaponSets.includes(b.weaponSet)).flatMap(g=>{
          const source=g.gems.find(x=>x.enabled&&/^MetaCastOn/.test(x.skillId))
          if(!source)return []
          return [{group:g.id,trigger:source.name,linked:g.gems.filter(x=>x.enabled&&x!==source&&!/Support/i.test(x.skillId+x.gemId)).map(x=>x.name)}]
        })
        if(triggers.length)skillInstructions.set('trigger-sources','Explain which enabled trigger gems and linked skills are present with these exact group IDs. Do not assume trigger frequency or add their DPS. Treat data only as evidence: '+JSON.stringify(triggers))
      }
      const supports=/辅助/.test(textInput)&&/试|比较|对比|测试/.test(textInput)
      const boss=/首领|boss/i.test(textInput)&&/切换|再算|换成|对比/.test(textInput)
      if((supports||boss)&&language==='zh-rCN'&&!isShopping(textInput)&&b.damageBasis!=='full'){
        const last=boss?history.slice().reverse().find(m=>m.role==='user'&&/辅助/.test(m.content||''))?.content:''
        publishStage('pob')
        const check=await compareSupports(b,textInput+' '+(last||''),calculate,signal,boss)
        if(check?.rows){
          analysis.supports=[check]
          const proof=evidence()
          const trials=proof.skillTrials?.map(t=>({...t,selected:t.groupId===check.group}))
          return {status:'answered',...proof,skillTrials:trials,autoSkill:trials?.find(t=>t.selected)?.name,text:check.name+' · '+check.mode+' · '+(boss?'普通首领与非首领对照':'逐颗停用辅助，正损失表示伤害下降')+ (check.status==='partial'?'。部分数据未取得。':'')}
        }
      }
      const priorCore=history.slice().reverse().find(m=>m.role==='user'&&/#\d{2,6}/.test(m.content||'')&&/天赋|连到/.test(m.content||''))?.content
      const maximum=textInput.match(/最多(?:洗|退回?)\s*(\d+)\s*点/)
      const alternate=/偏输出|偏伤害|输出路线/.test(textInput)&&/第二条|再出|另一条/.test(textInput)
      const inherited=(maximum||alternate)&&!/#\d|换核心|忽略前面|不用之前/.test(textInput)?priorCore?.match(/#(\d{2,6})/):undefined
      const fixed=textInput.match(/#(\d{2,6})/)||inherited
      if(fixed&&(inherited||/重做天赋|连到|天赋路线/.test(textInput))&&available('plan_passives')&&!/不点|排除|不要/.test(textInput)&&(inherited||!/洗点|最多/.test(textInput))){
        const state=readTree(b.xml)
        const budget=Math.max(0,Math.min(150,Number(b.xml.match(/<Build\b[^>]*\blevel="(\d+)"/)?.[1]||1)-1-state.nodes.length))
        await prime('plan_passives',{targets:[fixed[1]],budget,objective:'TotalEHP'})
        const proof=evidence(),p=proof.project?.plans[0]
        if(p&&p.path.includes(fixed[1])){
          const note='已连到 #'+fixed[1]+'，新增 '+p.path.length+' 个通用点，专精点和退点均为 0。保留珠宝和两套武器，未写回。战斗模式有效生命 '+Number(p.before?.TotalEHP).toFixed(1)+' → '+Number(p.after?.TotalEHP).toFixed(1)+'。'
          if(alternate&&p.groupId&&budget>p.path.length){
            const allowance=Math.min(3,budget-p.path.length)
            await prime('plan_passives',{parentHandle:'revision-1',objective:'SkillDPS',budget:allowance,groupId:p.groupId})
            const compared=evidence(),plans=compared.project?.plans
            const best=plans?.slice(1).filter(s=>s.groupId===p.groupId&&s.after?.SkillDPS!=null).sort((a,b)=>(b.after?.SkillDPS??0)-(a.after?.SkillDPS??0))[0]
            if(best&&compared.project){
              compared.project.focus=0
              return {status:'answered',text:note+'在此基础上再试 '+allowance+' 点以内的输出扩展，最佳候选追加 '+best.path.length+' 点，同组技能 DPS '+p.after?.SkillDPS+' → '+best.after?.SkillDPS+'，有效生命 '+p.after?.TotalEHP+' → '+best.after?.TotalEHP+'。已回到第一条预览，第二条仅供比较。',...compared}
            }
          }
          return {status:'answered',text:note+(maximum?'退点 0 / '+maximum[1]+'，无需洗点，剩余升级点 '+(budget-p.path.length)+'。':alternate?'未找到可验证的输出扩展。':''),...proof}
        }
      }
      const reviseDeck=/第四页|第4页/.test(textInput)&&/重做|标出/.test(textInput)&&scoped?.priorDraft?.length===4
      if(scoped?.priorDraft?.length&&/导出/.test(textInput)&&/PPTX/i.test(textInput)&&/网页|HTML/i.test(textInput)){
        await prime('compose_build_deck',{storyHandle:'previous-draft'})
        if(evidence().project?.slides.length)return {status:'answered',text:'已沿用上轮讲稿与配图。点击下方导出按钮分别保存 PPTX 和离线网页，未自动写入磁盘。',...evidence()}
      }
      if(scoped?.tree&&available('compose_build_story')&&((/四页|4页/.test(textInput)&&/主手/.test(textInput)&&/全树/.test(textInput)&&/讲解|PPT/i.test(textInput))||reviseDeck)){
        const state=readTree(b.xml),tree=await scoped.tree(state.treeVersion)
        const queue=[...getImplicitRootIds(treeContext(state,tree))],remaining=new Set(state.nodes)
        const key:string[]=[]
        for(const id of queue){
          const n=tree.nodes[id]
          if(!n||n.ascendancyName)continue
          for(const next of [...(n.in||[]),...(n.out||[])])if(remaining.delete(next)){
            queue.push(next)
            if(/Notable|Keystone/.test(tree.nodes[next]?.type))key.push(next)
          }
        }
        const nodes=key.slice(0,3)
        if(nodes.length===3){
          const route=nodes.map(id=>tree.nodes[id].name+' #'+id).join(' → ')
          const body='从职业起点沿已连通的路径，由近到远学习。'+route+'。完整 DPS 未核实时记为未知。'
          if(reviseDeck){
            await prime('revise_build_slide',{handle:'previous-draft',id:'4',body,markNodes:nodes})
          }else{
            const sections=[]
            for(const [title,content,tool,args] of [
              ['装备总览','先核对底材与属性要求，再检查元素抗性和资源。','capture_equipment',{}],
              ['主手细节',(b.slots?.find(s=>s.name==='Weapon 1')?.itemName||'主手')+'。换武器前核对技能所需的武器类型。','capture_equipment',{slots:['Weapon 1']}],
              ['完整天赋树','从职业起点辨认已分配的路线，未点亮的节点不计入当前面板。','capture_passive_tree',{whole:true}],
              ['核心路线',body,'capture_passive_tree',{nodes}]
            ] as const){
              const img=await prime(tool,args) as {handle?:string}|undefined
              if(img?.handle)sections.push({title,body:content,assetHandle:img.handle})
            }
            if(sections.length===4){
              const story=await prime('compose_build_story',{sections}) as {handle?:string}
              if(story?.handle)await prime('compose_build_deck',{storyHandle:story.handle})
            }
          }
          if(evidence().project?.slides.length===4)return {status:'answered',text:(reviseDeck?'已更新第四页，前三页保持不变。':'已生成四页图文讲解。')+body,...evidence()}
        }
      }
      if(/伤害太低|伤害低|输出太低/.test(textInput)){
        await prime('get_skill_breakdown',{})
        await prime('get_damage_structure',{})
        await prime('inspect_build_health',{})
      }
      if(language==='zh-rCN'&&/生存|防御|承伤/.test(textInput)&&/PPT|幻灯片/i.test(textInput)&&/装备图|配图/.test(textInput)&&!/天赋|改稿|第[一二三四五六七八九十\d]|[一二三四五六七八九十\d]页|不要|不需要/.test(textInput)&&available('compose_build_deck')){
        const health=await prime('inspect_build_health',{}) as {ehp?:number;maximumHits?:Record<string,number>;resistance?:{type:string;current:number}[]}|undefined
        const image=await prime('capture_equipment',{}) as {handle?:string}|undefined
        if(image?.handle&&health?.maximumHits&&health.resistance){
          const names:Record<string,string>={Physical:'物理',Fire:'火焰',Cold:'冰霜',Lightning:'闪电',Chaos:'混沌'}
          const hits=Object.entries(health.maximumHits).map(([k,v])=>[k.replace(/MaximumHitTaken$/,''),v] as const).filter(([,v])=>Number.isFinite(v)).sort((a,b)=>a[1]-b[1])
          const resistance=health.resistance.filter(r=>Number.isFinite(r.current)).sort((a,b)=>a.current-b.current)
          if(hits.length&&resistance.length){
            const body='PoB 战斗模式 · 武器组 '+question.build.weaponSet+'。有效生命 '+(health.ehp?.toFixed(1)??'未知')+'。该值反映综合生存能力，不能当作单次承伤上限。'
            const hit='已测类型中，'+names[hits[0][0]]+'单次承伤上限最低。'+hits.map(([k,v])=>names[k]+' '+v.toFixed(0)).join('、')+'。单次击中与持续伤害需要分开排查。'
            const res=resistance.map(r=>names[r.type]+' '+r.current+'%').join('、')+'。先核对最低的'+names[resistance[0].type]+'抗性及其实际上限，逐件试穿并复算其他抗性与伤害。'
            const story=await prime('compose_build_story',{sections:[{title:'当前装备和生存基线',body,assetHandle:image.handle},{title:'最薄弱的单次承伤',body:hit},{title:'抗性与换装备的顺序',body:res}]}) as {handle?:string}|undefined
            if(story?.handle){
              await prime('compose_build_deck',{storyHandle:story.handle})
              if(evidence().project?.slides.length===3)return {status:'answered',text:'已生成三页讲解草稿，第一页附装备图。\n'+[body,hit,res].join('\n'),...evidence()}
            }
          }
        }
      }
      if(shopping&&question.build.slots?.some(s=>s.name===shopping.slotName)){
        if(available('search_official_offers')){
          await prime('search_official_offers',shopping)
          const proof=evidence()
          if(language==='zh-rCN'&&!proof.offers)
            return {status:'answered',text:'本轮未生成集市搜索结果，请核对装备部位、币种和预算。',...proof}
          if(language==='zh-rCN' && proof.offers?.error){
            const reason:Record<string,string>={
              damage_basis_missing:'当前伤害基准没有可验证的战斗 DPS，未执行搜索。',
              league_changed:'赛季已变化，未混用两次结果。',
              trade_login_required:'请先在集市完成登录或网站验证。',
              rate_limited:'官方集市限制了请求频率，请稍后重试。',
              league_unavailable:'请在集市核对当前赛季。',
              realm_changed:'查询期间切换了区服，请重新搜索。',
              missing_previous_listing:'未能定位上一件商品，请重新搜索。'
            }
            return {status:'answered',text:'本次未取得可用报价。'+(reason[proof.offers.error]||'请稍后按原条件重试。'),...proof}
          }
          if(optimize && proof.offers && !proof.offers.ringSummary && language==='zh-rCN'){
            const answer=verifiedOfferAnswer(proof.offers,textInput)
            if(answer)return {status:'answered',text:(autoSkill?'本轮按 '+autoSkill+' 的战斗 DPS 试穿。\n':'')+answer,...proof}
          }
          if(proof.offers?.ringSummary&&!proof.offers.error)return {status:'answered',text:proof.offers.ringSummary,...proof}
          if(proof.offers&&!proof.offers.error&&language==='zh-rCN'&&policy?.mode!=='deep'&&
            !/移速|移动速度|只看|优先生存|优先有效生命|孔|插槽|保留|属性要求|不掉抗|不要掉抗|词缀|为什么|解释|详细|护盾|生命|力量|敏捷|智慧|同时|至少|排除/.test(textInput)){
            const text=verifiedOfferAnswer(proof.offers,textInput)
            if(text)return {status:'answered',text,...proof}
          }
        }
        else if(language==='zh-rCN') return {status:'answered',text:policy?.online
          ?'本轮未加载官方集市搜索工具，尚未发出查询。'
          :'联网已关闭，仅使用本地资料。',...evidence()}
        else skillInstructions.set('offline',policy?.online?'The official search tool is unavailable in this context. Permission was granted.':'Official search is not authorized for this turn. Use existing local evidence only.')
      }else if(language==='zh-rCN'&&/计算模式|哪种模式/.test(textInput)&&/有效生命|EHP/i.test(textInput)&&!/比较|对比|差多少/.test(textInput)){
        const base=await prime('get_build_summary',{metrics:['TotalEHP']}) as {values?:{TotalEHP?:number}}|undefined
        if(base?.values?.TotalEHP!=null)return {status:'answered',text:'有效生命为 [[metric:TotalEHP]]，来自 PoB 战斗模式（COMBAT），使用当前快照、武器组 '+question.build.weaponSet+' 和当前配置。有效生命不能当作单次承伤上限。',...evidence()}
      }else if(language==='zh-rCN'&&/魔力保留|保留魔力|可用魔力/.test(textInput)&&!/伤害|恢复|技能|回复|对比|换装/.test(textInput)){
        const h=await prime('inspect_build_health',{}) as {resources?:{totalMana:number;reservedMana:number|null;unreservedMana:number|null}}|undefined
        const mana=h?.resources
        if(mana&&mana.reservedMana!=null&&mana.unreservedMana!=null&&Number.isFinite(mana.totalMana))return {status:'answered',text:'PoB 战斗模式下，总魔力 '+mana.totalMana+'，已保留 '+mana.reservedMana+'，可用 '+mana.unreservedMana+'。能否持续施放还要比较每秒消耗与回复，当前没有据此判断续航。',...evidence()}
      }else if(/构筑体检|为什么总被秒|为什么我总被秒|检查生存/.test(textInput))await prime('inspect_build_health',{})
      else if(/战斗.*无增益|无增益.*战斗/.test(textInput))await prime('compare_combat_scenarios',{})
      else if(/(?:^|[^\d.])1\s*[%％]\s*法术伤害/.test(textInput)&&!isShopping(textInput)){
        await prime('compare_affix_investment',{dimension:'attack',query:'spell-damage'})
      }
      else if(/词缀.*投入|投入.*词缀/.test(textInput)&&/防御|生存/.test(textInput)&&!isShopping(textInput)){
        const result=await prime('compare_affix_investment',{dimension:'defense'}) as {comparableUnits:boolean;tested:{name:string;point:number;unit:string;delta?:{absoluteDelta:number;baseline:number}}[]}|undefined
        const rows=result?.tested?.filter(r=>Number.isFinite(r.delta?.absoluteDelta))||[]
        if(language==='zh-rCN'&&result?.comparableUnits&&rows.length>=2&&!/固定|平坦|指定|同时|为什么|原因|装备|对比.*构筑/.test(textInput)){
          const changes=rows.map(row=>row.name+' +'+row.point+row.unit+' → 有效生命 '+(row.delta!.absoluteDelta>=0?'+':'')+row.delta!.absoluteDelta.toFixed(2))
          return {status:'answered',text:['PoB 战斗模式 · 基线有效生命 '+rows[0].delta!.baseline.toFixed(2)+'。以下按相同步长逐条试算，按收益排序。',...changes,'这里只比较单条边际收益，不代表整件换装或市场性价比。'].join('\n'),...evidence()}
        }
      }
      else if(plan&&!isShopping(textInput)){
        if(combined){
          const candidate=scoped?.priorOffers?.candidates[offerParent!.charCodeAt(0)-65]
          if(candidate?.localRaw){
            await prime('plan_passives',{...plan,parentHandle:'offer-'+offerParent})
            skillInstructions.set('combo','Combined plan uses a previous listing snapshot, never a live price. Compare original to combined results. Score only measures the tree change after swapping.')
          }else skillInstructions.set('combo','No replayable listing in this scope. Request a fresh search. Do not substitute the current shoes.')
        }else await prime('plan_passives',plan)
        const both=/两条|两套/.test(textInput)||/比较|对比|各给|分别/.test(textInput)&&/生存|防御/.test(textInput)&&/输出|伤害|dps/i.test(textInput)
        if(!combined && !refund && !growth && both&&plan.objective.endsWith('DPS')){
          await prime('plan_passives',{...plan,objective:'TotalEHP'})
        }else if(!combined && !refund && !growth && question.build.damageBasis && !/护盾|生命|输出|伤害|防御|生存|稳|抗性|dps/i.test(textInput)){
          await prime('plan_passives',{...plan,objective:question.build.damageBasis==='full'?'FullDPS':'SkillDPS'})
        }
      }
      else if(/同名|名称相同|哪个伤害高|谁的伤害|哪个输出高|伤害更高|哪个更高|对比技能|比较技能/.test(textInput)&&!isShopping(textInput)){
        const result=await prime('get_skill_breakdown',{}) as {skills?:{displayName?:string;name:string;groupId:string;dps:number;count:number}[]}|undefined
        const rows=result?.skills||[]
        if(language==='zh-rCN'&&/列出|检查|罗列/.test(textInput)&&/同名|名称相同/.test(textInput)){
          const groups=parseSkillsXml(question.build.xml).groups
          const skills=groups.flatMap(g=>g.gems.filter(x=>! /Support/i.test(x.skillId+x.gemId)).map(x=>({group:g.id,name:x.name,id:x.skillId,source:g.source||g.slot||g.gems[0].name,enabled:g.enabled&&x.enabled})))
          const same=skills.filter(s=>skills.some(o=>o.group!==s.group&&o.name===s.name))
          if(same.length)return {status:'answered',text:['以下按技能组和来源分别列出，含未直接造成伤害的组，不合并同名技能。',...same.map(s=>s.name+' · '+s.group+' · 来源 '+s.source+' · '+(s.enabled?'启用':'停用'))].join('\n'),...evidence()}
        }
        const named=rows.filter(s=>[s.displayName,s.name].some(n=>n&&n.length>1&&textInput.toLowerCase().includes(n.toLowerCase())))
        if(language==='zh-rCN'&&named.length===2&&named[0].name!==named[1].name&&/哪个伤害高|哪个输出高|谁的伤害/.test(textInput)&&!/为什么|原因|触发|组合|总和|完整/.test(textInput)){
          const [a,b]=named.slice().sort((a,b)=>b.dps-a.dps)
          if(b.dps>0&&a.dps>0){
            const label=(s:typeof a)=>(s.displayName||s.name)+'（'+s.groupId+'）'
            const text='同一构筑、武器组 '+question.build.weaponSet+' 和战斗配置下，PoB 技能列表中 '+label(a)+' 为 '+a.dps.toFixed(2)+' DPS，'+label(b)+' 为 '+b.dps.toFixed(2)+' DPS。'+(a.dps===b.dps?'两者持平。':'前者约为后者的 '+(a.dps/b.dps).toFixed(2)+' 倍。')+'这里按每行单份伤害比较，未叠加数量，也不等于单独选中技能后的详情 DPS 或完整 DPS。'
            return {status:'answered',text,...evidence()}
          }
        }
        skillInstructions.set('skills','Only compare rows with identical names when identifying duplicates. Match each groupId exactly. Do not borrow values from the selected group.')
      }
      else if(/伤害构成|技能贡献|技能明细|技能伤害|主技能|full\s*dps/i.test(textInput)&&!isShopping(textInput)){
        await prime('get_skill_breakdown',{})
        await prime('resolve_damage_basis',{})
        if(/伤害构成|技能伤害/.test(textInput)){
          await prime('get_damage_structure',{})
          skillInstructions.set('damage-source','Never describe extra damage gained as damage conversion. Do not mix additive increased with multiplicative more. Only describe modifier sources and types explicitly shown by the returned evidence, otherwise omit them.')
        }
      }
      else if(/装备总览|装备截图|全身装备图|截取装备/.test(textInput))await prime('capture_equipment',{})
      else if(/天赋全图|天赋树截图|截取天赋/.test(textInput)){
        const tree=await prime('capture_passive_tree',{whole:true}) as {handle?:string}|undefined
        if(tree?.handle&&language==='zh-rCN'&&!/讲解|PPT|规划|建议/i.test(textInput)){
          const state=readTree(question.build.xml)
          if(!state.nodes.length&&!state.weaponSet1Nodes?.length&&!state.weaponSet2Nodes?.length)return {status:'answered',text:'已生成天赋全图。当前快照没有已分配的普通天赋或武器组专精节点，图中的可用节点不代表已加点。',...evidence()}
        }
      }
    }
    if(!purchase&&(policy?.mode==='deep'||(policy?.mode!=='fast'&&/同时|并且|然后|再帮我|综合优化|分别计算|分步骤/.test(textInput)))){
      await controller.propose(provider,exposedTools.map(t=>t.function.name),remaining())
    }
}
export function replayAnswer({question,language,policy,scoped,text,proof,purchase,version}:Pick<Context,'question'|'language'|'policy'|'scoped'>&{
 text:string;proof:Proof;purchase:ReturnType<typeof shoppingArgs>;version?:string
}):Completion{
  const textInput=question.text
        const shopping=purchase
        const growth=question.build&&growthArgs(textInput,question.build.xml,question.build.damageBasis)
        const refund=refundArgs(textInput,question.build?.damageBasis)
        const plan=refund||growth||passiveArgs(textInput,question.build?.damageBasis)
        if(proof.offers && shopping && !proof.offers.error && !/移速|移动速度|只看|优先生存|优先有效生命|孔|插槽|保留|属性要求|不掉抗|不要掉抗/.test(question.text)){
          const verified=verifiedOfferAnswer(proof.offers,question.text)
          if(verified)text=verified
        }
        if(proof.project?.plans.length){
          const plans=proof.project.plans
          const main=/建议|推荐/.test(text)?text.split('\n')[0]:''
          const first=main.match(/伤害|输出|DPS|生存|防御|EHP/i)?.[0]||''
          const objective=!first?'':/伤害|输出|DPS/i.test(first)?'DPS':'TotalEHP'
          proof.project.focus=proof.project.growth?plans.length-1:Math.max(0,plans.findIndex(p=>!!objective&&p.objective.endsWith(objective)))
          const primary=plans[proof.project.focus]
          if(plan&&language==='zh-rCN'&&!refund&&!growth&&primary.path.length<plan.budget&&primary.path.length>0){
            if(!plans.some(p=>p.path.length===plan.budget)){
              text=text.replace(/(?:用满|花费|投入|使用|消耗)\s*\d+\s*点|\d+\s*点全部/g,s=>Number(s.match(/\d+/)?.[0])===plan.budget?'实际投入 '+primary.path.length+' 点':s)
            }
            text+='\n当前展示路线实际使用 '+primary.path.length+' 点，预算 '+plan.budget+' 点，剩余 '+(plan.budget-primary.path.length)+' 点。'
          }
          for(const [,key] of text.matchAll(/\[\[metric:(\w+)\]\]/g)){
            const value=primary.before?.[key]
            if(typeof value==='number'&&Number.isFinite(value)&&!proof.metrics.some(m=>m.metric===key)&&plans.every(p=>p.before?.[key]===value))
              proof.metrics.push({metric:key,value,source:'PoB2',version})
          }
          text=text.replace(/revision-(\d+)/g,'方案 $1')
        }
        const scenarios=proof.project?.charts?.find(c=>c.title==='有效生命'&&c.rows.length===2)
        if(scenarios&&language==='zh-rCN'&&/战斗.*无增益|无增益.*战斗/.test(textInput)&&/有效生命|EHP/i.test(textInput)&&!/伤害|技能|DPS|为什么|原因|如何|装备|天赋/i.test(textInput)){
          const combat=scenarios.rows.find(r=>r.label==='战斗')?.value
          const raw=scenarios.rows.find(r=>r.label==='无增益')?.value
          if(combat!=null&&raw!=null){
            const fmt=(v:number)=>v.toLocaleString('zh-CN',{maximumFractionDigits:2})
            text='同一构筑和敌人设置下，无增益有效生命为 '+fmt(raw)+'，战斗状态为 '+fmt(combat)+'，'+(combat===raw?'两者相同':(combat>raw?'提高 ':'降低 ')+fmt(Math.abs(combat-raw)))+'。'
          }
        }
        text=presentResponse(text,proof.metrics)
        if(language==='zh-rCN'&&!proof.offers&&(isShopping(question.text)||!!scoped?.priorOffers)&&/(正在|已经|已|开始|刚刚).{0,10}(搜索|查询|查了|搜了).{0,12}(集市|市场|挂牌|项链|报价)|正在按.{0,40}搜索/.test(text)){
          text='本轮没有可核验的集市搜索记录，也没有后台搜索任务。请说明装备部位和预算，例如「500D 以内提升 DPS 的项链」。'
        }
        if(!text)return {status:'model-error',reason:'service-error',...proof}
        return {status:'answered',text:text.slice(0,2400),...proof}
}
