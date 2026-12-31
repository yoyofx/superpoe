import { net } from 'electron'
import { readBoundedText } from './agent/modelProvider.js'
import { atlasPath, slugPattern } from '../src/knowledge/sources.js'

let next = 0
let pending = false

export async function readKnowledgePage(path: unknown): Promise<string> {
  if (typeof path !== 'string' || (path !== atlasPath && (!path.startsWith('/cn/') || !slugPattern.test(path.slice(4))))) {
    throw new Error('无效的资料路径')
  }
  if (pending || next - Date.now() > 500) throw new Error('请求过于频繁，请稍后再试')
  pending = true
  try {
    if (Date.now() < next) await new Promise(resolve => setTimeout(resolve, next - Date.now()))
    const response = await net.fetch('https://poe2db.tw' + path, {
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(25000),
    })
    if (!response.ok) {
      await response.body?.cancel()
      if ([403, 429, 503].includes(response.status)) {
        next = Date.now() + Math.max(60, Number(response.headers.get('retry-after')) || 0) * 1000
      }
      throw new Error('PoE2DB HTTP ' + response.status)
    }
    if (!/text\/html|application\/json|text\/plain|application\/octet-stream/i.test(response.headers.get('content-type') || '')) {
      await response.body?.cancel()
      throw new Error('资料响应类型异常')
    }
    return await readBoundedText(response, 6_000_000)
  } finally {
    next = Math.max(next, Date.now() + 500)
    pending = false
  }
}
