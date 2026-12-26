import labels from '../../../src/data/storyGuide/map-radar/landmark-labels.zh-CN.json'

// Only the worker receives these host bindings. Rule text is verified by Rust before delivery.
declare function readGameBytes(address: number, length: number): ArrayBuffer | undefined
declare const gameSlot: number
declare const moduleBase: number
let cullOffset: number | undefined
export function setCullOffset(value?: number) { cullOffset = value }
export function readRadarFile(name: string) {
  if (name === 'landmark-labels.zh-CN.json') return labels
  throw new Error('Unknown radar resource')
}
const requests = new Map<string, (text: string) => void>()
export function loadGameHelperRuleSource(source: string) {
  return new Promise<string>(resolve => requests.set(source, resolve))
}
export function supplyRules(source: string, text: string) {
  requests.get(source)?.(text)
  requests.delete(source)
}
export async function setImmediate() { /* Rust pumps pending jobs between frames. */ }

class Block extends Uint8Array {
  private readonly view = new DataView(this.buffer, this.byteOffset, this.byteLength)
  readUInt8(at = 0) { return this.view.getUint8(at) }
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
export class Poe2MemoryCoordinator {
  private _pid?: number
  private readonly consumers = new Set<string>()
  get pid() { return this._pid }
  get gameStatesSlot() { return this._pid === undefined ? 0 : gameSlot }
  get moduleBase() { return moduleBase }
  get cullRva() { return cullOffset }
  acquire(consumer: string) { this.consumers.add(consumer) }
  release(consumer: string) {
    this.consumers.delete(consumer)
    if (!this.consumers.size) this.close()
  }
  close() { this.consumers.clear(); this._pid = undefined }
  async connect(pid: number) {
    this._pid = pid
    return { status: 'connected' as const, pid }
  }
  read(address: number, size: number) {
    const bytes = readGameBytes(address, size)
    return bytes ? new Block(bytes) : undefined
  }
  pointer(address: number) { return Number(this.read(address, 8)?.readBigUInt64LE() ?? 0) }
}
