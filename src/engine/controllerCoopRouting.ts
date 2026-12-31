import { buttonMasks, controls, players, type Button, type Control, type ControllerState, type ControlTarget, type Player, type Target } from '../types/controllerCoop.js'

export const neutral: ControllerState = {
  wButtons: 0, bLeftTrigger: 0, bRightTrigger: 0,
  sThumbLX: 0, sThumbLY: 0, sThumbRX: 0, sThumbRY: 0,
}

export function pressed(state: ControllerState, key: Control): boolean {
  if (key === 'LT') return state.bLeftTrigger > 32
  if (key === 'RT') return state.bRightTrigger > 32
  return Boolean(state.wButtons & buttonMasks[key])
}

// XInput reserves the upper bits of this internal mask for analog trigger presses.
const controlMasks: Record<Control, number> = { ...buttonMasks, LT: 0x10000, RT: 0x20000 }

export function heldMask(input: ControllerState): number {
  let mask = input.wButtons
  if (pressed(input, 'LT')) mask |= controlMasks.LT
  if (pressed(input, 'RT')) mask |= controlMasks.RT
  return mask
}

export function nextTarget(target: ControlTarget): ControlTarget {
  if (target === 'both') return 'A'
  return target === 'A' ? 'B' : 'both'
}

export function resolveTargets(target: Target, current: ControlTarget): Player[] {
  const selected = target === 'current' ? current : target
  return selected === 'both' ? [...players] : [selected]
}

export function stickActive(x: number, y: number): boolean {
  return Math.hypot(x, y) >= 4000
}

export function routeInput(input: ControllerState, target: ControlTarget, consumed: number, identifying?: Player) {
  const report = (player: Player): ControllerState => {
    if (identifying) return identifying === player ? { ...input } : { ...neutral }
    if (target !== 'both' && target !== player) return { ...neutral }
    const output = { ...input, wButtons: input.wButtons & ~consumed }
    if (consumed & controlMasks.LT) output.bLeftTrigger = 0
    if (consumed & controlMasks.RT) output.bRightTrigger = 0
    if (target !== 'both') return output
    const correctingB = player === 'B' && stickActive(input.sThumbRX, input.sThumbRY)
    return {
      ...output,
      sThumbLX: correctingB ? input.sThumbRX : input.sThumbLX,
      sThumbLY: correctingB ? input.sThumbRY : input.sThumbLY,
      sThumbRX: 0,
      sThumbRY: 0,
    }
  }
  return { A: report('A'), B: report('B') }
}

export function readEdges(input: ControllerState, previous: ControllerState, switchKey: Button | undefined, consumed: number) {
  const mask = switchKey ? buttonMasks[switchKey] : 0
  const held = heldMask(input)
  const newlyPressed = held & ~heldMask(previous)
  const blocked = (consumed | mask) & held
  const triggers = controls.filter(key => controlMasks[key] & newlyPressed & ~blocked)
  return { switched: Boolean(newlyPressed & mask), blocked, triggers, newlyPressed }
}

export function combineOutput(manual: ControllerState, held: Control[]): ControllerState {
  const output = { ...manual }
  for (const key of held) {
    if (key === 'LT') output.bLeftTrigger = 255
    else if (key === 'RT') output.bRightTrigger = 255
    else output.wButtons |= buttonMasks[key]
  }
  return output
}

export function sameReport(a: ControllerState, b: ControllerState): boolean {
  return a.wButtons === b.wButtons && a.bLeftTrigger === b.bLeftTrigger && a.bRightTrigger === b.bRightTrigger
    && a.sThumbLX === b.sThumbLX && a.sThumbLY === b.sThumbLY && a.sThumbRX === b.sThumbRX && a.sThumbRY === b.sThumbRY
}
