import {runAgentLoop} from '../../electron/agent/agentLoop'
import {expect,it,vi} from 'vitest'
import {profiles,levels,depthFor} from '../agent/core/thinking'
import {createOpenAiCompatibleProvider,type ModelMessage} from '../../electron/agent/modelProvider'
import {compactMessages} from '../../electron/agent/contextBudget'
import {parseAgentQuestion} from '../../electron/agent/agentService'

it.each(levels)('preserves %s through IPC and sends configured parameters',async depth=>{
  const limits=profiles[depth]
  const q=parseAgentQuestion({text:'test',policy:{depth,mode:limits.mode,goal:'balanced',currency:'chaos',budget:0,history:true,library:true,online:true}})
  expect(depthFor(q.policy)).toBe(depth)
  const fetcher=vi.fn<typeof fetch>().mockResolvedValue(Response.json({choices:[{message:{content:'ok'}}]}))
  const provider=createOpenAiCompatibleProvider({baseUrl:'https://example.invalid',model:'test'},null,fetcher)
  await provider.complete({messages:[],limits},new AbortController().signal)
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({reasoning_effort:limits.effort,max_completion_tokens:limits.outputK*1000})
})
it('backs off unsupported options without replaying auth errors',async()=>{
  const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('unsupported parameter reasoning_effort',{status:400}))
    .mockResolvedValueOnce(new Response('unknown parameter max_completion_tokens',{status:422}))
    .mockResolvedValueOnce(Response.json({choices:[{message:{content:'ok'}}]}))
    .mockResolvedValueOnce(new Response('',{status:401}))
  const provider=createOpenAiCompatibleProvider({baseUrl:'https://example.invalid',model:'test'},null,fetcher)
  const request={messages:[],limits:profiles.expert}
  await provider.complete(request,new AbortController().signal)
  const body=JSON.parse(String(fetcher.mock.calls[2][1]?.body))
  expect(body.reasoning_effort).toBeUndefined()
  expect(body.max_completion_tokens).toBeUndefined()
  await expect(provider.complete(request,new AbortController().signal)).rejects.toMatchObject({reason:'auth'})
  expect(fetcher).toHaveBeenCalledTimes(4)
})
it('shortens old results without changing the latest round or original history',()=>{
  const messages:ModelMessage[]=[{role:'system',content:'prompt'},{role:'user',content:'old'},{role:'assistant',content:'old answer'},
    {role:'user',content:'new'},{role:'assistant',content:null},{role:'tool',tool_call_id:'a',content:'x'.repeat(9000)},
    {role:'assistant',content:null},{role:'tool',tool_call_id:'b',content:'y'.repeat(9000)}]
  const view=compactMessages(messages,2000)
  expect(view[1].content).toBe('new')
  expect(view[3].content).toContain('truncated')
  expect(view[view.length-1]).toBe(messages[7])
  expect(messages[5].content).toHaveLength(9000)
})

it('stops exploration after six identical failures and gives the model a final turn',async()=>{
  const complete=vi.fn().mockResolvedValueOnce({role:'assistant',content:null,tool_calls:Array.from({length:6},(_,i)=>({
    id:String(i),type:'function',function:{name:'get_build_summary',arguments:'{}'},
  }))}).mockResolvedValue({role:'assistant',content:'No usable results'})
  const result=await runAgentLoop({question:{text:'test',policy:{mode:'deep',depth:'explore',goal:'balanced',currency:'chaos',budget:0,history:true,library:true,online:true}},
    language:'en',history:[],signal:new AbortController().signal,calculate:vi.fn(),publishStage:()=>{},provider:{complete}})
  expect(complete.mock.calls[0][0].messages[0].content).toContain('Remaining tool calls: 30')
  expect(complete.mock.calls[1][0].tools).toBeUndefined()
  expect(result.status).toBe('answered')
})
