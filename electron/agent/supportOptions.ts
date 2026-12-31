import { readFile } from 'node:fs/promises'
import { parseSkillsXml } from '../../src/engine/skills.js'
import type { TrialStep } from '../../src/types/agentProject.js'
import { gemIdentity } from '../../src/agent/core/trialSteps.js'

type Entry={id:string;name:string;gemIds:string[];variantIds:string[];gemFamily?:string;localizedNames?:Record<string,string>;type:string;userVisible:boolean}
export function supportCatalog(file:string){
  let cached:Promise<Entry[]>|undefined
  return ()=>cached??=readFile(file,'utf8').then(s=>Object.values(JSON.parse(s).entries as Record<string,Entry>)
    .filter(e=>e.type==='support'&&e.userVisible&&e.gemIds.length&&e.variantIds.length))
    .catch(error=>{cached=undefined;throw error})
}
export function supportTrials(xml:string,group:string,options:unknown,catalog:Entry[]){
  const groups=parseSkillsXml(xml).groups
  const active=groups.find(g=>g.id===group&&g.enabled)
  if(!active||!Array.isArray(options)||!options.length||options.length>4)return
  const variants:TrialStep[][]=[]
  for(const row of options){
    if(!Array.isArray(row)||!row.length||row.length>2)return
    const indexes=new Set<number>()
    const changes:TrialStep[]=[]
    const replacements:Entry[]=[]
    for(const input of row){
      const {index,skill}=input??{}
      if(!Number.isSafeInteger(index)||indexes.has(index)||typeof skill!=='string'||!skill.trim()||skill.length>140)return
      const match=catalog.filter(e=>e.id===skill||e.name===skill||Object.values(e.localizedNames??{}).includes(skill))
      const old=active.gems[index-1]
      if(match.length!==1||!old||!catalog.some(e=>e.id===old.skillId)||old.skillId===match[0].id)return
      const next=match[0]
      indexes.add(index)
      replacements.push(next)
      changes.push({kind:'gem',index,groupId:group,enabled:true,skill:gemIdentity(xml,group,index),
        replacement:{skillId:next.id,gemId:next.gemIds[0],variantId:next.variantIds[0],nameSpec:next.name}})
    }
    const retained=active.gems.filter((g,i)=>g.enabled&&!indexes.has(i+1))
    const names=(e:Entry)=> (e.gemFamily||e.id).split(',').map(s=>s.trim())
    const families=new Set(retained.flatMap(g=>{
      const entry=catalog.find(e=>e.id===g.skillId)
      return entry?names(entry):[]
    }))
    for(const next of replacements){
      for(const family of names(next)){
        if(families.has(family))return
        families.add(family)
      }
    }
    variants.push(changes)
  }
  return variants
}
