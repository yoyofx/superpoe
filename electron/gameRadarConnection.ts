import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import koffi from 'koffi'
import type { GameRadarDiagnostics } from './gameRadarDiagnostics.js'
import { gameStatesRva, gameCullRva } from './gameRadarImage.js'

type RadarReadStatus = 'connecting' | 'connected' | 'process-access' | 'game-version' | 'game-read'

export class GameRadarConnection {
  private readonly kernel = koffi.load('kernel32.dll')
  private readonly psapi = koffi.load('psapi.dll')
  private readonly openProcess = this.kernel.func('uintptr_t __stdcall OpenProcess(uint32_t, bool, uint32_t)')
  private readonly closeHandle = this.kernel.func('bool __stdcall CloseHandle(uintptr_t)')
  private readonly queryImage = this.kernel.func('bool __stdcall QueryFullProcessImageNameW(uintptr_t, uint32_t, _Out_ char16_t *, _Inout_ uint32_t *)')
  private readonly enumModules = this.psapi.func('bool __stdcall EnumProcessModules(uintptr_t, _Out_ uintptr_t *, uint32_t, _Out_ uint32_t *)')
  private readonly readMemory = this.kernel.func('bool __stdcall ReadProcessMemory(uintptr_t, uintptr_t, _Out_ uint8_t *, size_t, _Out_ size_t *)')
  private handle: number | bigint = 0
  protected pid?: number
  protected status: RadarReadStatus = 'connecting'

  get readStatus(): RadarReadStatus {
    return this.status
  }
  protected slot = 0
  protected moduleBase = 0
  protected cullRva?: number
  private generation = 0

  constructor(protected readonly diagnostics?: GameRadarDiagnostics) {}

  close(): void {
    this.generation++
    if (this.handle) this.closeHandle(this.handle)
    this.handle = 0
    this.pid = undefined
    this.status = 'connecting'
    this.slot = 0
    this.moduleBase = 0
    this.cullRva = undefined
  }

  protected async connect(pid: number): Promise<void> {
    this.close()
    this.pid = pid
    const generation = this.generation
    try {
      const handle = this.openProcess(0x410, false, pid) // QUERY_INFORMATION | VM_READ
      if (!handle) {
        this.status = 'process-access'
        return
      }
      this.handle = handle
      const fileName = Buffer.alloc(65_536)
      const capacity = [fileName.length / 2]
      const firstModule = Buffer.alloc(8)
      const needed = [0]
      if (!this.queryImage(handle, 0, fileName, capacity)) {
        this.status = 'process-access'
        return
      }
      const exe = fileName.toString('utf16le', 0, capacity[0] * 2)
      const processName = basename(exe)
      this.diagnostics?.setProcessName(pid, processName)
      if (!this.enumModules(handle, firstModule, firstModule.length, needed) || needed[0] < 8) {
        this.status = 'process-access'
        return
      }
      if (!/^PathOfExile(?:_x64)?(?:Steam|EGS)?\.exe$/i.test(processName)) {
        this.status = 'game-version'
        return
      }
      const [image, identity] = await Promise.all([readFile(exe), this.diagnostics ? stat(exe).catch(() => undefined) : undefined])
      const offset = gameStatesRva(image)
      if (this.generation !== generation) return
      this.diagnostics?.record('client-build', { pid, processName, bytes: image.length, modifiedAt: identity?.mtime.toISOString() })
      if (offset === undefined) {
        this.status = 'game-version'
        return
      }
      this.moduleBase = Number(firstModule.readBigUInt64LE())
      this.cullRva = gameCullRva(image)
      this.slot = this.moduleBase + offset
    } catch (error) {
      if (this.generation === generation) {
        this.status = 'process-access'
        console.warn('[Game radar] Unable to initialize the game reader', error)
      }
    } finally {
      if (!this.slot && this.generation === generation && this.handle) {
        this.closeHandle(this.handle)
        this.handle = 0
      }
    }
  }

  protected read(address: number, size: number): Buffer | undefined {
    if (address < 0x10000 || address >= 0x800000000000 || !this.handle) return
    const data = Buffer.alloc(size)
    const bytes = [0]
    if (this.readMemory(this.handle, address, data, size, bytes) && Number(bytes[0]) === size) return data
  }

}
