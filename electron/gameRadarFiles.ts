import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function bundledRadarFile(filename: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'story-guide', 'map-radar', filename)
    : join(app.getAppPath(), 'src', 'data', 'storyGuide', 'map-radar', filename)
}

export function readRadarFile(filename: string): string {
  return readFileSync(bundledRadarFile(filename), 'utf8')
}
