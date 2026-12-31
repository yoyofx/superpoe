import koffi from 'koffi'
import type { ControllerState } from '../src/types/controllerCoop.js'
export type { ControllerState }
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
  private readonly lastError?: string

  constructor(
    private readonly onScan: (states: Map<number, ControllerState>) => void,
    private readonly intervalMs = 16,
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

  connectedSlots(): number[] {
    return [...this.scan().keys()]
  }

  scan(): Map<number, ControllerState> {
    const states = new Map<number, ControllerState>()
    if (!this.getState) return states
    const state = koffi.alloc(STATE, 1)
    try {
      for (let slot = 0; slot < 4; slot += 1) {
        if (this.getState(slot, state) !== 0) continue
        const decoded = koffi.decode(state, STATE) as { Gamepad: ControllerState }
        states.set(slot, decoded.Gamepad)
      }
    } finally {
      koffi.free(state)
    }
    return states
  }

  getError(): string | undefined {
    return this.lastError
  }

  start(): void {
    if (this.timer || !this.getState) return
    this.timer = setInterval(() => this.poll(), this.intervalMs)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
  }

  private poll(): void {
    this.onScan(this.scan())
  }
}
