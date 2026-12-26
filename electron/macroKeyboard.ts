import koffi from 'koffi'

export interface KeyboardInputEvent {
  device: 'keyboard'
  code: string
  label: string
}

const VK_NAMES: Record<number, string> = {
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
  return Number.isInteger(value) && value >= 8 && value < 255 && code === keyboardCode(value) ? value : null
}

const RECORDABLE_KEYS = Array.from({ length: 247 }, (_, i) => i + 8)
  .filter(key => key < 160 || key > 165) // Shift, Ctrl and Alt already include both sides.

export class KeyboardInputSource {
  private readonly user32 = koffi.load('user32.dll')
  private readonly getAsyncKeyState = this.user32.func('__stdcall', 'GetAsyncKeyState', 'int16_t', ['int32_t'])
  private timer?: NodeJS.Timeout
  private previous = new Uint8Array(256)
  private keys?: number[]
  private inputRevision = 0

  constructor(private readonly onPress: (event: KeyboardInputEvent) => void, private readonly intervalMs = 16) {}

  start(codes?: readonly string[]): void {
    this.inputRevision += 1
    const wasCapturing = this.timer && !this.keys
    const keys = codes?.map(parseKeyboardCode).filter((key): key is number => key != null)
    this.keys = keys ? [...new Set(keys)] : undefined
    if (wasCapturing && this.keys) for (const key of this.keys) this.previous[key] = 1
    if (this.keys) {
      const selected = new Set(this.keys)
      for (let key = 7; key < 256; key += 1) if (!selected.has(key)) this.previous[key] = 0
    }
    if (this.timer) return
    this.timer = setInterval(() => this.poll(), this.intervalMs)
    this.timer.unref()
  }

  stop(): void {
    this.inputRevision += 1
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.previous.fill(0)
  }

  suppress(code: string): void {
    const key = parseKeyboardCode(code)
    if (key != null) this.previous[key] = 1
  }

  private poll(): void {
    // VK_LBUTTON through VK_XBUTTON2 are mouse buttons, which are outside the macro input scope.
    const revision = this.inputRevision
    const keys = this.keys ?? RECORDABLE_KEYS
    for (const virtualKey of keys) {
      const pressed = (Number(this.getAsyncKeyState(virtualKey)) & 0x8000) !== 0
      const wasPressed = this.previous[virtualKey] === 1
      this.previous[virtualKey] = pressed ? 1 : 0
      if (pressed && !wasPressed) {
        this.onPress({ device: 'keyboard', code: keyboardCode(virtualKey), label: keyboardKeyLabel(virtualKey) })
        if (this.inputRevision !== revision) return
      }
    }
  }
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

  tap(code: string): void {
    const virtualKey = parseKeyboardCode(code)
    if (virtualKey == null) throw new Error('Unsupported keyboard action: ' + code)
    const keyDown = keyboardInputBuffer(virtualKey, false)
    const keyUp = keyboardInputBuffer(virtualKey, true)
    const sent = this.sendInput(2, Buffer.concat([keyDown, keyUp]), 40)
    if (sent !== 2) {
      if (sent === 1) this.sendInput(1, keyUp, 40)
      throw new Error('SendInput failed for ' + code)
    }
  }
}
