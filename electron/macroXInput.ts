import koffi from 'koffi'
import type { MacroDevice } from '../src/types/macro.js'

export interface ControllerInputEvent {
  device: 'controller'
  code: string
  label: string
}

export interface ControllerState {
  wButtons: number
  bLeftTrigger: number
  bRightTrigger: number
  sThumbLX: number
  sThumbLY: number
  sThumbRX: number
  sThumbRY: number
}

const EMPTY_CONTROLLER_STATE: ControllerState = {
  wButtons: 0,
  bLeftTrigger: 0,
  bRightTrigger: 0,
  sThumbLX: 0,
  sThumbLY: 0,
  sThumbRX: 0,
  sThumbRY: 0,
}

const BUTTONS = [
  { mask: 0x1000, code: 'button:a', label: 'A' },
  { mask: 0x2000, code: 'button:b', label: 'B' },
  { mask: 0x4000, code: 'button:x', label: 'X' },
  { mask: 0x8000, code: 'button:y', label: 'Y' },
  { mask: 0x0100, code: 'button:lb', label: 'LB' },
  { mask: 0x0200, code: 'button:rb', label: 'RB' },
  { mask: 0x0010, code: 'button:start', label: 'Start' },
  { mask: 0x0020, code: 'button:back', label: 'Back' },
  { mask: 0x0040, code: 'button:left-thumb', label: '左摇杆按键' },
  { mask: 0x0080, code: 'button:right-thumb', label: '右摇杆按键' },
  { mask: 0x0001, code: 'dpad:up', label: '十字键上' },
  { mask: 0x0002, code: 'dpad:down', label: '十字键下' },
  { mask: 0x0004, code: 'dpad:left', label: '十字键左' },
  { mask: 0x0008, code: 'dpad:right', label: '十字键右' },
] as const

// Treat analog triggers as digital buttons once they pass this threshold.
const TRIGGER_PRESS_THRESHOLD = 32

const GAMEPAD = koffi.struct('SuperPoeMacroXInputGamepad', {
  wButtons: 'uint16',
  bLeftTrigger: 'uint8',
  bRightTrigger: 'uint8',
  sThumbLX: 'int16',
  sThumbLY: 'int16',
  sThumbRX: 'int16',
  sThumbRY: 'int16',
})

const STATE = koffi.struct('SuperPoeMacroXInputState', {
  dwPacketNumber: 'uint32',
  Gamepad: GAMEPAD,
})

export class XInputSource {
  private readonly library?: ReturnType<typeof koffi.load>
  private readonly getState?: (slot: number, state: unknown) => number
  private timer?: NodeJS.Timeout
  private watched?: Set<string>
  private inputRevision = 0
  private previous = new Uint16Array(4)
  private previousLeftTrigger = new Uint8Array(4)
  private previousRightTrigger = new Uint8Array(4)
  private readonly lastError?: string

  constructor(
    private readonly onPress: (event: ControllerInputEvent) => void,
    private readonly ignoredSlot: () => number | undefined,
    private readonly intervalMs = 16,
    private readonly onState?: (state: ControllerState) => void,
  ) {
    if (process.platform !== 'win32') return
    try {
      this.library = koffi.load('xinput1_4.dll')
      this.getState = this.library.func('__stdcall', 'XInputGetState', 'uint32_t', ['uint32_t', koffi.out(koffi.pointer(STATE))]) as (slot: number, state: unknown) => number
    } catch {
      try {
        this.library = koffi.load('xinput1_3.dll')
        this.getState = this.library.func('__stdcall', 'XInputGetState', 'uint32_t', ['uint32_t', koffi.out(koffi.pointer(STATE))]) as (slot: number, state: unknown) => number
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
      }
    }
  }

  isSupported(): boolean {
    return Boolean(this.getState)
  }

  nextAvailableSlot(connectedSlots = this.connectedSlots()): number | undefined {
    if (!this.getState) return undefined
    const connected = new Set(connectedSlots)
    for (let slot = 0; slot < 4; slot += 1) {
      if (!connected.has(slot)) return slot
    }
    return undefined
  }

  connectedSlots(): number[] {
    if (!this.getState) return []
    const connected: number[] = []
    for (let slot = 0; slot < 4; slot += 1) {
      const state = koffi.alloc(STATE, 1)
      try {
        if (this.getState(slot, state) === 0) connected.push(slot)
      } finally {
        koffi.free(state)
      }
    }
    return connected
  }

  getError(): string | undefined {
    return this.lastError
  }

  start(codes?: readonly string[]): void {
    this.inputRevision += 1
    this.watched = codes ? new Set(codes) : undefined
    if (this.timer || !this.getState) return
    this.timer = setInterval(() => this.poll(), this.intervalMs)
    this.timer.unref()
  }

  stop(): void {
    this.inputRevision += 1
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.previous.fill(0)
    this.previousLeftTrigger.fill(0)
    this.previousRightTrigger.fill(0)
  }

  private poll(): void {
    const revision = this.inputRevision
    const excluded = this.ignoredSlot()
    let forwardedState: ControllerState | undefined
    for (let slot = 0; slot < 4; slot += 1) {
      if (slot === excluded) {
        this.previous[slot] = 0
        this.previousLeftTrigger[slot] = 0
        this.previousRightTrigger[slot] = 0
        continue
      }
      const state = koffi.alloc(STATE, 1)
      try {
        const result = this.getState!(slot, state)
        if (result !== 0) {
          this.previous[slot] = 0
          this.previousLeftTrigger[slot] = 0
          this.previousRightTrigger[slot] = 0
          continue
        }
        const decoded = koffi.decode(state, STATE) as { Gamepad: ControllerState }
        const gamepad = decoded.Gamepad
        forwardedState ??= { ...gamepad }
        const buttons = gamepad.wButtons
        const leftTrigger = gamepad.bLeftTrigger
        const rightTrigger = gamepad.bRightTrigger
        const previous = this.previous[slot]
        const previousLeftTrigger = this.previousLeftTrigger[slot]
        const previousRightTrigger = this.previousRightTrigger[slot]
        this.previous[slot] = buttons
        this.previousLeftTrigger[slot] = leftTrigger
        this.previousRightTrigger[slot] = rightTrigger
        for (const button of BUTTONS) {
          if ((!this.watched || this.watched.has(button.code)) && (buttons & button.mask) !== 0 && (previous & button.mask) === 0) {
            this.onPress({ device: 'controller', code: button.code, label: button.label })
            if (this.inputRevision !== revision) return
          }
        }
        if ((!this.watched || this.watched.has('trigger:lt')) && leftTrigger > TRIGGER_PRESS_THRESHOLD && previousLeftTrigger <= TRIGGER_PRESS_THRESHOLD) {
          this.onPress({ device: 'controller', code: 'trigger:lt', label: 'LT' })
          if (this.inputRevision !== revision) return
        }
        if ((!this.watched || this.watched.has('trigger:rt')) && rightTrigger > TRIGGER_PRESS_THRESHOLD && previousRightTrigger <= TRIGGER_PRESS_THRESHOLD) {
          this.onPress({ device: 'controller', code: 'trigger:rt', label: 'RT' })
          if (this.inputRevision !== revision) return
        }
      } finally {
        koffi.free(state)
      }
    }
    this.onState?.(forwardedState || EMPTY_CONTROLLER_STATE)
  }
}

export function isMacroControllerDevice(device: MacroDevice): device is 'controller' {
  return device === 'controller'
}
