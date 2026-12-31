import {it,expect} from 'vitest'
import {uiCatalog,validateBlocks,revisionRows,type EvidenceView} from '../agent/core/uiBlocks'
import {displayPreview,renderUi,readDelivery} from '../../electron/agent/renderUi'

const data:EvidenceView={sources:[],metrics:[],project:{assets:[],slides:[],
  exportCopy:{handle:'revision-1',group:'1',dps:45,code:'PRIVATE_CODE'},
  plans:[1,2].map(i=>({target:'42',path:['42'],refunds:[],objective:'Life',groupId:String(i),mode:'COMBAT',
    before:{Life:100,TotalEHP:150,Armour:50,SkillDPS:22,FireResist:0},
    after:{Life:100+i,TotalEHP:180,Armour:55,SkillDPS:45,FireResist:20},
    steps:[{kind:'offer',name:'A',slot:'Helmet',raw:'PRIVATE_ITEM'},
      {kind:'tree',targets:['42'],budget:1,refunds:[],locked:[],exclude:[]}]
  }))}}
const evidence=['revision-2','revision-1']
const tree={type:'PassiveTree',evidence}
const radar={type:'RadarChart',evidence,metrics:['Life','TotalEHP','Armour']}
it('keeps distinct plans with identical end nodes in requested order',()=>{
  expect(uiCatalog(data).PassiveTree).toEqual(['revision-1','revision-2'])
  expect(revisionRows(data,evidence).map(p=>p.after?.Life)).toEqual([102,101])
  expect(validateBlocks([tree,radar],data)).toEqual([tree,radar])
})
it('removes local raw data from running previews and snapshots values',()=>{
  const preview=displayPreview(data)
  expect(JSON.stringify(preview)).not.toContain('PRIVATE')
  expect(preview.project?.plans[0]).not.toBe(data.project?.plans[0])
  expect(validateBlocks([tree,radar],preview)).toEqual([tree,radar])
})
it('rejects arbitrary values, actions, stale references and incompatible comparisons',()=>{
  for(const blocks of [[],[tree,tree],[{...tree,evidence:['42']}],[{...tree,evidence:['revision-3']}],
    [{...tree,html:'<script>'}],[{...tree,url:'https://example.invalid'}],[{...tree,price:1}],
    [{type:'ActionGroup',evidence:['actions']}],[{type:'constructor',evidence}],
    [{...radar,metrics:['Life','TotalEHP']}],[{...radar,metrics:['Life','TotalEHP','FireResist']}],
    [{...radar,type:'MetricComparison',metrics:['SkillDPS']}],Array(9).fill(tree)]){
    expect(renderUi(JSON.stringify({blocks}),data)).toMatchObject({error:'invalid_ui_reference'})
  }
  expect(renderUi('{',data)).toEqual({error:'invalid_arguments'})
  const other=structuredClone(data)
  other.project!.plans[0].mode='UNBUFFED'
  expect(validateBlocks([radar],other)).toBeUndefined()
})

it('keeps the answer and unique follow-ups while deduplicating visual evidence',()=>{
  const layout=[tree,{type:'PassiveRoute',evidence:['revision-1']},radar,{...radar,type:'MetricComparison'}]
  expect(readDelivery(JSON.stringify({answer:'Compare.',layout,suggestions:['Next?',' Next? ',1]}),data))
    .toEqual({text:'Compare.',ui:[tree,radar],suggestions:['Next?']})
  expect(readDelivery(JSON.stringify({answer:'Keep me',layout:[{...tree,url:'https://example.invalid'}]}),data)).toEqual({text:'Keep me'})
  expect(readDelivery('{"answer":"Keep me","layout":[',data)).toEqual({text:'Keep me'})
  expect(readDelivery('Plain text',data)).toEqual({text:'Plain text'})
})

it('resolves unambiguous shorthand and discards ungrounded siblings without guessing a revision',()=>{
  const view={...data,gear:[{name:'Boots',itemName:'Test'}]}
  const text=JSON.stringify({answer:'Text',layout:['EquipmentCard','PassiveTree',{...tree,html:'x'},radar]})
  expect(readDelivery(text,view)).toEqual({text:'Text',ui:[{type:'EquipmentCard',evidence:['gear']},radar]})
})
