import {createContext,useCallback,useContext,useEffect,useMemo,useState,useSyncExternalStore,type ReactNode} from 'react'
import {LoaderCircle,Languages,RefreshCw} from 'lucide-react'
import type {Entity} from './catalog'
import type {KnowledgeInput,Reading,LocaleMode,LocaleReply} from '../types/knowledgeLocale'
import {normalizeDisplayTags,type Language} from '@/i18n/translationLoader'
import {useResultText} from '../agent/resultText'

export const AllowReading=createContext(false)
// The importer emits ordered parameter names separately from level values.
// Do not infer a unit, level scaling or a value from an identifier.
function usable(row:Entity){
  return row.stats.filter(s=>!s.startsWith('Metadata/')&&!s.includes(' · 参数顺序 · ')&&!s.startsWith('施放时间 · '))
}
export function readingInput(row:Entity,language:Language){
  const desc=(row.description||'').split(/\n+/).map(s=>s.trim()).filter(Boolean)
  const stats=row.skill?usable(row):row.stats
  const lines=[...desc,...stats.filter(s=>s.trim()&&!s.startsWith('Metadata/'))]
    .map(s=>s.replace(/<[^>]*>/g,'').trim()).filter(Boolean)
  const zh=language==='zh-rCN'
  const missing=(text:string)=>{
    const value=normalizeDisplayTags(text).replace(/\b[a-z][\w]*_[\w]+\b/gi,'')
    if(!/\p{L}/u.test(value))return false
    if(language==='en')return /\p{Script=Han}|[가-힣]/u.test(value)
    if(language==='ko-KR')return !/[가-힣]/.test(value)
    return !/\p{Script=Han}/u.test(value)
  }
  // A native description wins. Technical stat identifiers alone do not trigger a paid call.
  const nativeName=zh&&row.zhCN||row.name
  const nativeBody=zh&&row.descriptionZhCN||row.description
  const needed=missing(nativeName)||(nativeBody?.trim()?missing(nativeBody):
    stats.some(s=>missing(zh&&row.statsZhCN?.[row.stats.indexOf(s)]||s)))
  const input:KnowledgeInput={ref:row.ref,language,name:row.name,lines}
  return {input,needed}
}

type State={data?:Reading;busy?:boolean;error?:string;checked?:boolean}
const empty:State={}
const records=new Map<string,State>()
const listeners=new Set<()=>void>()
function subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}}
function update(key:string,state:State){
  records.set(key,state)
  listeners.forEach(fn=>fn())
}
export function useReading(row:Entity|undefined,lang:Language){
  const allowed=useContext(AllowReading)
  const request=useMemo(()=>row&&readingInput(row,lang),[row,lang])
  const key=useMemo(()=>request?.needed?JSON.stringify(request.input):'',[request])
  const get=()=>records.get(key)??empty
  const state=useSyncExternalStore(subscribe,get,()=>empty)
  const [node,setNode]=useState<HTMLElement|null>(null)
  const load=useCallback(async(mode:LocaleMode)=>{
    const call=window.pob2Agent?.localizeKnowledge
    const before=records.get(key)??empty
    if(!request?.needed||!call||before.busy||(!allowed&&mode!=='cache'))return
    if(mode!=='refresh'&&(before.data||before.error||mode==='cache'&&before.checked))return
    update(key,{...before,busy:true,error:undefined})
    let answer:LocaleReply
    try{answer=await call(request.input,mode)}catch{answer={error:'failed'}}
    update(key,'data' in answer?{data:answer.data,checked:true}:{data:before.data,checked:true,error:answer.error==='missing'?undefined:answer.error})
  },[request,key,allowed])
  useEffect(()=>{
    if(!node||!request?.needed||state.busy||state.data||state.error)return
    const mode=allowed?'generate':'cache'
    if(mode==='cache'&&state.checked)return
    let timer:ReturnType<typeof setTimeout>
    const observer=new IntersectionObserver(([entry])=>{
      clearTimeout(timer)
      if(entry.isIntersecting)timer=setTimeout(()=>void load(mode),mode==='cache'?0:650)
    })
    observer.observe(node)
    return ()=>{clearTimeout(timer);observer.disconnect()}
  },[node,load,allowed,request,state])
  return {...state,allowed:allowed&&!!request?.needed,setNode,refresh:()=>void load('refresh')}
}

