import { skillChoices, type createLab, type Mode } from '../../src/agent/core/lab.js'
import { parseSkillsXml } from '../../src/engine/skills.js'
import type { AgentBuildSnapshot } from '../../src/types/agent.js'
import type { AgentWorkflowDependencies } from './agentWorkflowTools.js'

// The ranker orders candidates. Only a calculation in the requested mode can establish a baseline.
export function damageScope(build:AgentBuildSnapshot, read:ReturnType<typeof createLab>, signal:AbortSignal,
  rank?:AgentWorkflowDependencies['rankSkills']) {
  const cache = new Map<string, ReturnType<typeof select>>()
  async function select(xml:string,mode:Mode,requested:string,highest:boolean) {
    const choices=skillChoices(xml,build.weaponSet)
    const active=/<Build\b[^>]*\bmainSocketGroup=["'][1-9]/.test(xml)?parseSkillsXml(xml).activeGroupId:undefined
    const zero:string[]=[],unavailable:string[]=[]
    async function measure(id:string,source:string){
      const g=choices.find(c=>c.id===id)
      if(!g)return
      try {
        const dps=(await read(xml,id,mode)).SkillDPS
        if(dps===0)zero.push(id)
        if(dps!=null&&Number.isFinite(dps)&&dps>0)return {groupId:id,name:g.label,source,dps,mode}
      }catch{signal.throwIfAborted()}
    }
    if(requested)return measure(requested,'selected')
    if(!highest&&active){
      const primary=await measure(active,'pob_main')
      if(primary)return primary
    }
    const pool=choices.filter(g=>highest||g.id!==active).slice(0,24)
    const ranked=rank&&pool.length&&mode==='COMBAT'?await rank(xml,pool.map(g=>g.id),build.configOverrides,highest?'COMBAT':undefined).catch(()=>[]):[]
    signal.throwIfAborted()
    const score=(id:string)=>ranked.find(r=>r.valid&&r.groupId===id)?.dps??0
    const ranking=[]
    let best
    for(const g of pool.sort((a,b)=>score(b.id)-score(a.id))){
      const row=ranked.find(r=>r.valid&&r.groupId===g.id&&r.mode===mode&&Number.isFinite(r.dps)&&r.dps>=0)
      const batch=highest&&mode==='COMBAT'&&row
      if(batch&&batch.dps===0)zero.push(g.id)
      const trial=batch?(batch.dps>0?{groupId:g.id,name:g.label,source:'trial',dps:batch.dps,mode}:undefined):await measure(g.id,'trial')
      if(!trial&&!zero.includes(g.id))unavailable.push(g.id)
      if(trial)ranking.push(trial)
      if(trial&&(!best||trial.dps>best.dps))best=trial
      if(best&&!highest&&score(g.id)>0)break
    }
    return highest&&best?{...best,ranking:ranking.sort((a,b)=>b.dps-a.dps),attempted:pool.length,total:choices.length,positive:ranking.length,zero,unavailable,notTested:choices.length-pool.length}:best
  }
  return (xml:string,mode:Mode='COMBAT',requested='',highest=false)=>{
    signal.throwIfAborted()
    const key=JSON.stringify([xml,mode,requested,highest])
    if(!cache.has(key))cache.set(key,select(xml,mode,requested,highest))
    return cache.get(key)!
  }
}
