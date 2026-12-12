import { inflateRaw } from 'pako'
import { describe, expect, it } from 'vitest'
import { buildZip, validateFilterSoundDestinations } from './filterZip.js'

function read32(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)
}

describe('filterZip', () => {
  it('builds a zip whose entry can be inflated back', () => {
    const content = new TextEncoder().encode('# Show\n  SetFontSize 40\n')
    const zip = buildZip([{ name: '我的方案.filter', data: content }])
    expect(read32(zip, 0)).toBe(0x04034b50)
    expect(zip[7] & 0x08).toBe(0x08)
    // 本地文件头固定 30 字节，后面跟文件名与 deflate 数据。
    const nameLength = zip[26] | (zip[27] << 8)
    const compressedLength = read32(zip, 18)
    const dataStart = 30 + nameLength
    const centralStart = dataStart + compressedLength
    const compressed = zip.subarray(dataStart, dataStart + compressedLength)
    expect(new TextDecoder().decode(inflateRaw(compressed))).toBe(new TextDecoder().decode(content))
    expect(new TextDecoder().decode(zip.subarray(30, 30 + nameLength))).toBe('我的方案.filter')
    expect(read32(zip, centralStart)).toBe(0x02014b50)
    expect(zip[centralStart + 9] & 0x08).toBe(0x08)
    // 结束记录（EOCD）在文件末尾。
    expect(read32(zip, zip.length - 22)).toBe(0x06054b50)
  })

  it('rejects empty entry lists', () => {
    expect(() => buildZip([])).toThrow()
  })

  it.each([
    ['../alert.ogg'],
    ['sounds/CON.ogg'],
    ['alert.ogg', 'ALERT.OGG'],
    ['alert.ogg', 'alert.ogg/nested.ogg'],
    ['plan.filter/nested.ogg'],
  ])('rejects unsafe sound ZIP paths %j', (...paths) => {
    expect(() => validateFilterSoundDestinations('plan', paths)).toThrow()
  })
})
