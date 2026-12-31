export { openInputs } from '../../src/knowledge/inputs.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type ReadResource = (path: string) => Uint8Array

export function directoryReader(root = fileURLToPath(new URL('../../public/', import.meta.url))): ReadResource {
  return path => readFileSync(join(root, path))
}

// Only the standalone Node verifier needs an ASAR reader. Electron can read dist via fs.
export async function archiveReader(archive: string): Promise<ReadResource> {
  const { extractFile } = await import('@electron/asar')
  return path => extractFile(archive, join('dist', path))
}
