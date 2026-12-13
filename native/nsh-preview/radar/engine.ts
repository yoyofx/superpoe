import { GameRadarMemory } from '../../../electron/gameRadarMemory'
import { gameStatesRva } from '../../../electron/gameRadarImage'
import type { GameRadarStatus } from '../../../src/types/gameRadar'

Object.assign(globalThis, {
  performance: { now: Date.now }, console: { warn: (message: string) => logWarning(message) },
  AbortController: class { signal = { aborted: false }; abort() { this.signal.aborted = true } },
})
declare function logWarning(message: string): void
const memory = new GameRadarMemory()
export function locate(image: ArrayBuffer) { return gameStatesRva(new Uint8Array(image)) ?? 0 }
let geometry: unknown
export function sample(width: number, height: number, options: string) {
  const { routeMode, routeTarget, multiRoute, showOutline }: GameRadarStatus = JSON.parse(options)
  const frame = memory.readFrame(1, width, height, routeMode, routeTarget, multiRoute, showOutline)
  const next = frame.outline?.geometry
  const outline = frame.outline && { ...frame.outline, geometry: next === geometry ? undefined : next }
  geometry = next
  return JSON.stringify({ ...frame, outline, status: memory.readStatus, targets: memory.routeTargets })
}
