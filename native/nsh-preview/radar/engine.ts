import { prepareLandmarkRules } from '../../../electron/gameRadarLandmarks'
import { GameRadarDiagnostics } from '../../../electron/gameRadarDiagnostics'
import { defaultGameRadarIconLayers, gameRadarIconStyles } from '../../../src/types/gameRadarIcons'
import { setCullOffset } from './platform'
import { Poe2MemoryCoordinator } from '../../../electron/poe2MemorySession.js'
import { PlayerResourceMemoryReader } from '../../../electron/playerResourceMemory'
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
const sharedMemory = new Poe2MemoryCoordinator()
// The Rust Reader owns this session until both consumers have stopped.
sharedMemory.acquire('nsh-reader')
void sharedMemory.connect(1)
const memory = new GameRadarMemory(diagnostics, sharedMemory)
const playerResources = new PlayerResourceMemoryReader(sharedMemory)
let radarEnabled = false
export function enableRadar() {
  if (radarEnabled) return
  radarEnabled = true
  void prepareLandmarkRules()
}
export function resources() {
  return JSON.stringify(playerResources.read() ?? null)
}
export function locate(image: ArrayBuffer) {
  const bytes = new Uint8Array(image)
  const slot = gameStatesRva(bytes)
  if (slot) setCullOffset(gameCullRva(bytes))
  return slot ?? 0
}
let geometry: unknown
export function sample(width: number, height: number, options: string) {
  enableRadar()
  const { routeMode, routeTarget, multiRoute, showOutline, iconLayers = defaultGameRadarIconLayers }: GameRadarStatus = JSON.parse(options)
  const frame = memory.readFrame(1, width, height, routeMode, routeTarget, multiRoute, showOutline, iconLayers)
  const next = frame.outline?.geometry
  const outline = frame.outline && { ...frame.outline, geometry: next === geometry ? undefined : next }
  geometry = next
  const icons = frame.icons.map(({ x, y, kind }) => ({ x, y, ...gameRadarIconStyles[kind] }))
  const log = diagnostics.drainEntries()
  return JSON.stringify({ ...frame, icons, log, outline, status: memory.readStatus, targets: memory.routeTargets })
}
