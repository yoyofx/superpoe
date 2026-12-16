import { describe, expect, it } from 'vitest'
import { borderlessWindowStyle, restoredWindowStyle } from '../../electron/mainWindowFrame.js'

const WS_OVERLAPPEDWINDOW = 0x00cf0000
const WS_POPUP = 0x80000000
const WS_MAXIMIZE = 0x01000000
const normalWindowStyle = 0x16cf0000

describe('main window frame styles', () => {
  it('removes the native title bar and frame while keeping the window visible', () => {
    const borderless = borderlessWindowStyle(normalWindowStyle)

    expect(borderless & WS_OVERLAPPEDWINDOW).toBe(0)
    expect((borderless & WS_POPUP) >>> 0).toBe(WS_POPUP)
    expect(borderless & 0x10000000).toBe(0x10000000)
  })

  it('restores the original frame and preserves the current maximized state', () => {
    const borderless = borderlessWindowStyle(normalWindowStyle)
    expect(restoredWindowStyle(borderless, normalWindowStyle)).toBe(normalWindowStyle)

    const maximizedBorderless = borderless | WS_MAXIMIZE
    expect(restoredWindowStyle(maximizedBorderless, normalWindowStyle)).toBe(normalWindowStyle | WS_MAXIMIZE)
  })
})