export function ReadingPanel({view,raw,toggle,render}:{
  view:ReturnType<typeof useReading>;raw:boolean;toggle:()=>void;render:(value:string)=>ReactNode
}){
  const {l}=useResultText()
  const {busy,data,error,allowed}=view
  const text=busy?l('Translating…','正在整理…','正在整理…','번역 중…'):error?
    error==='unavailable'?l('Model unavailable','模型暂不可用','模型暫不可用','모델 사용 불가'):
    error==='invalid'?l('Validation failed','内容未通过校验','內容未通過驗證','검증 실패'):
    l('Translation failed','整理失败','整理失敗','번역 실패'):
    data?l('AI translation','AI 翻译与整理','AI 翻譯與整理','AI 번역'):l('Organize with AI','AI 整理','AI 整理','AI 정리')
  if(!view.allowed&&!data)return null
  return <div className="kr-panel">
    <div className="kr-actions">
      {busy?<LoaderCircle className="kw-spin"/>:<Languages/>}
      {data||error||busy?<span role="status">{text}</span>:null}
      {data&&<button onClick={toggle}>{raw?l('Translation','查看译文','查看譯文','번역 보기'):l('Original','查看原文','查看原文','원문 보기')}</button>}
      {allowed&&!busy&&<button onClick={view.refresh}>{(error||data)&&<RefreshCw/>}{error?l('Retry','重试','重試','다시 시도'):data?l('Regenerate','重新生成','重新產生','다시 생성'):text}</button>}
    </div>
    {data&&!raw&&data.sections.map((s,i)=><section key={i} className="kr-section">
      {s.heading&&<h3>{s.heading}</h3>}
      {s.format==='table'?<dl>{s.rows.map(r=><div key={r.index}><dt>{r.label}</dt><dd>{render(r.text)}</dd></div>)}</dl>:
       s.format==='list'?<ul>{s.rows.map(r=><li key={r.index}>{r.label&&<b>{r.label} </b>}{render(r.text)}</li>)}</ul>:
       s.rows.map(r=><p key={r.index}>{r.label&&<b>{r.label} </b>}{render(r.text)}</p>)}
    </section>)}
  </div>
}

export function GemFacts({row,level,organized}:{row:Entity;level:number;organized:boolean}){
  const {l}=useResultText()
  const cast=row.stats.find(s=>s.startsWith('施放时间 · '))?.split(' · ')[1]
  const req=row.skill?.requirements
  const values=row.levels?.[level]?.values??[]
  const parameters=values.filter(s=>!row.stats.some(t=>t.startsWith(s.split(' · ')[0]+' · 参数顺序 · ')))
  return <div className="kr-gem">
    <dl>
      {cast&&<div><dt>{l('Cast time','施放时间','施放時間','시전 시간')}</dt><dd>{cast} {l('s','秒','秒','초')}</dd></div>}
      {req&&<div><dt>{l('Attribute weights','属性权重','屬性權重','능력치 가중치')}</dt><dd>
        {[[l('Str','力量','力量','힘'),req.str],[l('Dex','敏捷','敏捷','민첩'),req.dex],[l('Int','智慧','智慧','지능'),req.int]].map(([name,n])=>n!=null&&<span key={name}>{name} <b>{n}</b></span>)}
      </dd></div>}
      {parameters.map((v,i)=>{
        const [name,...rest]=v.split(' · ')
        return <div key={i}><dt>{name}</dt><dd>{rest.join(' · ')}</dd></div>
      })}
    </dl>
    {!organized&&usable(row).filter(s=>!s.includes('_')).map((s,i)=><p key={i}>{normalizeDisplayTags(s)}</p>)}
    <details className="rp-fold"><summary>{l('Raw parameters','原始参数','原始參數','원시 매개변수')}</summary>
      {[...row.stats,...values].map((s,i)=><p key={i} className="kw-code">{s}</p>)}
    </details>
  </div>
}
