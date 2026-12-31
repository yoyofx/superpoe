import {it,expect} from 'vitest'
import {isDesign,refineDesign} from '../agent/core/designer'
it('keeps guides, inspections and comparisons out of the local build generator',()=>{
  for(const text of ['帮我做一份两页的 BD 讲解','用我的构筑做一份 PPT','用当前构筑做伤害对比','生成当前 BD 的装备截图','预算 3 神圣，哪双鞋能补满火抗？'])expect(isDesign(text)).toBe(false)
  for(const text of ['围绕猎首做一套电球 BD','围绕 #45918 设计一套构筑','帮我用闪电箭设计一套BD'])expect(isDesign(text)).toBe(true)
})
it('retains core references when refining budget and does not hijack market questions',()=>{
  const input={text:'围绕猎首做一套电球 BD，预算 30 神圣',node:'45918'}
  expect(refineDesign(input,'改成 20 神圣')).toMatchObject({node:'45918',text:expect.stringContaining('20 神圣')})
  expect(refineDesign(input,'只有 3 神圣，哪双鞋适合我')).toBeUndefined()
})
