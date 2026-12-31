import {createElement} from 'react'
import {readFileSync} from 'node:fs'
import {renderToStaticMarkup} from 'react-dom/server'
import {expect,it,vi} from 'vitest'
import {keywords,preservesParameters} from '../knowledge/extract'
import {createCatalog,type Entity} from '../knowledge/catalog'
import {localizeKeyword} from '../knowledge/keywordTranslations'
import {KnowledgeLinks,ReferenceCard,entryTitle} from './KnowledgeLinks'
import {readingInput} from '../knowledge/reading'
import {AnswerMarkdown} from './AnswerMarkdown'

vi.mock('./resultText',()=>({useResultText:()=>({lang:'zh-rCN',l:(_:string,cn:string)=>cn})}))

const terms=[...keywords(readFileSync('public/pob-lua/Data/KeywordPopups.lua','utf8'))]
function rowFor(id:string):Entity{
  const term=terms.find(t=>t.id===id)!
  const ref={kind:'keyword',source:'pob',version:'test',id} as const
  return {ref,name:term.name,description:term.description,aliases:[],tags:[],stats:[],
    evidence:{source:'catalog',subject:ref,path:'KeywordPopups.lua',digest:'test',warnings:['missing-zhCN']}}
}
it('localizes existing English citations and summaries using the current PoB keyword table',()=>{
  const row=localizeKeyword(rowFor('ElementalInfusion'))
  const remnant=localizeKeyword(rowFor('Remnant'))
  for(const entry of [row,remnant]){
    expect(entry.descriptionZhCN).toBeTruthy()
    expect(preservesParameters(entry.description!,entry.descriptionZhCN!)).toBe(true)
  }
  const catalog=createCatalog([row,remnant],[])
  expect(catalog.search('元素灌注')[0].name).toBe('Elemental Infusions')
  expect(entryTitle(row,'zh-rCN')).toBe('元素灌注')
  expect(entryTitle(row,'en')).toBe('Elemental Infusions')
  const source={title:row.name,entity:row.ref,url:'entity:test',handle:'entity-3'}
  const html=renderToStaticMarkup(createElement(KnowledgeLinks.Provider,{value:{catalog,icon:()=>null,open:()=>{}}},
    createElement(AnswerMarkdown,{text:'[Elemental Infusions](entity:entity-3)',sources:[source],open:()=>{}}),
    createElement(ReferenceCard,{source,open:()=>{}})))
  expect(html).toContain('>元素灌注</button>')
  expect(html).toContain('<strong>元素灌注</strong>')
  expect(html).toContain('拾取残迹')
  expect(html).toContain('20 秒')
  expect(html).toContain('3 层')
  expect(html).not.toMatch(/Elemental Infusion|Some Skills|\[Remnant/)
  expect(localizeKeyword({...rowFor('ElementalInfusion'),description:'Changed to 25 seconds'}).descriptionZhCN).toBeUndefined()
})

it('preserves generic coefficients without asset paths or internal parameter arrays',()=>{
  const row:Entity={...rowFor('Remnant'),name:'Example',zhCN:'示例',description:undefined,
    skill:{type:'active'},stats:['施放时间 · 1.2','品质 · sample_unknown_stat × 0.35','Example · 参数顺序 · x / y','Metadata/Items/Test · 力量权重 · 5']}
  const {input,needed}=readingInput(row,'zh-rCN')
  expect(needed).toBe(false)
  expect(readingInput({...row,description:'An effect.',descriptionZhCN:'技能效果'},'zh-rCN').needed).toBe(false)
  expect(readingInput({...row,description:'An effect.'},'zh-rCN').needed).toBe(true)
  expect(readingInput({...row,description:'An effect.'},'en').needed).toBe(false)
  expect(input.lines).toEqual(['品质 · sample_unknown_stat × 0.35'])
})
