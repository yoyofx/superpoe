export type TimerFaceSize = { width: number; height: number }

export const mapFaceDefaultSize: TimerFaceSize = { width: 152, height: 152 }
export const timerPanelDefaultSize: TimerFaceSize = { width: 385, height: 266 }

export function formatMapFaceElapsed(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const remaining = total % 60
  return (hours ? [hours, minutes, remaining] : [minutes, remaining])
    .map(part => String(part).padStart(2, '0')).join(':')
}

export function mapFaceDiameter(size: TimerFaceSize) {
  return Math.max(48, Math.min(size.width - 64, size.height - 44))
}

export function resizeMapFace(size: TimerFaceSize, delta: number): TimerFaceSize {
  const side = Math.max(128, Math.min(400, Math.min(size.width, size.height) + delta))
  return { width: side, height: side }
}

export function isMapFaceSize({ width, height }: TimerFaceSize) {
  // The dial resizes as a square. Restored dimensions can be fractional screen points.
  return Math.abs(width - height) < 1 && Math.max(width, height) <= 400.5
}
