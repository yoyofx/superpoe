import type { GameRadarIconLayers } from './gameRadarIcons.js'

export type GameRadarFailure = 'process-access' | 'game-version' | 'game-read' | 'overlay'
export const gameRadarRouteModes = ['off', 'walk'] as const
export type GameRadarRouteMode = typeof gameRadarRouteModes[number]
export const gameRadarRouteLimit = 8
export const defaultGameRadarMarkerScale = 100
export const gameRadarMarkerScale = { min: 75, max: 150, step: 5 } as const
export const defaultGameRadarOutlineOpacity = 35
export const gameRadarOutlineOpacity = { min: 5, max: 100, step: 5 } as const

export function isGameRadarMarkerScale(value: unknown): value is number {
  const { min, max, step } = gameRadarMarkerScale
  return typeof value === 'number' && value >= min && value <= max && (value - min) % step === 0
}
export function isGameRadarOutlineOpacity(value: unknown): value is number {
  const { min, max, step } = gameRadarOutlineOpacity
  return typeof value === 'number' && value >= min && value <= max && (value - min) % step === 0
}
export type GameRadarTarget = { id: string; label: string; kind: 'exit' | 'reward' | 'checkpoint' | 'boss' | 'stairs' | 'temple' | 'runestone'; estimated?: boolean }

export type GameRadarConnection =
  | { enabled: false; phase: 'off' }
  | { enabled: true; phase: 'waiting-game' | 'waiting-focus' | 'connecting' | 'connected' }
  | { enabled: true; phase: 'failed'; reason: Exclude<GameRadarFailure, 'overlay'> }
  | { enabled: false; phase: 'failed'; reason: 'overlay' }

export type GameRadarStatus = GameRadarConnection & {
  overlaysEnabled: boolean
  controllerCoopOverlayEnabled: boolean
  multiRoute: boolean
  showOutline: boolean
  outlineOpacity: number
  iconLayers: GameRadarIconLayers
  markerScale: number
  routeMode: GameRadarRouteMode
  routeTarget: string
  routeTargets: GameRadarTarget[]
}

export type GameRadarLogEntry = { time: string; level: 'INFO' | 'WARN' | 'ERROR'; event: string; data?: unknown }
export type GameRadarLog = {
  process?: { pid: number; name?: string }
  entries: readonly GameRadarLogEntry[]
}
