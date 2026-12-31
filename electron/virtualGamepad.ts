import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import koffi from 'koffi'
import type { ControllerState } from './macroXInput.js'
const VIGEM_OK = 0x20000000
const REPORT = koffi.struct('SuperPoeVirtualGamepadXusbReport', {
  wButtons: 'uint16',
  bLeftTrigger: 'uint8',
  bRightTrigger: 'uint8',
  sThumbLX: 'int16',
  sThumbLY: 'int16',
  sThumbRX: 'int16',
  sThumbRY: 'int16',
})

type XusbReport = {
  wButtons: number
  bLeftTrigger: number
  bRightTrigger: number
  sThumbLX: number
  sThumbLY: number
  sThumbRX: number
  sThumbRY: number
}

const EMPTY_REPORT: XusbReport = {
  wButtons: 0,
  bLeftTrigger: 0,
  bRightTrigger: 0,
  sThumbLX: 0,
  sThumbLY: 0,
  sThumbRX: 0,
  sThumbRY: 0,
}

function candidatePaths(): string[] {
  const currentDir = path.dirname(fileURLToPath(import.meta.url))
  return [
    path.join(process.resourcesPath, 'pob-lua-runtime', 'win32-x64', 'vigemclient.dll'),
    path.resolve(currentDir, '../../native/bin/win32-x64/vigemclient.dll'),
    path.resolve(process.cwd(), 'native/bin/win32-x64/vigemclient.dll'),
  ]
}

function findClientPath(): string | undefined {
  return candidatePaths().find((candidate) => existsSync(candidate))
}

export class VirtualGamepad {
  private library?: ReturnType<typeof koffi.load>
  private client?: unknown
  private target?: unknown
  private physicalState: XusbReport = { ...EMPTY_REPORT }
  private virtualSlot?: number
  private errorMessage?: string

  private alloc?: () => unknown
  private free?: (client: unknown) => void
  private connect?: (client: unknown) => number
  private disconnect?: (client: unknown) => void
  private targetAlloc?: () => unknown
  private targetFree?: (target: unknown) => void
  private targetAdd?: (client: unknown, target: unknown) => number
  private targetRemove?: (client: unknown, target: unknown) => number
  private targetUpdate?: (client: unknown, target: unknown, report: unknown) => number

  constructor() {
    if (process.platform !== 'win32') {
      this.errorMessage = '虚拟手柄仅支持 Windows'
      return
    }
    const clientPath = findClientPath()
    if (!clientPath) {
      this.errorMessage = '未找到 ViGEmClient.dll'
      return
    }
    try {
      this.library = koffi.load(clientPath)
      this.alloc = this.library.func('__cdecl', 'vigem_alloc', 'void *', []) as () => unknown
      this.free = this.library.func('__cdecl', 'vigem_free', 'void', ['void *']) as (client: unknown) => void
      this.connect = this.library.func('__cdecl', 'vigem_connect', 'uint32_t', ['void *']) as (client: unknown) => number
      this.disconnect = this.library.func('__cdecl', 'vigem_disconnect', 'void', ['void *']) as (client: unknown) => void
      this.targetAlloc = this.library.func('__cdecl', 'vigem_target_x360_alloc', 'void *', []) as () => unknown
      this.targetFree = this.library.func('__cdecl', 'vigem_target_free', 'void', ['void *']) as (target: unknown) => void
      this.targetAdd = this.library.func('__cdecl', 'vigem_target_add', 'uint32_t', ['void *', 'void *']) as (client: unknown, target: unknown) => number
      this.targetRemove = this.library.func('__cdecl', 'vigem_target_remove', 'uint32_t', ['void *', 'void *']) as (client: unknown, target: unknown) => number
      this.targetUpdate = this.library.func('__cdecl', 'vigem_target_x360_update', 'uint32_t', ['void *', 'void *', REPORT]) as (client: unknown, target: unknown, report: unknown) => number
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : String(error)
    }
  }

  connectDevice(): void {
    if (this.client && this.target) return
    if (!this.alloc || !this.free || !this.connect || !this.disconnect || !this.targetAlloc || !this.targetFree || !this.targetAdd || !this.targetRemove || !this.targetUpdate) {
      throw new Error(this.errorMessage || '虚拟手柄后端不可用')
    }
    const client = this.alloc()
    if (!client) throw new Error('虚拟手柄客户端创建失败')
    const connectResult = this.connect(client)
    if (connectResult !== VIGEM_OK) {
      this.free(client)
      throw new Error('虚拟手柄驱动未安装或无法连接')
    }
    const target = this.targetAlloc()
    if (!target) {
      this.disconnect(client)
      this.free(client)
      throw new Error('虚拟手柄目标创建失败')
    }
    const addResult = this.targetAdd(client, target)
    if (addResult !== VIGEM_OK) {
      this.targetFree(target)
      this.disconnect(client)
      this.free(client)
      throw new Error('虚拟手柄设备创建失败')
    }
    this.client = client
    this.target = target
    this.errorMessage = undefined
    this.update()
  }

  getSlot(): number | undefined {
    return this.virtualSlot
  }

  confirmSlot(slot: number): void {
    this.virtualSlot = slot
  }

  setPhysicalState(state: ControllerState): void {
    if (!this.client || !this.target) throw new Error('虚拟手柄未连接')
    this.physicalState = { ...state }
    this.update()
  }

  dispose(): void {
    this.physicalState = { ...EMPTY_REPORT }
    try { this.update() } catch { /* Continue releasing the device after a failed neutral report. */ }
    if (this.client && this.target && this.targetRemove) {
      try { this.targetRemove(this.client, this.target) } catch { /* Best effort during shutdown. */ }
    }
    try { if (this.target) this.targetFree?.(this.target) } catch { /* Best effort during shutdown. */ }
    try { if (this.client) this.disconnect?.(this.client) } catch { /* Best effort during shutdown. */ }
    try { if (this.client) this.free?.(this.client) } catch { /* Best effort during shutdown. */ }
    this.client = undefined
    this.target = undefined
    this.virtualSlot = undefined
  }

  private update(): void {
    if (!this.client || !this.target || !this.targetUpdate) return
    const result = this.targetUpdate(this.client, this.target, this.physicalState)
    if (result !== VIGEM_OK) throw new Error('虚拟手柄状态发送失败')
  }
}
