import {parseEquipmentItemRaw} from '../../engine/equipment'
import type {createCatalog} from '../../knowledge/catalog'
import type {AgentBuildSnapshot} from '../../types/agent'
import type {CharacterCalculation} from './tools/buildSummary'
import {revise} from './lab'
import {getPowerStatValue} from '../../engine/calculationMetrics'

export async function bootKnowledge(catalog:ReturnType<typeof createCatalog>,build:AgentBuildSnapshot, rune:boolean,calc?:CharacterCalculation){
 const slot=build.slots?.find(s=>s.name==='Boots')
 if(!slot?.raw)return
 const item=parseEquipmentItemRaw(slot.raw)
 const base=catalog.search(item.baseType,{kind:'base',exact:true}).find(e=>e.name===item.baseType)
 if(!base)return
 const level=Number(item.itemLevel)
 const rows=catalog.search('FireResistance',{kind:'modifier'}).concat(catalog.search('MovementVelocity',{kind:'modifier'}))
 const matches=['FireResistance','MovementVelocity'].flatMap(group=>{
   const valid=rows.filter(e=>e.modifier?.table==='ModItem'&&e.modifier.group===group&&e.modifier.level<=level&&
    (e.modifier.weights.find(([tag])=>tag==='default'||base.tags.includes(tag))?.[1]??0)>0)
   return valid.sort((a,b)=>b.modifier!.level-a.modifier!.level).slice(0,1)
 })
 const locked=/^Corrupted\s*$/im.test(slot.raw)
 const info=[item.baseType+' · 物品等级 '+(level||'未知')+' · '+item.socketCount+' 孔 · '+(item.runes.join('、')||'未镶嵌')]
 if(locked)info.push('已腐化，不建议继续常规洗词缀。')
 if(!rune){
   info.push('按底材标签和物品等级筛出的最高可用普通词缀，仅表示可能出现。实际空余前后缀未确认，不能保证制作成功。')
   if(matches.length<2)info.push('部分词缀缺乏等级或权重证据。')
   return {hits:[base.ref,...matches.map(e=>e.ref)],note:info.join(' ')}
 }
 const choices=catalog.search('Desert Rune',{kind:'augment'}).filter(e=>e.stats.some(s=>/^armour · \+\d+% to Fire Resistance/.test(s)))
 const hits=[base.ref,...choices.map(e=>e.ref)]
 const gem=choices.find(e=>e.name==='Greater Desert Rune')
 const stat=gem?.stats.find(s=>s.startsWith('armour · '))?.split(' · ')[1]
 if(!stat||!gem||!calc)return {hits,note:info.join(' ')+'。缺少对应符文资料或本机计算。'}
 if(!item.socketCount)return {hits,note:info.join(' ')+'。没有可用插槽。'}
 const effect=Number(slot.raw.match(/^(\d+)% increased effect of Socketed Items/im)?.[1]||0)
 const scale=(line:string)=>line.replace(/\d+(?=%)/,n=>String(Math.floor(Number(n)*(100+effect)/100)))
 const full=item.runes.length>=item.socketCount
 const old=item.runes[item.runes.length-1]
 const oldStats=full?catalog.search(old,{kind:'augment',exact:true}).find(e=>e.name===old)?.stats.filter(s=>s.startsWith('armour · ')).map(s=>s.split(' · ')[1]):[]
 let raw=slot.raw
 if(full){
   if(!oldStats?.length||old===gem.name)return {hits,note:info.join(' ')+'。现有增幅物无法可靠拆分，未计算替换收益。'}
   for(const text of oldStats){
     const line=raw.split(/\r?\n/).find(s=>s.includes('{rune}')&&s.replace(/\{[^}]*\}/g,'').trim()===scale(text))
     if(!line)return {hits,note:info.join(' ')+'。现有增幅物效果与模板不符，未计算替换收益。'}
     raw=raw.replace(line,'').replace(/\r?\n\r?\n/g,'\n')
   }
   raw=raw.replace('Rune: '+old,'Rune: '+gem.name)
 }else raw=raw.replace(/^Sockets: .+$/m,s=>s+'\nRune: '+gem.name)
 if(!/^Implicits: \d+/m.test(raw)||!raw.includes('Rune: '+gem.name))return {hits,note:info.join(' ')+'。无法核实原装备隐式词缀。'}
 raw=raw.replace(/^Implicits: (\d+)/m,(_,n)=>'Implicits: '+(Number(n)+1-(oldStats?.length||0))+'\n{enchant}{rune}'+scale(stat))
 const xml=revise(build.xml,{item:{slot:'Boots',set:slot.itemSetId,raw}}).xml
 async function read(xml:string){
   const r=await calc!({xml,characterOnly:false,calcMode:'COMBAT',configOverrides:build.configOverrides,skillGroupId:build.damageBasis?.startsWith('group:')?build.damageBasis.slice(6):undefined})
   if(!r.success||!r.data)throw Error('无法验证符文效果')
   return r.data
 }
 const a=await read(build.xml),b=await read(xml)
 const ehp=(r:typeof a)=>getPowerStatValue(r,'TotalEHP')?.toFixed(1)??'未知'
 info.push('仅模拟'+(full?'替换 '+old:'填入空孔')+' → '+gem.name+'（基础词条 '+stat+'），不保证游戏内可操作。'+(effect?'装备标有 '+effect+'% 镶嵌效果加成，实际收益以 PoB 两次面板的差值为准。':'')+'火抗总值 '+a.FireResistTotal+' → '+b.FireResistTotal+'%（净变化 '+(a.FireResistTotal!=null&&b.FireResistTotal!=null?(b.FireResistTotal-a.FireResistTotal)+' 个百分点':'未知')+'），实际火抗 '+a.FireResist+' → '+b.FireResist+'%，有效生命 '+ehp(a)+' → '+ehp(b)+'。')
 return {hits,note:info.join(' ')}
}
