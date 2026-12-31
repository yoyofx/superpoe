import koffi from 'koffi'

export interface KeyboardInputEvent {
  device: 'keyboard' | 'mouse'
  code: string
  label: string
}

const VK_NAMES: Record<number, string> = {
  1: '左键', 2: '右键', 4: '中键', 5: '侧键 1', 6: '侧键 2',
  8: 'Backspace',
  9: 'Tab',
  13: 'Enter',
  16: 'Shift',
  17: 'Ctrl',
  18: 'Alt',
  19: 'Pause',
  20: 'Caps Lock',
  27: 'Esc',
  32: 'Space',
  33: 'Page Up',
  34: 'Page Down',
  35: 'End',
  36: 'Home',
  37: 'Left',
  38: 'Up',
  39: 'Right',
  40: 'Down',
  45: 'Insert',
  46: 'Delete',
  91: 'Left Win',
  92: 'Right Win',
  93: 'Menu',
  144: 'Num Lock',
  145: 'Scroll Lock',
  186: ';',
  187: '=',
  188: ',',
  189: '-',
  190: '.',
  191: '/',
  192: String.fromCharCode(96),
  219: '[',
  220: '\\',
  221: ']',
  222: "'",
}

export function keyboardKeyLabel(virtualKey: number): string {
  if (virtualKey >= 0x41 && virtualKey <= 0x5a) return String.fromCharCode(virtualKey)
  if (virtualKey >= 0x30 && virtualKey <= 0x39) return String.fromCharCode(virtualKey)
  if (virtualKey >= 0x70 && virtualKey <= 0x7b) return 'F' + (virtualKey - 0x6f)
  return VK_NAMES[virtualKey] || 'VK ' + virtualKey
}

export function keyboardCode(virtualKey: number): string {
  return 'vk:' + virtualKey
}

export function parseKeyboardCode(code: string): number | null {
  const match = /^vk:(\d+)$/.exec(code)
  if (!match) return null
  const value = Number(match[1])
  return Number.isInteger(value) && value >= 1 && value <= 255 ? value : null
}

const mouseFlags: Record<number, number> = { 1: 0x02, 2: 0x08, 4: 0x20, 5: 0x80, 6: 0x80 }

export function isMouseKey(vk: number) {
  return Object.prototype.hasOwnProperty.call(mouseFlags, vk)
}

export function mouseButton(message: number, data: number) {
  switch (message) {
    case 0x201: return 1
    case 0x204: return 2
    case 0x207: return 4
    case 0x20b: return data >>> 16 === 1 ? 5 : 6
    default: return undefined
  }
}

const Hook = koffi.proto('intptr_t __stdcall SuperPoeInputHook(int32_t, uintptr_t, void *)')

export class KeyboardInputSource {
  private readonly user32 = koffi.load('user32.dll')
  private readonly install = this.user32.func('__stdcall', 'SetWindowsHookExW', 'void *', ['int32_t', koffi.pointer(Hook), 'void *', 'uint32_t'])
  private readonly uninstall = this.user32.func('bool __stdcall UnhookWindowsHookEx(void *)')
  private readonly next = this.user32.func('intptr_t __stdcall CallNextHookEx(void *, int32_t, uintptr_t, void *)')
  private readonly windowAt = this.user32.func('void * __stdcall WindowFromPoint(int64_t)')
  private readonly windowPid = this.user32.func('uint32_t __stdcall GetWindowThreadProcessId(void *, _Out_ uint32_t *)')
  private readonly hooks: { handle: unknown; callback: ReturnType<typeof koffi.register> }[] = []
  private readonly held = new Set<number>()
  private readonly queue: KeyboardInputEvent[] = []
  private timer?: NodeJS.Timeout

  constructor(private readonly onPress: (event: KeyboardInputEvent) => void) {}

  start(): void {
    if (this.timer) return
    try {
      this.listen(13, false)
      this.listen(14, true)
    } catch (error) {
      this.stop()
      throw error
    }
    this.timer = setInterval(() => {
      for (const event of this.queue.splice(0)) this.onPress(event)
    }, 8)
    this.timer.unref()
  }

  private listen(id: number, mouse: boolean) {
    const callback = koffi.register((code: number, message: number, pointer: unknown) => {
      if (code === 0) {
        if (mouse) this.mouse(message, pointer)
        else this.keyboard(message, pointer)
      }
      return this.next(null, code, message, pointer)
    }, koffi.pointer(Hook))
    const handle = this.install(id, callback, null, 0)
    if (!handle) {
      koffi.unregister(callback)
      throw new Error('键鼠监听启动失败')
    }
    this.hooks.push({ handle, callback })
  }

  private keyboard(message: number, pointer: unknown) {
    if (koffi.decode(pointer, 8, 'uint32_t') & 0x10) return
    const vk = koffi.decode(pointer, 'uint32_t')
    if (message === 0x101 || message === 0x105) this.held.delete(vk)
    else if ((message === 0x100 || message === 0x104) && !this.held.has(vk)) {
      this.held.add(vk)
      this.queue.push({ device: 'keyboard', code: keyboardCode(vk), label: keyboardKeyLabel(vk) })
    }
  }

  private mouse(message: number, pointer: unknown) {
    const vk = mouseButton(message, koffi.decode(pointer, 8, 'uint32_t'))
    if (!vk || (koffi.decode(pointer, 12, 'uint32_t') & 1)) return
    // Ignore clicks on the app, including recording controls and dialog buttons.
    const window = this.windowAt(koffi.decode(pointer, 'int64_t'))
    const pid = [0]
    if (window) this.windowPid(window, pid)
    if (pid[0] !== process.pid) this.queue.push({ device: 'mouse', code: keyboardCode(vk), label: keyboardKeyLabel(vk) })
  }

  stop(): void {
    clearInterval(this.timer)
    this.timer = undefined
    this.held.clear()
    this.queue.length = 0
    for (const { handle, callback } of this.hooks.splice(0)) {
      if (this.uninstall(handle)) koffi.unregister(callback)
    }
  }
}

export function mouseInputBuffer(vk: number, up: boolean): Buffer {
  const input = Buffer.alloc(40)
  if (vk === 5 || vk === 6) input.writeUInt32LE(vk - 4, 16)
  input.writeUInt32LE(mouseFlags[vk] << Number(up), 20)
  return input
}

function keyboardInputBuffer(virtualKey: number, keyUp: boolean): Buffer {
  const input = Buffer.alloc(40)
  input.writeUInt32LE(1, 0)
  input.writeUInt16LE(virtualKey, 8)
  input.writeUInt32LE(keyUp ? 0x0002 : 0, 12)
  return input
}

export class KeyboardOutput {
  private readonly user32 = koffi.load('user32.dll')
  private readonly sendInput = this.user32.func('__stdcall', 'SendInput', 'uint32_t', ['uint32_t', 'void *', 'int32_t'])

  tap(code: string, device: KeyboardInputEvent['device']): void {
    const virtualKey = parseKeyboardCode(code)
    if (virtualKey == null) throw new Error('Unsupported keyboard action: ' + code)
    if (isMouseKey(virtualKey) !== (device === 'mouse')) throw new Error('键鼠设备与按键不匹配')
    const encode = device === 'mouse' ? mouseInputBuffer : keyboardInputBuffer
    const click = Buffer.concat([encode(virtualKey, false), encode(virtualKey, true)])
    const sent = this.sendInput(2, click, 40)
    if (sent !== 2) {
      if (sent === 1) this.sendInput(1, encode(virtualKey, true), 40)
      throw new Error('SendInput failed for ' + code)
    }
  }
}
