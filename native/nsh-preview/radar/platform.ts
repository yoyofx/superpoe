import rules from '../../../src/data/storyGuide/map-radar/landmark-overrides.json'
import landmarks from '../../../src/data/storyGuide/map-radar/CustomLandmarks.json'

// These globals exist only in the private worker, never in the NSH UI or a WebView.
declare function readGameBytes(address: number, length: number): ArrayBuffer | undefined
declare const gameSlot: number
declare const additionalRules: string

export function readRadarFile(name: string) {
  if (name === 'landmark-overrides.json') return rules
  if (name === 'CustomLandmarks.json') return landmarks
  if (name === 'important_tgt_files.txt') return additionalRules
  throw new Error('Unknown radar resource')
}
export async function setImmediate() { /* Rust pumps pending jobs between frames. */ }

class Block extends Uint8Array {
  private readonly view = new DataView(this.buffer, this.byteOffset, this.byteLength)
  readInt16LE(at = 0) { return this.view.getInt16(at, true) }
  readInt32LE(at = 0) { return this.view.getInt32(at, true) }
  readUInt16LE(at = 0) { return this.view.getUint16(at, true) }
  readUInt32LE(at = 0) { return this.view.getUint32(at, true) }
  readBigUInt64LE(at = 0) { return this.view.getBigUint64(at, true) }
  readFloatLE(at = 0) { return this.view.getFloat32(at, true) }
  toString(encoding = 'ascii') {
    let result = ''
    const wide = encoding === 'utf16le'
    for (let i = 0; i < this.length; i += wide ? 2 : 1) result += String.fromCharCode(wide ? this.readUInt16LE(i) : this[i])
    return result
  }
}
export class GameRadarConnection {
  protected pid?: number
  protected slot = 0
  protected status = 'connecting'
  get readStatus() { return this.status }
  close() { this.pid = undefined; this.slot = 0 }
  protected connect(pid: number) { this.close(); this.pid = pid; this.slot = gameSlot }
  protected read(address: number, size: number) {
    const bytes = readGameBytes(address, size)
    return bytes ? new Block(bytes) : undefined
  }
}
