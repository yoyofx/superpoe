import { blockTypes,uiCatalog,validateBlocks,type EvidenceView } from '../../src/agent/core/uiBlocks.js'
import type { ModelTool } from './modelProvider.js'

const ids={type:'array',items:{type:'string',minLength:1,maxLength:96},minItems:1,maxItems:6,uniqueItems:true}
export const renderUiTool:ModelTool={type:'function',function:{
  name:'render_ui',
  description:'Optional early preview only. Prefer layout in final answer. Arrange interactive cards using _ui from earlier tool results. Choose only available types and evidence IDs. Example: {"blocks":[{"type":"MetricComparison","evidence":["revision-1","revision-2"],"metrics":["SkillDPS","TotalEHP"]},{"type":"PassiveTree","evidence":["revision-1"]}]}. Use metrics only for MetricComparison or RadarChart (3+ positive reference axes). ActionGroup only displays existing controls. Never supply values or links. Default cards are automatic. Finish with your written answer.',
  parameters:{type:'object',additionalProperties:false,required:['blocks'],properties:{
    blocks:{type:'array',minItems:1,maxItems:8,items:{type:'object',additionalProperties:false,
      properties:{type:{type:'string',enum:[...blockTypes]},evidence:ids,metrics:ids},required:['type','evidence']}}
  }}
}}

export function renderUi(raw:string,data:EvidenceView){
  let input
  try{input=JSON.parse(raw)}catch{return {error:'invalid_arguments'} as const}
  const blocks=input&&Object.keys(input).length===1?validateBlocks(input.blocks,data):undefined
  if(!blocks)return {error:'invalid_ui_reference',available:uiCatalog(data),hint:'Use current evidence only. Do not repeat a card type or combine incompatible baselines. Default cards remain available.'} as const
  return {blocks} as const
}

// Streaming only needs display data. Keep export payloads and local item text out of updates.
export function displayPreview(data:EvidenceView):EvidenceView {
  const {metrics,sources,trace,ui,gear,analysis,project,offers}=data
  return structuredClone({
    metrics,sources,trace,ui,gear,analysis,
    project:project&&{assets:[],slides:[],charts:project.charts,plans:project.plans.map(plan=>({
      ...plan,steps:plan.steps?.filter(step=>step.kind==='tree')
    }))},
    offers:offers&&{...offers,candidates:offers.candidates.map(({localRaw,searchUrl,...item})=>({...item,mods:[],metrics:[]}))}
  })
}

export const deliveryGuide = [
  'Final delivery after using tools: return a JSON object with answer (short localized Markdown), layout (ordered array of component names or render_ui blocks), suggestions (0-3 brief follow-up questions in the player’s language). No code fence. No extra tool call for layout.',
  'Lead with the decision and caveats. Choose useful interactive evidence from _ui in reading order. If tool evidence can be visualized, include the most helpful component. Empty layout only for simple prose. Never invent IDs, numbers, links or controls. Do not repeat a data table already shown by a card.',
  'When _ui lists exactly one reference for a component, just give its name. Examples of layout arrays: ["DefenceCard"], ["SkillCard"], ["EquipmentComparison"], ["KnowledgeCard"]. For multiple references specify type and evidence explicitly. Use ONLY names from the latest _ui. Do not copy example references.',
  'For example, when comparing measured routes: {"answer":"…","layout":[{"type":"PassiveTree","evidence":["revision-1","revision-2"]},{"type":"MetricComparison","evidence":["revision-1","revision-2"],"metrics":["SkillDPS","TotalEHP"]}],"suggestions":[]}. Substitute actual handles. PassiveTree includes the route. RadarChart includes its numeric comparison. DefenceCard, SkillCard, EquipmentComparison or MarketListing can present corresponding tool evidence.',
  'For knowledge lookup use KnowledgeCard with ["sources"]. Cite retrieved entries inline like [Spark](entity:entity-1) using returned refs. Fetch details of relevant entries. External links must match cited URLs exactly. Ordinary answers without tools may be plain Markdown.'
].join(' ')

export function readDelivery(text:string,data:EvidenceView){
  const raw=text.trim().replace(/^`{3}(?:json)?\s*/i,'').replace(/\s*`{3}$/,'')
  if(!raw.startsWith('{'))return {text}
  try{
    const obj=JSON.parse(raw)
    if(typeof obj.answer!=='string'||!obj.answer.trim())return 'layout' in obj?{text:''}:{text}
    const ui=resolveLayout(obj.layout,data)
    const suggestions=Array.isArray(obj.suggestions)?[...new Set<string>(obj.suggestions
      .filter((s:unknown):s is string=>typeof s==='string'&&!!s.trim()&&s.length<=120)
      .map((s:string)=>s.trim()))].slice(0,3):[]
    return {text:obj.answer.trim(),...(ui?{ui}:{}),...(suggestions.length?{suggestions}:{})}
  }catch{
    // A truncated layout should not hide a complete answer or expose protocol syntax.
    const answer=raw.match(/^\{\s*"answer"\s*:\s*("(?:[^"\\]|\\.)*")/)
    if(answer)try{return {text:JSON.parse(answer[1]) as string}}catch{}
    return {text:/^\{\s*"(answer|layout|suggestions)"/.test(raw)?'':text}
  }
}

// A malformed sibling must not erase valid cards. Never infer a choice among multiple references.
function resolveLayout(layout:unknown,data:EvidenceView){
  if(!Array.isArray(layout)||layout.length>8)return
  const catalog=uiCatalog(data)
  const valid:import('../../src/agent/core/uiBlocks.js').UiBlock[]=[]
  for(const entry of layout){
    let block=entry
    if(typeof entry==='string'){
      const type=blockTypes.find(name=>name===entry)
      if(!type||catalog[type]?.length!==1)continue
      block={type,evidence:catalog[type]}
    }
    const checked=validateBlocks([block],data)?.[0]
    if(checked&&!valid.some(b=>b.type===checked.type))valid.push(checked)
  }
  return validateBlocks(valid,data)
}
