import { open, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { parseStoryGuideLibrary, serializeStoryGuideLibrary, STORY_GUIDE_LIBRARY_MAX_BYTES } from '../src/engine/storyGuidePackage.js'

export function getStoryGuideLibraryPath(userDataPath: string): string {
  return path.join(userDataPath, 'story-guide', 'library.json')
}

export async function readStoryGuideFile(filePath: string): Promise<string> {
  const file = await open(filePath, 'r')
  try {
    if ((await file.stat()).size > STORY_GUIDE_LIBRARY_MAX_BYTES) throw new Error('剧情资源文件过大，已拒绝读取。')
    const content = await file.readFile('utf8')
    if (Buffer.byteLength(content, 'utf8') > STORY_GUIDE_LIBRARY_MAX_BYTES) throw new Error('剧情资源文件过大，已拒绝读取。')
    return content
  } finally {
    await file.close()
  }
}

export async function loadStoryGuideLibrary(userDataPath: string): Promise<string | null> {
  try {
    return await readStoryGuideFile(getStoryGuideLibraryPath(userDataPath))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function saveStoryGuideFile(filePath: string, content: string): Promise<void> {
  if (Buffer.byteLength(content, 'utf8') > STORY_GUIDE_LIBRARY_MAX_BYTES) throw new Error('剧情资源文件过大，无法保存。')
  const library = parseStoryGuideLibrary(content)
  const serialized = serializeStoryGuideLibrary(library)
  if (Buffer.byteLength(serialized, 'utf8') > STORY_GUIDE_LIBRARY_MAX_BYTES) throw new Error('剧情资源文件过大，无法保存。')
  await mkdir(path.dirname(filePath), { recursive: true })
  const temporaryPath = `${filePath}.tmp-${randomUUID()}`
  try {
    await writeFile(temporaryPath, serialized, { encoding: 'utf8', flag: 'wx' })
    await rename(temporaryPath, filePath)
  } finally {
    await rm(temporaryPath, { force: true }).catch(() => {})
  }
}
