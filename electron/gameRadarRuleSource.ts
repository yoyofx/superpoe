import { app, net } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const revision = '179a0a0e197bc76e9c931f68eb867c8c67145df3' // GameHelper2 v3.0.12
const digests = {
  important_tgt_files: '8de4948c97b6acdbd7208e197f31bf3d8ae7b8b04c713c8a878bb2a5fccb7e72',
  boss_arena_tgt_files: '26d85ab9d1d75216a2f1386df78a2f7cc0b65c202f0cd74504af4c8d42961735',
  stairs_tgt_files: 'ef83cca1b31fe7480d8e7ee53622a838112a9c27654bb5e8649dbed5b9e30aa5',
}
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
