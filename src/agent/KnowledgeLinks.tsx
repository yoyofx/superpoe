import {useReading} from '../knowledge/reading'
import {createContext,useContext,type ReactNode} from 'react'
import {BookOpen,ChevronRight,ExternalLink} from 'lucide-react'
import type {Entity,EntityRef,createCatalog} from '@/knowledge/catalog'
import type {AgentKnowledgeEvidence} from '@/types/agent'
import {visible} from '@/knowledge/browse'
import {normalizeDisplayTags,translateSearchText,type Language} from '@/i18n/translationLoader'
import {useResultText} from './resultText'

export const SearchKnowledge=createContext<((name:string)=>void)|undefined>(undefined)
export const KnowledgeLinks=createContext<{
  catalog?:ReturnType<typeof createCatalog>
  icon:(row:Entity)=>ReactNode
  open:(ref:EntityRef)=>void
}|null>(null)

// Names must not pass through free-form stat templates such as "{0}s".
export function entryTitle(row:Entity,lang:Language){
  return lang==='zh-rCN' && row.zhCN || translateSearchText(row.name,lang)
}

export function EntryName({row,lang}:{row:Entity;lang:Language}){
  const {data}=useReading(row,lang)
  return <>{lang==='zh-rCN'&&row.zhCN||data?.title||entryTitle(row,lang)}</>
}

export function EntityIcon({entity}:{entity?:EntityRef}){
  const ctx=useContext(KnowledgeLinks)
  const row=entity&&ctx?.catalog?.get(entity)
  return row&&ctx?ctx.icon(row):entity?<BookOpen size={16}/>:<ExternalLink size={16}/>
}

export function ReferenceCard({source,open}:{source:AgentKnowledgeEvidence;open:()=>void}){
  const {lang,l,label}=useResultText()
  const ctx=useContext(KnowledgeLinks)
  const row=source.entity&&ctx?.catalog?.get(source.entity)
  const view=useReading(row,lang)
  const title=row?(lang==='zh-rCN'&&row.zhCN||view.data?.title||entryTitle(row,lang)):source.title
  const summary=row&&(lang==='zh-rCN'&&(row.descriptionZhCN||row.statsZhCN?.[0])||view.data?.sections[0]?.rows[0]?.text||row.description||row.stats[0])
  let host=''
  if(!source.entity)try{host=new URL(source.url).hostname}catch{}
  const kinds={
    skill:l('Skill','技能','技能','스킬'),passive:l('Passive','天赋','天賦','패시브'),
    base:l('Base','装备底材','裝備基底','기본 아이템'),unique:l('Unique','暗金装备','傳奇裝備','고유'),
    currency:l('Currency','通货','通貨','화폐'),modifier:l('Modifier','词缀','詞綴','속성'),
    keyword:l('Mechanic','游戏机制','遊戲機制','게임 메커니즘')
  }
  const origin=source.entity?(kinds[source.entity.kind as keyof typeof kinds]||l('Knowledge','知识库','知識庫','지식'))+
    ' · '+(source.entity.source==='pob'?'PoB2':source.entity.source==='poe2db'?'PoE2DB':l('Supplement','扩展资料','擴充資料','확장 자료')):host
  return <button type="button" onClick={open} className="ab-source" title={title+' · '+origin}>
    <EntityIcon entity={source.entity}/>
    <span><strong>{title}</strong><small>{origin}{view.data?' · '+l('AI translation','AI 翻译','AI 翻譯','AI 번역'):view.busy?' · '+l('Translating…','整理中…','整理中…','번역 중…'):''}</small>{summary&&<span>{normalizeDisplayTags(row?.ref.kind==='keyword'?summary:label(summary))}</span>}</span>
    <ChevronRight size={14}/>
  </button>
}

export function SkillLink({name,children}:{name:string;children:ReactNode}){
  const ctx=useContext(KnowledgeLinks)
  const search=useContext(SearchKnowledge)
  const rows=ctx?.catalog?.search(name,{kind:'skill',exact:true}).filter(visible)
  if(!ctx||(!search&&rows?.length!==1))return <>{children}</>
  return <button type="button" className="ab-skill-link" onClick={()=>rows?.length===1?ctx.open(rows[0].ref):search?.(name)}>{children}<ChevronRight size={13}/></button>
}
