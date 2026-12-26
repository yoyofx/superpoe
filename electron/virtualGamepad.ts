import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import koffi from 'koffi'
import type { ControllerState } from './macroXInput.js'
import type { VirtualGamepadStatus } from '../src/types/macro.js'

const VIGEM_OK = 0x20000000
const XUSB_BUTTONS: Record<string, number> = {
  'button:a': 0x1000,
  'button:b': 0x2000,
  'button:x': 0x4000,
  'button:y': 0x8000,
  'button:lb': 0x0100,
  'button:rb': 0x0200,
  'button:start': 0x0010,
  'button:back': 0x0020,
  'button:left-thumb': 0x0040,
  'button:right-thumb': 0x0080,
  'dpad:up': 0x0001,
  'dpad:down': 0x0002,
  'dpad:left': 0x0004,
  'dpad:right': 0x0008,
}

const XUSB_TRIGGERS: Record<string, 'bLeftTrigger' | 'bRightTrigger'> = {
  'trigger:lt': 'bLeftTrigger',
  'trigger:rt': 'bRightTrigger',
}

const REPORT = koffi.struct('SuperPoeVirtualGamepadXusbReport', {
  wButtons: 'uint16',
  bLeftTrigger: 'uint8',
  bRightTrigger: 'uint8',
  sThumbLX: 'int16',
  sThumbLY: 'int16',
  sThumbRX: 'int16',
  sThumbRY: 'int16',
})

// ViGEm reports the player LED number after the target is attached to the
// XInput path. This is the reliable device slot. The target user index API can
// return a logical target index that does not match the Windows XInput slot.
const X360_NOTIFICATION = koffi.proto('__stdcall', 'void', [
  'void *',
  'void *',
  'uint8_t',
  'uint8_t',
  'uint8_t',
  'void *',
])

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

