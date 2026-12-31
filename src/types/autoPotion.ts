export type PotionDevice = 'keyboard' | 'controller'

export interface AutoPotionBinding {
  device: PotionDevice
  code: string
  label: string
}

export interface AutoPotionResourceConfig {
  thresholdPercent: number
  binding: AutoPotionBinding | null
  cooldownMs: number
}

export interface AutoPotionConfig {
  enabled: boolean
  life: AutoPotionResourceConfig
  mana: AutoPotionResourceConfig
}

export type AutoPotionResourceKey = 'life' | 'mana'

export interface PlayerResourceValue {
  current: number
  maximum: number
  percent: number
}

export interface PlayerResourceSnapshot {
  life: PlayerResourceValue
  mana: PlayerResourceValue
  updatedAt: number
}

export type AutoPotionConnectionStatus =
  | 'disabled'
  | 'waiting-game'
  | 'connecting'
  | 'waiting-player'
  | 'connected'
  | 'process-access'
  | 'game-version'

export interface AutoPotionState {
  config: AutoPotionConfig
  status: AutoPotionConnectionStatus
  message: string
  snapshot: PlayerResourceSnapshot | null
  lastTriggered: { life?: number; mana?: number }
}
