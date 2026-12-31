export const players = ['A', 'B'] as const
export type Player = typeof players[number]
export type ControlTarget = Player | 'both'
export type Target = ControlTarget | 'current'

export const buttonMasks = {
  A: 0x1000, B: 0x2000, X: 0x4000, Y: 0x8000, LB: 0x0100, RB: 0x0200,
  '↑': 0x0001, '↓': 0x0002, '←': 0x0004, '→': 0x0008,
  L3: 0x0040, R3: 0x0080, View: 0x0020, Menu: 0x0010,
}
export type Button = keyof typeof buttonMasks
export const buttons = Object.keys(buttonMasks) as Button[]
export const controls = [...buttons, 'LT', 'RT'] as const
export type Control = typeof controls[number]

export interface ControllerState {
  wButtons: number
  bLeftTrigger: number
  bRightTrigger: number
  sThumbLX: number
  sThumbLY: number
  sThumbRX: number
  sThumbRY: number
}

export const controllerCodes: Record<Control, string> = {
  A: 'button:a', B: 'button:b', X: 'button:x', Y: 'button:y', LB: 'button:lb', RB: 'button:rb',
  View: 'button:back', Menu: 'button:start', L3: 'button:left-thumb', R3: 'button:right-thumb',
  '↑': 'dpad:up', '↓': 'dpad:down', '←': 'dpad:left', '→': 'dpad:right', LT: 'trigger:lt', RT: 'trigger:rt',
}

export function controlForCode(code: string) {
  return controls.find(key => controllerCodes[key] === code)
}

export const maxCoopSteps = 500

export type ControllerMode = 'single' | 'coop'

export interface CoopMacro {
  execution?: { mode: 'count' | 'continuous'; count: number }
  id: string
  name: string
  enabled: boolean
  trigger: Control
  target: Target
  steps: { key: Control; waitMs: number }[]
}

export interface CoopRecording {
  steps: CoopMacro['steps']
  message?: string
}

export interface CoopSettings {
  switchKey: Button
  macros: CoopMacro[]
}

export interface CoopDevice {
  status: 'off' | 'connecting' | 'connected' | 'disconnected'
  slot?: number
  gameName?: string
  output: ControllerState
  macroActive: boolean
  error?: string
}

export interface ControllerProfile {
  macros: CoopMacro[]
  gameOnly: boolean
  globalEnabled: boolean
}

export interface ControllerSettings {
  single: ControllerProfile
  coop: ControllerProfile & CoopSettings
}

export interface CoopState {
  profiles: ControllerSettings
  mode: ControllerMode
  migrationWarning?: string
  paused: boolean
  sequence: number
  enabled: boolean
  starting: boolean
  source?: number
  sources: number[]
  input: ControllerState
  consumed: number
  target: ControlTarget
  identifying?: Player
  devices: Record<Player, CoopDevice>
  running: { id: string; targets: Player[] }[]
  recording?: CoopRecording
  error?: string
  driverMissing: boolean
}

export type CoopCommand =
  | { type: 'enable'; enabled: boolean; mode?: ControllerMode }
  | { type: 'options'; mode: ControllerMode; gameOnly?: boolean; globalEnabled?: boolean }
  | { type: 'source'; slot: number }
  | { type: 'cycleTarget' }
  | { type: 'target'; target: ControlTarget }
  | { type: 'switchKey'; key: Button }
  | { type: 'reconnect' | 'identify'; player: Player }
  | { type: 'confirm'; name: string }
  | { type: 'cancel' | 'stopAll' }
  | { type: 'save'; macro: CoopMacro; mode?: ControllerMode }
  | { type: 'delete' | 'start' | 'stop'; id: string; mode?: ControllerMode }

export interface CoopBridge {
  getState(): Promise<CoopState>
  installVirtualGamepadDriver(): Promise<void>
  captureTrigger(mode: ControllerMode): Promise<Control | null>
  recordSteps(mode: ControllerMode, trigger?: Control): Promise<CoopRecording>
  cancelCapture(): Promise<void>
  command(command: CoopCommand): Promise<CoopState>
  onStateChanged(callback: (state: CoopState) => void): () => void
}
