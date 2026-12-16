import { describe, expect, it } from 'vitest'
import { marketEnhancementWindowBounds } from '../../electron/marketWindowBounds.js'

describe('market enhancement window bounds', () => {
  it('centers the window horizontally at 85 percent and covers the full display height', () => {
    expect(marketEnhancementWindowBounds({ x: 0, y: 0, width: 1920, height: 1080 })).toEqual({
      x: 144,
      y: 0,
      width: 1632,
      height: 1080,
    })
  })

  it('preserves the coordinate offset of a secondary display', () => {
    expect(marketEnhancementWindowBounds({ x: 1920, y: 120, width: 1600, height: 900 })).toEqual({
      x: 2040,
      y: 120,
      width: 1360,
      height: 900,
    })
  })

  it('clamps the width scale and keeps the full display height', () => {
    const display = { x: 0, y: 0, width: 2000, height: 1000 }
    expect(marketEnhancementWindowBounds(display, 0.5)).toMatchObject({ width: 1500, height: 1000 })
    expect(marketEnhancementWindowBounds(display, 0.95)).toMatchObject({
      x: 50,
      y: 0,
      width: 1900,
      height: 1000,
    })
  })
})
