import {expect,it,vi} from 'vitest'
import {runTurns,type TurnContext} from '../../electron/agent/agentRuntime'
import type {ModelToolCall} from '../../electron/agent/modelProvider'

function harness(){
  const complete=vi.fn()
  const dispatch=vi.fn(async(call:ModelToolCall)=>({content:call.id}))
  const abort=new AbortController()
  const ctx:TurnContext<unknown>={
    messages:[{role:'user',content:'test'}],signal:abort.signal,requests:3,
    state:()=>({system:'policy',offered:[],toolBudget:5}),
    provider:{complete},dispatch,onRequest:vi.fn()
  }
  const calls=(...ids:string[])=>({role:'assistant',content:null,tool_calls:ids.map(id=>({
    id,type:'function',function:{name:'lookup',arguments:'{}'}
  }))})
  return {ctx,complete,dispatch,abort,calls}
}
it('correlates results in call order and never injects a second user message',async()=>{
  const {ctx,complete,calls}=harness()
  complete.mockResolvedValueOnce(calls('first','second')).mockResolvedValueOnce({role:'assistant',content:'answer'})
  expect(await runTurns(ctx)).toEqual({stop:'answer',text:'answer'})
  expect(complete.mock.calls[1][0].messages.slice(3)).toEqual([
    {role:'tool',tool_call_id:'first',content:'first'},
    {role:'tool',tool_call_id:'second',content:'second'}
  ])
})
it('reserves a final answer without accepting tools on the last request',async()=>{
  const {ctx,complete,dispatch,calls}=harness()
  complete.mockResolvedValue(calls('one'))
  expect(await runTurns(ctx)).toEqual({stop:'budget'})
  expect(dispatch).toHaveBeenCalledTimes(2)
  expect(complete.mock.calls[2][0].tools).toBeUndefined()
})
it('stops between calls on cancellation',async()=>{
  const {ctx,complete,dispatch,calls,abort}=harness()
  complete.mockResolvedValue(calls('a','b'))
  dispatch.mockImplementationOnce(async()=>{abort.abort();return {content:'a'}})
  await expect(runTurns(ctx)).rejects.toMatchObject({name:'AbortError'})
  expect(dispatch).toHaveBeenCalledOnce()
})
it('propagates an explicit handoff without another model request',async()=>{
  const {ctx,complete,calls}=harness()
  complete.mockResolvedValue(calls('handoff'))
  ctx.dispatch=async()=>({handoff:'open'})
  expect(await runTurns(ctx)).toEqual({stop:'handoff',result:'open'})
  expect(complete).toHaveBeenCalledOnce()
})
