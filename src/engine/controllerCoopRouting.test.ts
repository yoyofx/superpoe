import { describe, expect, it } from 'vitest'
import { buttonMasks } from '../types/controllerCoop.js'
import { combineOutput, neutral, readEdges, routeInput } from './controllerCoopRouting.js'

const input = {
  ...neutral, sThumbLX: -32768, sThumbLY: 123, sThumbRX: 32767, sThumbRY: -432,
  wButtons: buttonMasks.X | buttonMasks.L3 | buttonMasks.View, bLeftTrigger: 128,
}

describe('手柄双开映射', () => {
  it('同时推动两根摇杆时，右摇杆单独修正 B 的走位', () => {
    const both = routeInput(input, 'both', 0)
    expect(both.A).toEqual({ ...input, sThumbRX: 0, sThumbRY: 0 })
    expect(both.B).toEqual({ ...both.A, sThumbLX: 32767, sThumbLY: -432 })
  })

  it('同时控制时，右摇杆在死区内则两台手柄同步左摇杆', () => {
    const both = routeInput({ ...input, sThumbRX: 462, sThumbRY: -351 }, 'both', 0)
    expect(both.A).toEqual({ ...input, sThumbRX: 0, sThumbRY: 0 })
    expect(both.B).toEqual(both.A)
  })

  it('右摇杆越过径向死区时只驱动 B，左摇杆保持居中', () => {
    const both = routeInput({ ...neutral, sThumbRX: 2400, sThumbRY: -3200 }, 'both', 0)
    expect(both.A).toEqual(neutral)
    expect(both.B).toEqual({ ...neutral, sThumbLX: 2400, sThumbLY: -3200 })
  })

  it('单控时左右摇杆和按键都跟随当前目标，另一台回中', () => {
    const selected = { ...input, wButtons: buttonMasks.X | buttonMasks.L3 }
    expect(routeInput(input, 'A', buttonMasks.View)).toEqual({ A: selected, B: neutral })
    expect(routeInput(input, 'B', buttonMasks.View)).toEqual({ A: neutral, B: selected })
  })

  it('只推右摇杆时，双控只移动 B 的左摇杆，单控只移动选中手柄的右摇杆', () => {
    const right = { ...neutral, sThumbRX: 12000, sThumbRY: -8000 }
    const correction = { ...neutral, sThumbLX: 12000, sThumbLY: -8000 }
    expect(routeInput(right, 'both', 0)).toEqual({ A: neutral, B: correction })
    expect(routeInput(right, 'A', 0)).toEqual({ A: right, B: neutral })
    expect(routeInput(right, 'B', 0)).toEqual({ A: neutral, B: right })
  })

  it('切换键长按只切一次，重绑后仍消费旧按键到松开为止', () => {
    const edge = readEdges(input, neutral, 'View', 0)
    expect(edge.switched).toBe(true)
    expect(edge.triggers).toEqual(['X', 'L3', 'LT'])
    expect(readEdges(input, input, 'View', edge.blocked).switched).toBe(false)
    expect(readEdges(input, input, 'Menu', edge.blocked).blocked).toBe(buttonMasks.View)
    expect(readEdges(neutral, input, 'Menu', edge.blocked).blocked).toBe(0)
    expect(readEdges(input, neutral, 'View', 0).triggers).not.toContain('View')
  })

  it('核对时完整直通，另一台归零', () => {
    expect(routeInput(input, 'both', 0, 'A')).toEqual({ A: input, B: neutral })
    expect(routeInput(input, 'both', 0, 'B')).toEqual({ A: neutral, B: input })
  })

  it('宏叠加保留手动输入和模拟压力', () => {
    expect(combineOutput(input, ['LT', 'B', 'X'])).toEqual({ ...input, wButtons: input.wButtons | buttonMasks.B, bLeftTrigger: 255 })
    expect(combineOutput(input, ['B'])).toEqual({ ...input, wButtons: input.wButtons | buttonMasks.B })
  })
})
