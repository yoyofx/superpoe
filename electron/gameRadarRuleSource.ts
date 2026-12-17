import { app, net } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import rules from './gameRadarRules.json' with { type: 'json' }

const { revision, digests } = rules
export type GameHelperRuleSource = keyof typeof digests

export async function loadGameHelperRuleSource(source: GameHelperRuleSource): Promise<Buffer> {
  const filename = `${source}.txt`
  const url = `https://raw.githubusercontent.com/gordin/gamehelper2/${revision}/Plugins/Radar/${filename}`
  const matchesSource = (contents: Buffer) => createHash('sha256').update(contents).digest('hex') === digests[source]
  const directory = join(app.getPath('userData'), 'game-overlays')
  const cache = join(directory, `${source}-${revision}.json`)
  for (const file of [cache, join(directory, filename)]) {
    const contents = await readFile(file).catch(() => undefined)
    if (contents && matchesSource(contents)) return contents
  }

  const response = await net.fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`GameHelper2 rule download returned HTTP ${response.status}`)
  const contents = Buffer.from(await response.arrayBuffer())
  if (!matchesSource(contents)) throw new Error('GameHelper2 rule download did not match the pinned SHA-256')

  const temporary = `${cache}.${randomUUID()}.tmp`
  try {
    await mkdir(directory, { recursive: true })
    await writeFile(temporary, contents)
    await rename(temporary, cache)
  } catch (error) {
    console.warn('[Map radar] Could not cache landmark rules:', error)
    await unlink(temporary).catch(() => undefined)
  }
  return contents
}
