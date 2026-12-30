import assert from 'node:assert/strict'
import { formatMapFaceElapsed, isMapFaceSize, mapFaceDefaultSize, mapFaceDiameter, resizeMapFace, timerPanelDefaultSize } from '../ui/timerMapFace.ts'

assert.equal(formatMapFaceElapsed(0), '00:00')
assert.equal(formatMapFaceElapsed(59.9), '00:59')
assert.equal(formatMapFaceElapsed(60), '01:00')
assert.equal(formatMapFaceElapsed(3599), '59:59')
assert.equal(formatMapFaceElapsed(3600), '01:00:00')
assert.equal(formatMapFaceElapsed(-1), '00:00')
assert.equal(mapFaceDiameter(mapFaceDefaultSize), 88)
assert.equal(mapFaceDiameter({ width: 152, height: 80 }), 48)
assert.deepEqual(resizeMapFace(mapFaceDefaultSize, -100), { width: 128, height: 128 })
assert.deepEqual(resizeMapFace({ width: 390, height: 390 }, 20), { width: 400, height: 400 })
assert.deepEqual(resizeMapFace({ width: 180, height: 150 }, 20), { width: 170, height: 170 })
for (const scale of [1, 1.25, 1.5, 1.75]) {
  const restored = ({ width, height }) => ({ width: Math.round(width * scale) / scale, height: Math.round(height * scale) / scale })
  assert.equal(isMapFaceSize(restored(timerPanelDefaultSize)), false)
  assert.equal(isMapFaceSize(restored({ width: 240, height: 200 })), false)
  assert.equal(isMapFaceSize(restored(mapFaceDefaultSize)), true)
  assert.equal(isMapFaceSize(restored(resizeMapFace(mapFaceDefaultSize, 120))), true)
}
assert.equal(isMapFaceSize({ width: 500, height: 500 }), false)
console.log('Map timer face formatting and sizes passed')
