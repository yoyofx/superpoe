import { clipboard } from 'electron'
import { randomUUID } from 'node:crypto'
import koffi from 'koffi'
import type { GameWindowService } from '../gameWindowService.js'
import { PriceCheckCaptureError } from '../../src/engine/priceCheckCaptureError.js'

function delay(ms: number): Promise<void> { return new Promise((resolve) => setTimeout(resolve, ms)) }

export function processIsElevated(pid: number): boolean | undefined {
  try {
    // TokenElevation is a small BOOL returned by advapi32. If the process is
    // protected or the token cannot be queried, return unknown rather than
    // blocking price checks for a permission state we cannot prove.
    const HANDLE = koffi.pointer('HANDLE', koffi.opaque())
    const kernel32 = koffi.load('kernel32.dll')
    const advapi32 = koffi.load('advapi32.dll')
    const processHandle = kernel32.func('HANDLE __stdcall OpenProcess(uint32_t, bool, uint32_t)')
    const closeHandle = kernel32.func('bool __stdcall CloseHandle(HANDLE)')
    const openProcessToken = advapi32.func('bool __stdcall OpenProcessToken(HANDLE, uint32_t, _Out_ HANDLE *)')
    const getTokenInformation = advapi32.func('bool __stdcall GetTokenInformation(HANDLE, int, _Out_ void *, uint32_t, _Out_ uint32_t *)')
    const process = processHandle(0x1000, false, pid)
    if (!process) return undefined
    try {
      const tokenOut: Array<unknown | null> = [null]
      if (!openProcessToken(process, 0x0008, tokenOut) || !tokenOut[0]) return undefined
      const token = tokenOut[0]
      try {
        const elevation = Buffer.alloc(4)
        const returnLength: Array<number> = [0]
        if (!getTokenInformation(token, 20, elevation, elevation.length, returnLength)) return undefined
        return elevation.readUInt32LE(0) !== 0
      } finally {
        closeHandle(token)
      }
    } finally {
      closeHandle(process)
    }
  } catch {
    return undefined
  }
}

export class GameClipboardService {
  constructor(private readonly game: () => GameWindowService | null) {}

  async copyItem(): Promise<string> {
    if (process.platform !== 'win32') {
      throw new PriceCheckCaptureError('capture-unsupported', 'Game clipboard capture is only supported on Windows')
    }
    const game = this.game()
    const state = game?.getState()
    if (!state || state.status === 'stopped') {
      throw new PriceCheckCaptureError('game-not-running', 'Path of Exile 2 is not running')
    }
    if ('pid' in state && state.pid) {
      const gameElevated = processIsElevated(state.pid)
      const appElevated = processIsElevated(process.pid)
      if (gameElevated === true && appElevated === false) {
        throw new PriceCheckCaptureError(
          'permission-mismatch',
          'Path of Exile 2 is running as administrator. Restart SuperPoE as administrator to use the price checker.',
        )
      }
    }
    // A visible result window or another foreground app can still own focus.
    // Bring the game forward before injecting Ctrl+C, otherwise the copy goes
    // to the wrong window and looks like an intermittent permission failure.
    // Only activate the game when another window currently owns focus. Once
    // the first item has been captured, repeated hover reads can keep using
    // the foreground game without bouncing focus between the game and an
    // always-on-top result window.
    if (!game?.getForegroundClient() && game?.focusGame() === true) await delay(60)
    // Use a unique sentinel instead of relying on clipboard.clear(). Some game
    // clients publish the copied item asynchronously and Electron can otherwise
    // briefly return the previous clipboard owner while the copy is in flight.
    const sentinel = `__superpoe_price_check_${randomUUID()}__`
    const sendCopy = async (firstAttempt = false): Promise<void> => {
      const user32 = koffi.load('user32.dll')
      const getAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int32_t)')
      const shiftDown = () => (getAsyncKeyState(0x10) & 0x8000) !== 0
      if (firstAttempt) {
        // Shift+Q fires on keydown. Wait for Shift to be released so the game receives Ctrl+C.
        const deadline = Date.now() + 1_000
        while (shiftDown() && Date.now() < deadline) await delay(20)
        if (shiftDown()) throw new PriceCheckCaptureError('copy-timeout', 'Release Shift after pressing the price-check hotkey.')
      } else if (shiftDown()) {
        return
      }
      // Focus may change while waiting for Shift or between attempts.
      const foreground = game?.getForegroundClient()
      if (!foreground || ('pid' in state && foreground.pid !== state.pid)) {
        throw new PriceCheckCaptureError('copy-send-failed', 'Keep Path of Exile 2 focused while copying an item.')
      }
      if (firstAttempt) clipboard.writeText(sentinel)
      const keybdEvent = user32.func('void __stdcall keybd_event(uint8_t, uint8_t, uint32_t, uintptr_t)')
      const KEYUP = 0x0002
      let controlDown = false
      let copyDown = false
      try {
        keybdEvent(0x11, 0, 0, 0)
        controlDown = true
        keybdEvent(0x43, 0, 0, 0)
        copyDown = true
        keybdEvent(0x43, 0, KEYUP, 0)
        copyDown = false
        keybdEvent(0x11, 0, KEYUP, 0)
        controlDown = false
      } finally {
        // Never leave Ctrl/C pressed if the native call fails halfway through.
        if (copyDown) keybdEvent(0x43, 0, KEYUP, 0)
        if (controlDown) keybdEvent(0x11, 0, KEYUP, 0)
      }
    }
    try {
      await sendCopy(true)
    } catch (error) {
      if (error instanceof PriceCheckCaptureError) throw error
      throw new PriceCheckCaptureError(
        'copy-send-failed',
        `Could not send Ctrl+C to the game: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    // Busy maps and elevated clients can take more than half a second to answer
    // Ctrl+C. Keep polling for up to two seconds while rejecting our sentinel.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await delay(50)
      let value = ''
      try {
        value = clipboard.readText().trim()
      } catch {
        continue
      }
      if (value && value !== sentinel) return value
      // A second native key sequence helps when the first one lands during a
      // render/input transition in borderless or elevated game clients.
      if (attempt === 8 || attempt === 20 || attempt === 32) await sendCopy()
    }
    throw new PriceCheckCaptureError(
      'copy-timeout',
      'The game did not copy an item. Keep Path of Exile 2 focused, hover an item, and press the price-check hotkey again.',
    )
  }
}
