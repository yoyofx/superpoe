import { parseSkillsXml } from '../../engine/skills.js'
import { violations, type Values } from '../../engine/buildOptimization.js'
import type { AgentBuildSnapshot } from '../../types/agent.js'
import type { TrialStep } from '../../types/agentProject.js'
import type { TreeData } from '../../types/tree.js'
import { compareMetrics,damageEvidence,readTree, suggestPaths, type PlanMetrics } from './lab.js'
import { planRefunds } from './refundPlanner.js'
import { applyTrialSteps, gemIdentity } from './trialSteps.js'

export interface RevisionGoal {
  alternatives?:TrialStep[][]
  objective:string;group:string;budget:number;refundCount:number;locked:string[];targets:string[]
  minimum:Values;supports:boolean
}
export function linkedVariants(xml:string,groupId:string) {
  const group=parseSkillsXml(xml).groups.find(g=>g.enabled&&g.id===groupId)
  if(!group)return []
  const links=group.gems.flatMap((gem,i)=>/support/i.test(gem.skillId+gem.gemId)?[{...gem,index:i+1}]:[])
  const active=links.filter(g=>g.enabled)
  const inactive=links.filter(g=>!g.enabled)
  const change=(index:number,enabled:boolean):TrialStep=>({kind:'gem',groupId,index,enabled,skill:gemIdentity(xml,groupId,index)})
  const alternatives:TrialStep[][]=[]
  for(const next of inactive){
    for(const prev of active){
      if(active.some(other=>other!==prev&&other.skillId&&other.skillId===next.skillId))continue
      alternatives.push([change(prev.index,false),change(next.index,true)])
    }
  }
  // Include omissions for mana-constrained setups without inventing new links.
  for(const prev of active)alternatives.push([change(prev.index,false)])
  for(const a of active)for(const b of active)if(a.index<b.index)alternatives.push([change(a.index,false),change(b.index,false)])
  return alternatives.slice(0,10)
}

export async function optimizeBuild(
  build: AgentBuildSnapshot, goal:RevisionGoal, tree:TreeData|undefined,
  evaluate:(xml:string)=>Promise<PlanMetrics>,signal:AbortSignal,
){
  const {objective,group,minimum,budget,locked,targets}=goal
  const before=await evaluate(build.xml)
  if(!Number.isFinite(before[objective]))throw Error('missing_objective')
  const limits={objective,budget:0,maxTrials:10,minimum,preserve:[]}
  const variants=[[] as TrialStep[],...(goal.alternatives??(goal.supports?linkedVariants(build.xml,group):[]))]
  type Branch={steps:TrialStep[];xml:string;path:string[];after:Values;failed:string[]}
  const branches:Branch[]=[]
  let tested=0
  async function trial(steps:TrialStep[]){
    signal.throwIfAborted()
    try{
      const copy=steps.length?applyTrialSteps(build,steps,tree,new Map()):{xml:build.xml,path:[]}
      const after=await evaluate(copy.xml)
      signal.throwIfAborted()
      if(steps.length)tested++
      const failed=violations(before,after,limits)
      for(const step of steps)if(step.kind==='gem'&&step.replacement&&!damageEvidence(after)?.appliedSupports?.includes(step.replacement.skillId))
        failed.push('inactive_support')
      branches.push({steps,...copy,after,failed})
    }catch{signal.throwIfAborted()}
  }
  for(const changes of variants)await trial(changes)
  const rank=(a:Branch,b:Branch)=>a.failed.length-b.failed.length||(b.after[objective]??-Infinity)-(a.after[objective]??-Infinity)
  const treeNeeded=budget>0||goal.refundCount>0||targets.length>0
  if(tree&&treeNeeded){
    for(const b of branches.filter(b=>!goal.alternatives||b.steps.length).sort(rank).slice(0,2)){
      signal.throwIfAborted()
      const state=readTree(b.xml)
      const refunds=goal.refundCount?(await planRefunds(b.xml,tree,state.nodes,[...locked,...targets],goal.refundCount,objective,evaluate,signal)).plans[0].refunds:[]
      const change={targets,budget,refunds,locked,exclude:refunds}
      const paths=await suggestPaths(b.xml,tree,change,objective,evaluate,signal,minimum)
      tested+=paths.tested
      for(const p of paths.plans){
        await trial([...b.steps,{kind:'tree',...change,version:state.treeVersion,targets:p.path}])
      }
    }
  }
  const plans=branches.filter(b=>b.steps.length&&!b.failed.length&&(!treeNeeded||b.steps.some(s=>s.kind==='tree'))&&
    (!targets.length||targets.every(t=>readTree(b.xml).nodes.includes(t)))).sort(rank)
  const rejected=branches.filter(b=>b.steps.length&&b.failed.length).slice(0,4).map(b=>({
    reasons:b.failed,changes:compareMetrics(before,b.after).filter(d=>[objective,'ManaBalance','SpiritUnreserved'].includes(d.key)),
    gems:b.steps.filter(s=>s.kind==='gem')
  }))
  return {before,tested,plans:plans.slice(0,3),rejected,invalid:[...new Set(branches.flatMap(b=>b.failed))],supportTrials:variants.length-1}
}
