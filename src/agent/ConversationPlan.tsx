import {useResultText} from './resultText'
import {useEffect,useRef,useState} from 'react'
import {createLab} from './core/lab'
import {applyTrialSteps} from './core/trialSteps'
import {trialClient} from './trialClient'
import {saveLabCopy,temporaryBuild,treeFor,validateCopyName,readSlots} from './labSnapshot'
import {encodeXmlToCode} from '../engine/buildCode'
import type {AgentBuildSnapshot} from '../types/agent'
import type {AgentProject} from '../types/agentProject'

type Plan=AgentProject['plans'][number]
export function ConversationPlan({build,plan,branch,latest,busy,confirmInitially=false}:{
  confirmInitially?:boolean;build:AgentBuildSnapshot;plan:Plan;branch:(b:AgentBuildSnapshot)=>void;latest:()=>AgentBuildSnapshot|undefined;busy:boolean
}){
  const {l}=useResultText()
  const [name,rename]=useState(build.name+' · '+(plan.steps?.some(s=>s.kind==='offer')?'换装方案':'天赋方案'))
  const [confirm,setConfirm]=useState(confirmInitially)
  const [pending,setPending]=useState(false)
  const [done,finish]=useState(false)
  const [message,report]=useState('')
  const job=useRef<AbortController>()
  const id=useRef(crypto.randomUUID())
  const current=useRef(latest)
  current.current=latest
  useEffect(()=>()=>job.current?.abort(),[])
  async function run(save:boolean){
    if(!plan.steps?.length||busy||job.current||!window.pob2Desktop)return
    const controller=new AbortController()
    job.current=controller
    const signal=controller.signal
    const check=()=>{
      signal.throwIfAborted()
      const live=current.current()
      if(!live||build.contextId!==live.contextId||build.xml!==live.xml||build.revision!==live.revision||build.weaponSet!==live.weaponSet)
        throw Error('构筑已变化，请基于当前快照重新规划。')
    }
    setPending(true)
    report(l('Recalculating…','正在复算方案…','重新計算中…','다시 계산 중…'))
    try{
      check()
      if(save)validateCopyName(name)
      const tree=plan.steps.some(s=>s.kind==='tree')?await treeFor(build.xml):undefined
      const entries=plan.steps.some(s=>s.kind==='item')?await window.pob2Market?.listLibrary({}):[]
      const trial=applyTrialSteps(build,plan.steps,tree,new Map(entries?.map(e=>[e.id,e])))
      const evaluate=createLab(build,trialClient(window.pob2Desktop,signal),signal)
      const after=await evaluate(trial.xml,plan.groupId,trial.mode)
      const value=after[plan.objective]
      const expected=plan.after?.[plan.objective]
      if(value==null||!Number.isFinite(value)||expected==null||Math.abs(value-expected)>Math.max(.01,Math.abs(expected)*1e-6))
        throw Error('复算与原建议不一致，未写入。请重新规划。')
      check()
      if(save){
        await saveLabCopy(trial.xml,name.trim(),id.current,build,check)
        finish(true);setConfirm(false);report(l('Saved copy · '+name.trim(),'已另存为「'+name.trim()+'」，原构筑未修改。','已另存副本 · '+name.trim(),'사본 저장됨 · '+name.trim()))
      }else{
        const snapshot=await temporaryBuild(encodeXmlToCode(trial.xml),name)
        check()
        branch({...snapshot,damageBasis:plan.groupId?`group:${plan.groupId}`:plan.objective==='FullDPS'?'full':build.damageBasis,slots:readSlots(trial.xml,build.weaponSet),configOverrides:build.configOverrides,weaponSet:build.weaponSet,profileName:build.profileName,buildId:build.buildId,canUpdate:false})
        report('')
      }
    }catch(e){if(!signal.aborted)report(e instanceof DOMException&&e.name==='QuotaExceededError'?'本地空间不足，未保存副本。请释放空间后重试。':e instanceof Error?e.message:'操作失败，方案仍在，请重试。')}
    finally{job.current=undefined;setPending(false)}
  }
  return <div className="conversation-plan">
    {confirm?<><label>{l('Copy name','副本名称','副本名稱','사본 이름')}<input aria-label={l('Copy name','副本名称','副本名稱','사본 이름')} value={name} maxLength={100} disabled={pending} onChange={e=>rename(e.target.value)}/></label>
      <small>{l('Recheck changes and save a separate copy. No purchases or overwrites.','将复算 '+plan.steps?.length+' 项改动并保存独立副本。不会购买商品或覆盖原构筑。','重新計算改動並另存副本，不會購買或覆蓋原流派。','변경 사항을 다시 계산하고 사본으로 저장합니다. 구매하거나 원본을 덮어쓰지 않습니다.')}</small>
      <footer><button disabled={pending||busy} onClick={()=>void run(true)}>{l('Save copy','确认保存副本','確認儲存副本','사본 저장 확인')}</button><button disabled={pending} onClick={()=>setConfirm(false)}>{l('Cancel','取消','取消','취소')}</button></footer></>:
      <footer><button disabled={pending||busy} onClick={()=>void run(false)}>{l('Continue from here','基于此方案继续','依此方案繼續','이 계획으로 계속')}</button>
      <button disabled={pending||busy||done} onClick={()=>setConfirm(true)}>{l('Save as copy','另存为副本','另存副本','사본으로 저장')}</button></footer>}
    {message&&<small role="status">{message}</small>}
  </div>
}
