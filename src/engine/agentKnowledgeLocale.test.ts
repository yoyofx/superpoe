import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {it,expect,vi} from 'vitest'
import {createKnowledgeLocale,verified} from '../../electron/agent/knowledgeLocale'
import type {KnowledgeInput,Reading} from '../types/knowledgeLocale'

const entry:KnowledgeInput={ref:{source:'pob',kind:'keyword',version:'1',id:'key'},language:'zh-rCN',name:'Example',lines:['[Effect|Effect] lasts 20 seconds.','Max 3']}
const output:Reading={title:'示例',sections:[{heading:'效果',format:'table',rows:[
  {index:0,label:'持续时间',text:'[Effect|效果]持续 20 秒。'},
  {index:1,label:'上限',text:'3 层'}
]}]}
it('checks each source line, signed values, units and linked IDs before accepting output',()=>{
  expect(verified(entry,output)).toBe(true)
  for(const text of ['[Effect|效果]持续 2 秒','[Other|其他]持续 20 秒','[Effect|效果]持续 20 分钟','[Effect|效果]持续 -20 秒','[Effect|效果]持续 20 秒 1 层','raw_value [Effect] 20 秒']){
    const bad=structuredClone(output)
    bad.sections[0].rows[0].text=text
    expect(verified(entry,bad)).toBe(false)
  }
  const duplicate=structuredClone(output)
  duplicate.sections[0].rows[1].index=0
  expect(verified(entry,duplicate)).toBe(false)
  expect(verified(entry,{...output,sections:[]})).toBe(false)
})
it('shares concurrent requests and disk cache, isolates sources and languages, retains good data on bad refresh',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'knowledge-locale-test-'))
  const complete=vi.fn().mockResolvedValue({role:'assistant',content:JSON.stringify(output)})
  try{
    const run=createKnowledgeLocale(dir,()=>({complete}))
    expect(await run(entry,'cache')).toEqual({error:'missing'})
    await Promise.all([run(entry,'generate'),run(entry,'generate')])
    expect(complete).toHaveBeenCalledOnce()
    const offline=createKnowledgeLocale(dir,()=>undefined)
    expect(await offline({...entry,ref:{...entry.ref,version:'2'}},'cache')).toEqual({data:output,cached:true})
    expect(await offline({...entry,language:'ko-KR'},'cache')).toEqual({error:'missing'})
    expect(await offline({...entry,lines:['Changed']},'cache')).toEqual({error:'missing'})
    const remote:KnowledgeInput={...entry,ref:{...entry.ref,source:'poe2db',kind:'guide'}}
    expect(await offline(remote,'cache')).toEqual({error:'missing'})
    expect(await run(remote,'generate')).toEqual({data:output,cached:false})
    complete.mockResolvedValueOnce({content:'not json'})
    expect(await run(entry,'refresh')).toEqual({error:'invalid'})
    expect(await offline(entry,'generate')).toEqual({data:output,cached:true})
  }finally{await rm(dir,{recursive:true,force:true})}
})
