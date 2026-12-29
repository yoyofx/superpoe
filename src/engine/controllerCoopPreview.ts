// Interface preview only. These samples never reach XInput, ViGEm or the macro service.
export type Player = 'A' | 'B'
export type Mode = 'both' | 'switch'
export type Target = Player | 'current' | 'both'
export type Scenario = 'idle' | 'sticks' | 'keys' | 'switch'
export type Stick = readonly [number, number]
export type PadInput = { ls: Stick; rs: Stick; lt: number; rt: number; keys: readonly string[] }
export type DemoMacro = { id: number; name: string; trigger: string; target: Target; steps: string; enabled: boolean }

export const players = ['A', 'B'] as const
export const keys = ['A', 'B', 'X', 'Y', 'LB', 'RB', '↑', '↓', '←', '→', 'L3', 'R3', 'View', 'Menu']
export const center: Stick = [0, 0]
const idle: PadInput = { ls: center, rs: center, lt: 0, rt: 0, keys: [] }
const moving: PadInput = { ...idle, ls: [-0.58, 0.68], rs: [0.72, 0.32] }
const pressing: PadInput = { ...idle, lt: 42, rt: 76, keys: ['X', 'RB', '↑'] }
export const demoNames = { A: 'Xbox Controller #2', B: 'Xbox Controller #3' }
export const sampleMacros: DemoMacro[] = [
  { id: 1, name: '技能连按', trigger: 'Y', target: 'A', steps: 'X → 等待 120 ms → Y', enabled: true },
  { id: 2, name: '双人交互', trigger: 'LB', target: 'both', steps: 'A → 等待 180 ms → A', enabled: false },
]

export function routeCoopPreview(state: {
  enabled: boolean; source: boolean; scenario: Scenario; mode: Mode; target: Player; switchKey: string
  passthrough?: Player; reconnecting: readonly Player[]
}) {
  const { enabled, source, scenario, mode, target, switchKey, passthrough, reconnecting } = state
  const input = !source ? idle : scenario === 'sticks' ? moving : scenario === 'keys' ? pressing
    : scenario === 'switch' ? { ...idle, keys: [switchKey] } : idle
  const regularKeys = mode === 'switch' && input.keys.includes(switchKey) ? input.keys.filter(key => key !== switchKey) : input.keys
  const activeTargets = mode === 'both' ? players : [target]
  const buttonsActive = enabled && !passthrough && Boolean(regularKeys.length || input.lt || input.rt)
    && activeTargets.some(player => !reconnecting.includes(player))
  function outputFor(player: Player): PadInput {
    if (!enabled || reconnecting.includes(player)) return idle
    if (passthrough) return passthrough === player ? input : idle
    const getsKeys = activeTargets.includes(player)
    return {
      ls: player === 'A' ? input.ls : input.rs,
      rs: center,
      lt: getsKeys ? input.lt : 0,
      rt: getsKeys ? input.rt : 0,
      keys: getsKeys ? regularKeys : [],
    }
  }
  return { input, buttonsActive, activeTargets, outputFor, ready: enabled && source && reconnecting.length === 0 }
}
