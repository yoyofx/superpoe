import { prepareLandmarkRules } from '../../../electron/gameRadarLandmarks'
import { GameRadarDiagnostics } from '../../../electron/gameRadarDiagnostics'
import { defaultGameRadarIconLayers, gameRadarIconStyles } from '../../../src/types/gameRadarIcons'
import { setCullOffset } from './platform'
export { supplyRules } from './platform'
import { GameRadarMemory } from '../../../electron/gameRadarMemory'
import { gameStatesRva, gameCullRva } from '../../../electron/gameRadarImage'
import type { GameRadarStatus } from '../../../src/types/gameRadar'

Object.assign(globalThis, {
  performance: { now: Date.now }, console: { warn: (message: string) => logWarning(message) },
  AbortController: class { signal = { aborted: false }; abort() { this.signal.aborted = true } },
})
declare function logWarning(message: string): void
const diagnostics = new GameRadarDiagnostics('NSH')
diagnostics.beginSession()
const memory = new GameRadarMemory(diagnostics)
void prepareLandmarkRules()
export function locate(image: ArrayBuffer) {
  const bytes = new Uint8Array(image)
  const slot = gameStatesRva(bytes)
  if (slot) setCullOffset(gameCullRva(bytes))
  return slot ?? 0
}
let geometry: unknown
export function sample(width: number, height: number, options: string) {
  const { routeMode, routeTarget, multiRoute, showOutline, iconLayers = defaultGameRadarIconLayers }: GameRadarStatus = JSON.parse(options)
  const frame = memory.readFrame(1, width, height, routeMode, routeTarget, multiRoute, showOutline, iconLayers)
  const next = frame.outline?.geometry
  const outline = frame.outline && { ...frame.outline, geometry: next === geometry ? undefined : next }
  geometry = next
  const icons = frame.icons.map(({ x, y, kind }) => ({ x, y, ...gameRadarIconStyles[kind] }))
  const log = diagnostics.drainEntries()
  return JSON.stringify({ ...frame, icons, log, outline, status: memory.readStatus, targets: memory.routeTargets })
}
