import { deflateRaw } from 'pako'
import { validateFilterSoundPath } from './filterPlanConfig.js'

interface ZipEntry { name: string; data: Uint8Array }

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

const encoder = new TextEncoder()
const dosTime = 0
const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1

function filterEntryName(name: string): string {
  const entryName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || '方案'
  return `${entryName}.filter`
}

export function validateFilterSoundDestinations(name: string, paths: string[]): void {
  if (!paths.length) return
  if (paths.length >= 64) throw new Error('最多支持 63 个音效文件。')
  for (const path of paths) {
    validateFilterSoundPath(path)
    if (path.includes('\\') || !/\.(wav|ogg|mp3)$/i.test(path)) throw new Error(`无法打包音效路径：${path}`)
  }
  const entries = [filterEntryName(name), ...paths]
  const keys = entries.map(entry => entry.normalize('NFC').toUpperCase())
  const files = new Set(keys)
  // Windows device names and file/directory collisions cannot be extracted portably.
  const device = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³]) *(?:\.|$)/
  for (const key of keys) {
    let parent = ''
    for (const part of key.split('/')) {
      if (device.test(part) || (parent && files.has(parent))) throw new Error(`过滤器或音效路径冲突或不可用：${key}`)
      parent = parent ? `${parent}/${part}` : part
    }
  }
  if (files.size !== entries.length) throw new Error('包含重复音效路径。')
}

export function buildFilterPlanZip(name: string, text: string): Uint8Array {
  return buildZip([{ name: filterEntryName(name), data: encoder.encode(text) }])
}

function little(bytes: number, length: 2 | 4): number[] {
  const out: number[] = []
  for (let i = 0; i < length; i += 1) out.push((bytes >>> (8 * i)) & 0xff)
  return out
}

/** 生成标准 ZIP（无压缩目录项 + deflate 文件内容），供方案下载。 */
export function buildZip(entries: ZipEntry[]): Uint8Array {
  if (!entries.length || entries.length > 64) throw new Error('ZIP 内容无效。')
  const chunks: Uint8Array[] = []
  const central: number[] = []
  let offset = 0
  for (const entry of entries) {
    const name = encoder.encode(entry.name)
    const flags = name.some(byte => byte >= 0x80) ? 0x0800 : 0
    const compressed = deflateRaw(entry.data, { level: 9 }) as Uint8Array
    const crc = crc32(entry.data)
    const header = new Uint8Array([
      ...little(0x04034b50, 4), ...little(20, 2), ...little(flags, 2), ...little(8, 2),
      ...little(dosTime, 2), ...little(dosDate, 2), ...little(crc, 4),
      ...little(compressed.length, 4), ...little(entry.data.length, 4),
      ...little(name.length, 2), ...little(0, 2),
    ])
    chunks.push(header, name, compressed)
    central.push(...[
      ...little(0x02014b50, 4), ...little(20, 2), ...little(20, 2), ...little(flags, 2), ...little(8, 2),
      ...little(dosTime, 2), ...little(dosDate, 2), ...little(crc, 4),
      ...little(compressed.length, 4), ...little(entry.data.length, 4),
      ...little(name.length, 2), ...little(0, 2), ...little(0, 2), ...little(0, 2), ...little(0, 2),
      ...little(0, 4), ...little(offset, 4),
    ], ...name)
    offset += header.length + name.length + compressed.length
  }
  const centralSize = central.length
  const centralOffset = offset
  const end = new Uint8Array([
    ...little(0x06054b50, 4), ...little(0, 2), ...little(0, 2),
    ...little(entries.length, 2), ...little(entries.length, 2),
    ...little(centralSize, 4), ...little(centralOffset, 4), ...little(0, 2),
  ])
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0) + centralSize + end.length
  const zip = new Uint8Array(total)
  let cursor = 0
  for (const chunk of chunks) { zip.set(chunk, cursor); cursor += chunk.length }
  zip.set(central, cursor)
  zip.set(end, total - end.length)
  return zip
}
