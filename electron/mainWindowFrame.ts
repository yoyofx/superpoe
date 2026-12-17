import koffi from 'koffi'
import type { BrowserWindow } from 'electron'

const GWL_STYLE = -16
const WS_OVERLAPPEDWINDOW = 0x00cf0000
const WS_POPUP = 0x80000000
const WS_MAXIMIZE = 0x01000000
const WS_MINIMIZE = 0x20000000
const WINDOW_STATE_STYLE = WS_MAXIMIZE | WS_MINIMIZE
const SWP_NOSIZE = 0x0001
const SWP_NOMOVE = 0x0002
const SWP_NOZORDER = 0x0004
const SWP_NOACTIVATE = 0x0010
const SWP_FRAMECHANGED = 0x0020

type NativeWindowFrameApi = {
  getStyle: (handle: number | bigint) => number
  setStyle: (handle: number | bigint, style: number) => void
  refreshFrame: (handle: number | bigint) => void
}

let nativeApi: NativeWindowFrameApi | null | undefined

export function borderlessWindowStyle(style: number): number {
  const current = style >>> 0
  return ((current & ~WS_OVERLAPPEDWINDOW) | WS_POPUP) >>> 0
}

export function restoredWindowStyle(style: number, originalStyle: number): number {
  const current = style >>> 0
  const frame = originalStyle & WS_OVERLAPPEDWINDOW
  return ((current & ~(WS_POPUP | WS_OVERLAPPEDWINDOW | WINDOW_STATE_STYLE)) | frame | (current & WINDOW_STATE_STYLE)) >>> 0
}

function nativeWindowHandle(window: BrowserWindow): number | bigint {
  const handle = window.getNativeWindowHandle()
  return handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()
}

function loadNativeWindowFrameApi(): NativeWindowFrameApi | null {
  if (nativeApi !== undefined) return nativeApi
  if (process.platform !== 'win32') {
    nativeApi = null
    return null
  }
  try {
    const user32 = koffi.load('user32.dll')
    const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(uintptr_t, int)')
    const SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(uintptr_t, int, intptr_t)')
    const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t, intptr_t, int, int, int, int, uint32_t)')
    nativeApi = {
      getStyle: handle => Number(GetWindowLongPtrW(handle, GWL_STYLE)) >>> 0,
      setStyle: (handle, style) => {
        SetWindowLongPtrW(handle, GWL_STYLE, style)
      },
      refreshFrame: handle => {
        SetWindowPos(handle, 0, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED)
      },
    }
  } catch (error) {
    nativeApi = null
    console.warn('[Window] Native window frame controls are unavailable', error)
  }
  return nativeApi
}

export class MainWindowFrameController {
  private originalStyle?: number
  private borderless = false

  constructor(private readonly window: BrowserWindow) {}

  get isBorderless(): boolean {
    return this.borderless
  }

  setBorderless(enabled: boolean): boolean {
    if (this.borderless === enabled) return this.borderless
    if (process.platform !== 'win32' || this.window.isDestroyed()) return this.borderless
    const api = loadNativeWindowFrameApi()
    if (!api) return this.borderless
    try {
      const handle = nativeWindowHandle(this.window)
      const current = api.getStyle(handle)
      if (enabled) {
        this.originalStyle = current
        api.setStyle(handle, borderlessWindowStyle(current))
        api.refreshFrame(handle)
        this.borderless = true
      } else {
        const original = this.originalStyle ?? ((current & ~WS_POPUP) | WS_OVERLAPPEDWINDOW)
        api.setStyle(handle, restoredWindowStyle(current, original))
        api.refreshFrame(handle)
        this.originalStyle = undefined
        this.borderless = false
      }
    } catch (error) {
      console.warn('[Window] Could not change the main window frame', error)
    }
    return this.borderless
  }
}
