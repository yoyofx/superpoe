export type MacroInputMode = 'keyboard' | 'controller'
export type MacroDevice = MacroInputMode
export type MacroExecutionMode = 'count' | 'continuous'

export interface MacroTrigger {
  device: MacroDevice
  code: string
  label: string
}

export interface MacroAction {
  device: MacroDevice
  code: string
  label: string
  type: 'click'
}

export interface MacroStep {
  id: string
  action: MacroAction
  waitAfterMs: number
}

export interface MacroExecution {
  mode: MacroExecutionMode
  count: number
}

export interface MacroDefinition {
  id: string
  name: string
  enabled: boolean
  inputMode: MacroInputMode
  trigger: MacroTrigger | null
  execution: MacroExecution
  steps: MacroStep[]
}

export interface VirtualGamepadStatus {
  enabled?: boolean
  supported: boolean
  driver: 'vigembus' | 'none'
  available: boolean
  connected: boolean
  xInputIndex?: number
  message: string
}

export interface MacroInputFeedback {
  device: MacroDevice
  code: string
  label: string
  timestamp: number
}

export interface MacroState {
  version: 1
  globalEnabled: boolean
  gameOnly: boolean
  macros: MacroDefinition[]
  virtualGamepad: VirtualGamepadStatus
  capture: { mode: MacroInputMode } | null
  recording: { mode: MacroInputMode; macroId: string; steps: MacroStep[] } | null
  runningMacroIds: string[]
  pausedMacroIds: string[]
  lastInput: MacroInputFeedback | null
}
