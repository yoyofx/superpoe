import type {profiles, Depth} from '../../src/agent/core/thinking.js'
import {setTimeout as delay} from 'node:timers/promises'
import type { AgentModelFailure, AgentModelSettings } from '../../src/types/agent.js'

export interface ModelToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface ModelReply {
  role: 'assistant'
  content: string | null
  reasoning_content?: string
  tool_calls?: ModelToolCall[]
}

export type ModelMessage =
  | { role: 'system' | 'user'; content: string }
  | ModelReply
  | { role: 'tool'; content: string; tool_call_id: string }

export interface ModelTool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

interface ModelRequest {
  limits?:(typeof profiles)[Depth]
  messages: ModelMessage[]
  tools?: ModelTool[]
  tool_choice?: 'auto' | { type: 'function'; function: { name: string } }
}

export interface ModelProvider {
  historyScope?: string
  complete(request: ModelRequest, signal: AbortSignal): Promise<ModelReply>
}

export class ModelProviderError extends Error {
  constructor(readonly reason: AgentModelFailure) {
    super(reason)
  }
}

function parseReply(value: unknown): ModelReply {
  const message = (value as { choices?: { message?: Partial<ModelReply> }[] } | null)?.choices?.[0]?.message
  if (!message) throw new ModelProviderError('service-error')
  const content = typeof message.content === 'string' ? message.content.trim() : null
  const reasoning = typeof message.reasoning_content === 'string' ? message.reasoning_content : undefined
  const calls = message.tool_calls
  if (calls !== undefined && calls !== null) {
    if (!Array.isArray(calls) || calls.length > 6) throw new ModelProviderError('tool-calling')
    const ids = new Set<string>()
    const tool_calls = calls.map((call) => {
      if (call?.type !== 'function' || typeof call.id !== 'string' || !call.id || call.id.length > 128 || ids.has(call.id)
        || typeof call.function?.name !== 'string' || !call.function.name || call.function.name.length > 64
        || typeof call.function.arguments !== 'string' || call.function.arguments.length > 4096) {
        throw new ModelProviderError('tool-calling')
      }
      ids.add(call.id)
      return { id: call.id, type: 'function' as const, function: { name: call.function.name, arguments: call.function.arguments } }
    })
    if (tool_calls.length) return { role: 'assistant', content, tool_calls, reasoning_content: reasoning }
  }
  if (!content) throw new ModelProviderError('service-error')
  return { role: 'assistant', content, reasoning_content: reasoning }
}

export async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks).toString('utf8')
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        throw new ModelProviderError('service-error')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}

export function createOpenAiCompatibleProvider(settings: AgentModelSettings, apiKey?: string | null, fetchImpl = fetch): ModelProvider {
  const unsupported=new Set<string>()
  return {
    historyScope: JSON.stringify([settings.baseUrl, settings.model]),
    async complete(request, signal) {
      const limits=request.limits
      const optional:Record<string,string|number>=limits?{reasoning_effort:limits.effort,max_completion_tokens:limits.outputK*1000}:{}
      let response: Response
      let retries=0
      for(;;){
        signal.throwIfAborted()
        for(const key of unsupported)delete optional[key]
        try {
          response = await fetchImpl(settings.baseUrl+'/chat/completions', {
            method:'POST',redirect:'error',signal,
            headers:{'Content-Type':'application/json',...(apiKey?{Authorization:'Bearer '+apiKey}:{})},
            body:JSON.stringify({model:settings.model,messages:request.messages,tools:request.tools,tool_choice:request.tool_choice,stream:false,...optional}),
          })
        }catch{
          if(signal.aborted)throw signal.reason
          throw new ModelProviderError('network')
        }
        if((response.status===400||response.status===422)&&Object.keys(optional).length){
          const message=await readBoundedText(response,16384).catch(()=>'')
          const keys=Object.keys(optional).filter(key=>message.includes(key))
          if(!keys.length)throw new ModelProviderError('request-rejected')
          for(const key of keys){
            if(key==='reasoning_effort'&&optional[key]==='xhigh'&&!/unknown parameter|unsupported parameter/i.test(message)){
              optional[key]='high'
              continue
            }
            if(/unknown parameter|unsupported parameter|unrecognized|extra inputs/i.test(message))unsupported.add(key)
            delete optional[key]
          }
          continue
        }
        if([502,503].includes(response.status)&&retries<(limits?.retries??0)){
          void response.body?.cancel().catch(()=>{})
          await delay(Math.min(8000,500*2**retries++),undefined,{signal})
          continue
        }
        break
      }
      if (!response.ok) {
        void response.body?.cancel().catch(() => {})
        if (response.status === 401 || response.status === 403) throw new ModelProviderError('auth')
        if (response.status === 404) throw new ModelProviderError('endpoint-not-found')
        if (response.status === 429) throw new ModelProviderError('rate-limit')
        if (response.status === 400 || response.status === 422) throw new ModelProviderError('request-rejected')
        throw new ModelProviderError('service-error')
      }
      try {
        return parseReply(JSON.parse(await readBoundedText(response, limits?Math.max(262_144,limits.outputK*8192):262_144)))
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof ModelProviderError) throw error
        throw new ModelProviderError('service-error')
      }
    },
  }
}
