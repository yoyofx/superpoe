import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import koffi from 'koffi'

export type Poe2MemoryConnectionStatus = 'connecting' | 'connected' | 'process-access' | 'game-version'

export interface Poe2MemoryConnectionResult {
  status: Exclude<Poe2MemoryConnectionStatus, 'connecting'>
  pid: number
  processName?: string
  bytes?: number
  modifiedAt?: string
}

export type Poe2MemoryConsumer = 'radar' | 'auto-potion' | (string & {})

function textSection(image: Buffer): { code: Buffer; rva: number } | undefined {
  if (image.length < 64 || image.toString('ascii', 0, 2) !== 'MZ') return
  const pe = image.readUInt32LE(0x3c)
  if (pe + 24 > image.length || image.readUInt32LE(pe) !== 0x4550) return
  const sectionCount = image.readUInt16LE(pe + 6)
  const firstSection = pe + 24 + image.readUInt16LE(pe + 20)
  if (firstSection + 40 * sectionCount > image.length) return
  for (let section = 0; section < sectionCount; section += 1) {
    const entry = firstSection + section * 40
    if (image.toString('ascii', entry, entry + 8) !== '.text\0\0\0') continue
    const rva = image.readUInt32LE(entry + 12)
    const size = image.readUInt32LE(entry + 16)
    const start = image.readUInt32LE(entry + 20)
    if (start + size > image.length) return
    return { code: image.subarray(start, start + size), rva }
  }
}

function gameStatesRva(image: Buffer): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, rva } = section
  const tail = Buffer.from('488bf84889442450', 'hex')
  let slot: number | undefined
  let end = code.indexOf(tail, 23)
  while (end !== -1) {
    const at = end - 23
    if (code[at] === 0x48 && code[at + 1] === 0x39 && code[at + 2] === 0x2d &&
        code[at + 7] === 0x0f && code[at + 8] === 0x85 && code[at + 13] === 0xb9 && code[at + 18] === 0xe8) {
      if (slot !== undefined) return
      slot = rva + at + 7 + code.readInt32LE(at + 3)
    }
    end = code.indexOf(tail, end + 1)
  }
  return slot
}

function gameCullRva(image: Buffer): number | undefined {
  const section = textSection(image)
  if (!section) return
  const { code, rva } = section
  const prefix = Buffer.from('488d557f2b05', 'hex')
  let address: number | undefined
  let at = code.indexOf(prefix)
  while (at !== -1) {
    if (address !== undefined) return
    address = rva + at + 10 + code.readInt32LE(at + 6)
    at = code.indexOf(prefix, at + 1)
  }
  return address
}

