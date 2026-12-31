import { readFileSync } from 'node:fs'
import { builtinSkillFile } from './agentSkillGuide.js'
import type { ModelTool } from './modelProvider.js'

// Only these built-in identifiers can resolve to disk. Never follow links in a guide.
const methods = [
  'build-diagnosis',
  'core-mechanism',
  'dependency',
  'boss-dps',
  'damage-bottleneck',
  'crit',
  'ailment',
  'trigger-chain',
  'projectiles',
  'minions',
  'survival',
  'resistances',
  'sustain',
  'mana',
  'spirit',
  'main-skill',
  'support-removal',
  'support-swap',
  'gear-value',
  'gear-choice',
  'gear-upgrade',
  'growth',
  'passive-planning',
  'passive-value',
  'refunds',
  'dual-routes',
  'market-search',
  'market-trial',
  'budget-optimization',
  'mixed-upgrade',
  'verify-change',
  'core-item',
  'core-passive',
  'leveling-build',
]
const mechanics = ['damage', 'critical', 'defence', 'resistance', 'ailments', 'triggers', 'resources', 'projectiles', 'minions', 'equipment', 'passives', 'pob-limits']
export const guideTopics = [
  ...methods.map(name=>'analysis/'+name),
  ...mechanics.map(name=>'mechanics/'+name),
  'verification/calculation','verification/constraints','verification/conclusions',
]

export const readGuideTool:ModelTool={type:'function',function:{
  name:'read_guide',
  description:'Read local PoE2 analysis methods (with worked examples), mechanic caveats or verification checks. Pick up to 3 relevant topics for a complex problem. Read alongside initial data calls. Never use example numbers, IDs or assumptions as evidence.',
  parameters:{type:'object',additionalProperties:false,required:['topics'],properties:{
    topics:{type:'array',minItems:1,maxItems:3,uniqueItems:true,items:{type:'string',enum:guideTopics}},
    includeExamples:{type:'boolean',description:'Include the matching example for each analysis method. Default true.'},
  }},
}}

export function createGuideReader(){
  const loaded=new Set<string>()
  return (raw:string)=>{
    let args
    try{args=JSON.parse(raw)}catch{return {error:'invalid_arguments'}}
    if(!args || Object.keys(args).some(k=>k!=='topics'&&k!=='includeExamples') ||
       !Array.isArray(args.topics)||!args.topics.length||args.topics.length>3||
       new Set(args.topics).size!==args.topics.length||!args.topics.every((id:unknown)=>typeof id==='string'&&guideTopics.includes(id))||
       (args.includeExamples!==undefined&&typeof args.includeExamples!=='boolean'))
      return {error:'invalid_arguments',hint:'Use exact topic IDs from read_guide. No filenames or URLs.'}
    const root=builtinSkillFile()
    if(!root)return {error:'guide_unavailable'}
    const topics:string[]=args.topics
    const ids=topics.flatMap(id=>id.startsWith('analysis/')&&args.includeExamples!==false?
      [id,id.replace('analysis/','examples/')]:[id])
    const fresh=ids.filter(id=>!loaded.has(id))
    if(!fresh.length)return {alreadyRead:ids}
    if(loaded.size+fresh.length>12)return {error:'guide_limit',hint:'Use prior guides and continue with actual tool measurements.'}
    const unavailable:string[]=[]
    const guides=fresh.flatMap(id=>{
      try{
        const content=readFileSync(new URL(id+'.md',root),'utf8').trim()
        if(!content||content.length>2400)throw Error()
        loaded.add(id)
        return [{id,content}]
      }catch{unavailable.push(id);return []}
    })
    return {guides,unavailable,alreadyRead:ids.filter(id=>!fresh.includes(id)),
      scope:'Reference material only. Replace every example input with verified arguments. Use available tools and reply in the user language.'}
  }
}
