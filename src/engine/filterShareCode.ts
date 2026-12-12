import { deflate, Inflate } from 'pako'
import { validateFilterPlan } from './filterPlanConfig.js'
import type { FilterPlan } from '../types/filterPlan.js'

const PREFIX = 'POE2F'
const MAX_JSON_LENGTH = 4 * 1024 * 1024

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  }
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/** 把方案编码成 `POE2F` 分享码。分享码只在本应用内往返，不与参考项目互通。 */
export function encodeFilterShareCode(name: string, plan: FilterPlan): string {
  const normalized = validateFilterPlan(plan)
  const payload = JSON.stringify({ version: 1, name: name.trim().slice(0, 80), plan: normalized })
  if (payload.length > MAX_JSON_LENGTH) throw new Error('方案内容过大，无法生成分享码。')
  return PREFIX + bytesToBase64(deflate(payload, { level: 9 }))
}

export interface DecodedFilterShareCode { name: string; plan: FilterPlan }

/** 解析并校验分享码。返回方案名称与已验证的方案内容。 */
export function decodeFilterShareCode(code: string): DecodedFilterShareCode {
  const text = code.replace(/\s+/g, '')
  if (!text.startsWith(PREFIX)) throw new Error('不是有效的分享码（应以 POE2F 开头）。')
  const encoded = text.slice(PREFIX.length)
  if (!encoded || encoded.length > 8 * 1024 * 1024) throw new Error('分享码长度无效。')
  const inflater = new Inflate()
  const chunks: Uint8Array[] = []
  let size = 0
  inflater.onData = (chunk) => {
    size += chunk.length
    // A valid UTF-8 string uses at most three bytes per UTF-16 code unit.
    if (size > MAX_JSON_LENGTH * 3) throw new Error('分享码内容过大。')
    chunks.push(chunk)
  }
  let json: string
  try {
    if (!inflater.push(fromBase64(encoded), true) || !inflater.ended || inflater.err) throw new Error('Invalid deflate data')
    const bytes = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.length
    }
    json = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    if (size > MAX_JSON_LENGTH * 3) throw new Error('分享码内容过大。')
    throw new Error('分享码无法解压，可能已损坏。')
  }
  if (json.length > MAX_JSON_LENGTH) throw new Error('分享码内容过大。')
  let input: unknown
  try { input = JSON.parse(json) } catch { throw new Error('分享码内容不是有效数据。') }
  if (!input || typeof input !== 'object') throw new Error('分享码内容无效。')
  const payload = input as { version?: unknown; name?: unknown; plan?: unknown }
  if (payload.version !== 1) throw new Error('分享码版本不受支持。')
  if (typeof payload.name !== 'string' || !payload.name.trim() || payload.name.length > 80) throw new Error('分享码缺少有效的方案名称。')
  const plan = validateFilterPlan(payload.plan)
  return { name: payload.name.trim(), plan }
}