export class Poe2MemorySession {
  private readonly kernel = koffi.load('kernel32.dll')
  private readonly psapi = koffi.load('psapi.dll')
  private readonly openProcess = this.kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, bool, uint32_t)')
  private readonly closeHandle = this.kernel.func('bool __stdcall CloseHandle(uintptr_t)')
  private readonly queryImage = this.kernel.func('bool __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, _Out_ char16_t *, _Inout_ uint32_t *)')
  private readonly enumModules = this.psapi.func('bool __stdcall EnumProcessModules(uintptr_t, _Out_ uintptr_t *, uint32_t, _Out_ uint32_t *)')
  private readonly readMemory = this.kernel.func('bool __stdcall ReadProcessMemory(uintptr_t, uintptr_t, _Out_ uint8_t *, size_t, _Out_ size_t *)')
  private handle: number | bigint = 0
  private generation = 0
  private _pid?: number
  private _moduleBase = 0
  private _gameStatesSlot = 0
  private _cullRva?: number

  get pid(): number | undefined {
    return this._pid
  }

  get moduleBase(): number {
    return this._moduleBase
  }

  get gameStatesSlot(): number {
    return this._gameStatesSlot
  }

  get cullRva(): number | undefined {
    return this._cullRva
  }

  close(): void {
    this.generation += 1
    this.releaseHandle()
    this._pid = undefined
  }

  async connect(pid: number): Promise<Poe2MemoryConnectionResult> {
    this.generation += 1
    const generation = this.generation
    this.releaseHandle()
    this._pid = pid

    try {
      const handle = this.openProcess(0x410, false, pid)
      if (!handle) return { status: 'process-access', pid }
      this.handle = handle

      const fileName = Buffer.alloc(65_536)
      const capacity = [fileName.length / 2]
      const firstModule = Buffer.alloc(8)
      const needed = [0]
      if (!this.queryImage(handle, 0, fileName, capacity)) return { status: 'process-access', pid }

      const exe = fileName.toString('utf16le', 0, capacity[0] * 2)
      const processName = basename(exe)
      if (!this.enumModules(handle, firstModule, firstModule.length, needed) || needed[0] < 8) {
        return { status: 'process-access', pid, processName }
      }
      if (!/^PathOfExile(?:_x64)?(?:Steam|EGS)?\.exe$/i.test(processName)) {
        return { status: 'game-version', pid, processName }
      }

      const [image, identity] = await Promise.all([readFile(exe), stat(exe).catch(() => undefined)])
      const offset = gameStatesRva(image)
      if (this.generation !== generation) return { status: 'process-access', pid, processName }
      if (offset === undefined) return { status: 'game-version', pid, processName, bytes: image.length, modifiedAt: identity?.mtime.toISOString() }

      this._moduleBase = Number(firstModule.readBigUInt64LE())
      this._cullRva = gameCullRva(image)
      this._gameStatesSlot = this._moduleBase + offset
      return { status: 'connected', pid, processName, bytes: image.length, modifiedAt: identity?.mtime.toISOString() }
    } catch (error) {
      console.warn('[PoE2 memory] Unable to initialize the game reader', error)
      return { status: 'process-access', pid }
    } finally {
      if (!this._gameStatesSlot && this._pid === pid) this.releaseHandle()
    }
  }

  read(address: number, size: number): Buffer | undefined {
    if (address < 0x10000 || address >= 0x800000000000 || !this.handle) return
    const data = Buffer.alloc(size)
    const bytes = [0]
    if (this.readMemory(this.handle, address, data, size, bytes) && Number(bytes[0]) === size) return data
  }

  pointer(address: number): number {
    const data = this.read(address, 8)
    return data ? Number(data.readBigUInt64LE()) : 0
  }

  private releaseHandle(): void {
    if (this.handle) this.closeHandle(this.handle)
    this.handle = 0
    this._moduleBase = 0
    this._gameStatesSlot = 0
    this._cullRva = undefined
  }
}

export class Poe2MemoryCoordinator {
  private readonly session = new Poe2MemorySession()
  private readonly consumers = new Set<Poe2MemoryConsumer>()
  private pending?: { pid: number; promise: Promise<Poe2MemoryConnectionResult> }

  get pid(): number | undefined {
    return this.session.pid
  }

  get moduleBase(): number {
    return this.session.moduleBase
  }

  get gameStatesSlot(): number {
    return this.session.gameStatesSlot
  }

  get cullRva(): number | undefined {
    return this.session.cullRva
  }

  acquire(consumer: Poe2MemoryConsumer): void {
    this.consumers.add(consumer)
  }

  release(consumer: Poe2MemoryConsumer): void {
    this.consumers.delete(consumer)
    if (!this.consumers.size) {
      this.pending = undefined
      this.session.close()
    }
  }

  async connect(pid: number): Promise<Poe2MemoryConnectionResult> {
    if (this.session.pid === pid && this.session.gameStatesSlot) return { status: 'connected', pid }
    if (this.pending?.pid === pid) return this.pending.promise
    const pending = { pid, promise: this.session.connect(pid) }
    this.pending = pending
    try {
      return await pending.promise
    } finally {
      if (this.pending === pending) this.pending = undefined
    }
  }

  read(address: number, size: number): Buffer | undefined {
    return this.session.read(address, size)
  }

  pointer(address: number): number {
    return this.session.pointer(address)
  }

  close(): void {
    this.consumers.clear()
    this.pending = undefined
    this.session.close()
  }
}
