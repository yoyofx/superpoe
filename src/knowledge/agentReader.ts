import { createAgentCatalog } from './agentCatalog'
import { createCatalog } from './catalog'
import type { Result } from './index.worker'
import type { CatalogAnswer, CatalogQuery } from '../types/agentKnowledge'

type Reader = ReturnType<typeof createAgentCatalog>
let attached: Reader | undefined
let pending: Promise<Reader> | undefined
let generation = 0
let abortOpen: (() => void) | undefined
export function releaseKnowledgeReader() {
  generation++
  abortOpen?.()
  attached = undefined
  pending = undefined
  clearTimeout(idle)
}
let idle: ReturnType<typeof setTimeout> | undefined

export function attachCatalog(library: Parameters<typeof createAgentCatalog>[0]) {
  const read = createAgentCatalog(library)
  attached = read
  pending = undefined
  return () => {
    if (attached === read) attached = undefined
  }
}

// A quick question can arrive without a mounted workspace. Only load the verified local snapshot.
function open() {
  return new Promise<Reader>((resolve, reject) => {
    const job = new Worker(new URL('./index.worker.ts', import.meta.url), { type: 'module' })
    abortOpen = fail
    const timer = setTimeout(fail, 14000)
    function stop() {
      if (abortOpen === fail) abortOpen = undefined
      clearTimeout(timer)
      job.terminate()
    }
    function fail() {
      stop()
      reject(new Error('catalog_unavailable'))
    }
    job.onerror = fail
    job.onmessage = ({ data }) => {
      if (data.stage) return
      if (!data.result) return fail()
      const { rows, edges } = data.result as Result
      stop()
      try {
        resolve(createAgentCatalog({ rows, catalog: createCatalog(rows, edges) }))
      } catch {
        reject(new Error('invalid_catalog'))
      }
    }
    job.postMessage({ op: 'open' })
  })
}

export async function queryKnowledge(query: CatalogQuery): Promise<CatalogAnswer> {
  const token = generation
  try {
    if (attached) return attached(query)
    clearTimeout(idle)
    pending ??= open()
    const reader = await pending
    if (token !== generation) return { items: [], error: 'catalog_unavailable' }
    idle = setTimeout(() => {
      pending = undefined
    }, 60000)
    return (attached || reader)(query)
  } catch {
    if (token === generation) pending = undefined
    return { items: [], error: 'catalog_unavailable' }
  }
}