const VIRTUAL_GAMEPAD_TAP_HOLD_MS = 50

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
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
  private macroState: XusbReport = { ...EMPTY_REPORT }
  private report: XusbReport = { ...EMPTY_REPORT }
  private virtualSlot?: number
  private expectedSlot?: number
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
  private targetRegisterNotification?: (client: unknown, target: unknown, callback: unknown, userData: unknown) => number
  private targetUnregisterNotification?: (client: unknown, target: unknown) => void
  private notification?: ReturnType<typeof koffi.register>

  constructor(private readonly onSlotChanged?: () => void) {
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
      this.targetRegisterNotification = this.library.func('__cdecl', 'vigem_target_x360_register_notification', 'uint32_t', ['void *', 'void *', koffi.pointer(X360_NOTIFICATION), 'void *']) as (client: unknown, target: unknown, callback: unknown, userData: unknown) => number
      this.targetUnregisterNotification = this.library.func('__cdecl', 'vigem_target_x360_unregister_notification', 'void', ['void *', 'void *']) as (client: unknown, target: unknown) => void
    } catch (error) {
      this.errorMessage = error instanceof Error ? error.message : String(error)
    }
  }

  status(): VirtualGamepadStatus {
    return {
      supported: process.platform === 'win32',
      driver: this.library ? 'vigembus' : 'none',
      available: Boolean(this.library && !this.errorMessage),
      connected: Boolean(this.client && this.target),
      xInputIndex: this.virtualSlot,
      message: this.errorMessage || (this.client && this.target ? '虚拟手柄已连接' : '虚拟手柄驱动可用'),
    }
  }

  connectDevice(): void {
    if (this.client && this.target) return
    if (!this.alloc || !this.free || !this.connect || !this.disconnect || !this.targetAlloc || !this.targetFree || !this.targetAdd || !this.targetRemove || !this.targetUpdate || !this.targetRegisterNotification || !this.targetUnregisterNotification) {
      throw new Error(this.errorMessage || '虚拟手柄后端不可用')
    }
    const registerNotification = this.targetRegisterNotification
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
    this.virtualSlot = this.expectedSlot
    const notification = koffi.register((_client: unknown, _target: unknown, _largeMotor: number, _smallMotor: number, ledNumber: number, _userData: unknown) => {
      // ViGEm may first report LED 0 before it has the final player assignment.
      // Preserve the pre-attach free-slot snapshot when another pad already
      // occupied slot 0, so the physical controller is not filtered out.
      if (ledNumber === 0 && this.expectedSlot != null && this.expectedSlot !== 0) return
      if (this.virtualSlot === ledNumber) return
      this.virtualSlot = ledNumber
      this.onSlotChanged?.()
    }, koffi.pointer(X360_NOTIFICATION))
    const registerResult = registerNotification(client, target, notification, null)
    if (registerResult !== VIGEM_OK) {
      koffi.unregister(notification)
      this.targetRemove(client, target)
      this.targetFree(target)
      this.disconnect(client)
      this.free(client)
      throw new Error('虚拟手柄通知回调注册失败')
    }
    this.notification = notification
    this.client = client
    this.target = target
    this.errorMessage = undefined
    this.update()
  }

  getUserIndex(): number | undefined {
    return this.virtualSlot
  }

  setExpectedSlot(slot: number | undefined): void {
    this.expectedSlot = slot
    if (slot == null || this.virtualSlot === slot) return
    this.virtualSlot = slot
    this.onSlotChanged?.()
  }

  setPhysicalState(state: ControllerState): void {
    this.physicalState = { ...state }
    this.update()
  }

  setError(error: unknown): void {
    this.errorMessage = error instanceof Error ? error.message : String(error)
  }

  async tap(code: string): Promise<void> {
    const mask = XUSB_BUTTONS[code]
    const trigger = XUSB_TRIGGERS[code]
    if (mask == null && !trigger) throw new Error('Unsupported controller action: ' + code)
    this.connectDevice()
    if (mask != null) this.macroState.wButtons |= mask
    if (trigger) this.macroState[trigger] = 0xff
    this.update()
    await wait(VIRTUAL_GAMEPAD_TAP_HOLD_MS)
    if (mask != null) this.macroState.wButtons &= ~mask
    if (trigger) this.macroState[trigger] = 0
    this.update()
  }

  reset(): void {
    this.macroState = { ...EMPTY_REPORT }
    this.update()
  }

  private clearPhysicalState(): void {
    this.physicalState = { ...EMPTY_REPORT }
    if (this.client && this.target) this.update()
  }

  dispose(): void {
    this.clearPhysicalState()
    this.reset()
    if (this.client && this.target && this.targetUnregisterNotification) {
      try { this.targetUnregisterNotification(this.client, this.target) } catch { /* Best effort during shutdown. */ }
    }
    if (this.notification) koffi.unregister(this.notification)
    this.notification = undefined
    if (this.client && this.target && this.targetRemove) {
      try { this.targetRemove(this.client, this.target) } catch { /* Best effort during shutdown. */ }
    }
    if (this.target && this.targetFree) this.targetFree(this.target)
    if (this.client && this.disconnect) this.disconnect(this.client)
    if (this.client && this.free) this.free(this.client)
    this.client = undefined
    this.target = undefined
    this.virtualSlot = undefined
    this.expectedSlot = undefined
  }

  private update(): void {
    if (!this.client || !this.target || !this.targetUpdate) return
    this.report = {
      wButtons: this.physicalState.wButtons | this.macroState.wButtons,
      bLeftTrigger: Math.max(this.physicalState.bLeftTrigger, this.macroState.bLeftTrigger),
      bRightTrigger: Math.max(this.physicalState.bRightTrigger, this.macroState.bRightTrigger),
      sThumbLX: this.physicalState.sThumbLX,
      sThumbLY: this.physicalState.sThumbLY,
      sThumbRX: this.physicalState.sThumbRX,
      sThumbRY: this.physicalState.sThumbRY,
    }
    const result = this.targetUpdate(this.client, this.target, this.report)
    if (result !== VIGEM_OK) throw new Error('虚拟手柄状态发送失败')
  }
}
