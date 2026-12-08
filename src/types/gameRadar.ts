export type GameRadarFailure = 'process-access' | 'game-version' | 'game-read' | 'overlay'
export const gameRadarRouteModes = ['off', 'walk'] as const
export type GameRadarRouteMode = typeof gameRadarRouteModes[number]
export const gameRadarRouteLimit = 8
export type GameRadarTarget = { id: string; label: string; kind: 'exit' | 'reward' | 'checkpoint' }

export type GameRadarConnection =
  | { enabled: false; phase: 'off' }
  | { enabled: true; phase: 'waiting-game' | 'waiting-focus' | 'connecting' | 'connected' }
  | { enabled: true; phase: 'failed'; reason: Exclude<GameRadarFailure, 'overlay'> }
  | { enabled: false; phase: 'failed'; reason: 'overlay' }

export type GameRadarStatus = GameRadarConnection & {
  overlaysEnabled: boolean
  multiRoute: boolean
  routeMode: GameRadarRouteMode
  routeTarget: string
  routeTargets: GameRadarTarget[]
}
