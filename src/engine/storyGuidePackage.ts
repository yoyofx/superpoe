import { parseStoryChapter, validateStoryChapter } from './storyGuide.js'
import { isInlineStoryImage } from './storyGuideAssets.js'
import type { StoryChapter, StoryGuideLibraryPayload } from '../types/storyGuide.js'

export const STORY_GUIDE_LIBRARY_FORMAT = 'superpoe-story-guide-library'
export const STORY_GUIDE_SCHEMA_VERSION = 1
export const STORY_GUIDE_LIBRARY_MAX_BYTES = 96 * 1024 * 1024
export const STORY_GUIDE_IMAGE_MAX_BYTES = 16 * 1024 * 1024
const legacyPackageFormat = 'superpoe-story-guide-package'

export function storyImages(chapter: StoryChapter): (string | null | undefined)[] {
  return [
    ...chapter.maps.map(map => map.image),
    ...chapter.nodes.flatMap(node => [node.coverImage, ...(node.images ?? []).map(image => image.url), ...(node.steps ?? []).map(step => step.image)]),
    ...(chapter.seasonQuests ?? []).flatMap(quest => quest.steps.map(step => step.image)),
  ]
}

function validateChapters(chapters: StoryChapter[]): void {
  if (!chapters.length) throw new Error('资源库至少需要一个章节。')
  const ids = new Set<string>()
  for (const chapter of chapters) {
    if (ids.has(chapter.id)) throw new Error(`章节 ID 重复：${chapter.id}`)
    ids.add(chapter.id)
    for (const image of storyImages(chapter)) {
      if (!image) continue
      if (!isInlineStoryImage(image)) throw new Error(`${chapter.title}：请重新选择本地图片，资源库不能依赖外部图片路径。`)
      const encodedLength = image.length - image.indexOf(',') - 1
      const padding = image.endsWith('==') ? 2 : image.endsWith('=') ? 1 : 0
      if (encodedLength / 4 * 3 - padding > STORY_GUIDE_IMAGE_MAX_BYTES) throw new Error(`${chapter.title}：单张图片超过 16 MB。`)
    }
    const errors = validateStoryChapter(chapter).filter(issue => issue.level === 'error')
    if (errors.length) throw new Error(`${chapter.id}：${errors.map(issue => issue.message).join('；')}`)
  }
}

/** Accept the old .spoe-story envelope on read and normalize it to a library. */
export function parseStoryGuideLibrary(input: unknown): StoryGuideLibraryPayload {
  const value = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : input
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('剧情资源库格式无效。')
  const record = value as Record<string, unknown>
  const updatedAt = record.format === legacyPackageFormat ? record.exportedAt : record.updatedAt
  if ((record.format !== STORY_GUIDE_LIBRARY_FORMAT && record.format !== legacyPackageFormat) ||
      record.schemaVersion !== STORY_GUIDE_SCHEMA_VERSION || !Array.isArray(record.chapters) ||
      typeof record.contentVersion !== 'string' || typeof updatedAt !== 'string') {
    throw new Error('不是有效的 SuperPoE 剧情资源库。')
  }
  return makeStoryGuideLibrary(record.chapters.map(chapter => parseStoryChapter(chapter)), record.contentVersion, updatedAt)
}

export function makeStoryGuideLibrary(chapters: StoryChapter[], contentVersion: string, updatedAt = new Date().toISOString()): StoryGuideLibraryPayload {
  validateChapters(chapters)
  return { format: STORY_GUIDE_LIBRARY_FORMAT, schemaVersion: STORY_GUIDE_SCHEMA_VERSION, contentVersion, updatedAt, chapters }
}

export function serializeStoryGuideLibrary(library: StoryGuideLibraryPayload): string {
  return JSON.stringify(library, null, 2) + '\n'
}
