import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { StoryChapter } from '@/types/storyGuide'
import { getStoryGuideLibraryPath, loadStoryGuideLibrary, readStoryGuideFile, saveStoryGuideFile } from '../../electron/storyGuideStore'
import { makeStoryGuideLibrary, parseStoryGuideLibrary, serializeStoryGuideLibrary, STORY_GUIDE_LIBRARY_MAX_BYTES } from './storyGuidePackage'

const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+XH2sAAAAASUVORK5CYII='
const fixture = (): StoryChapter => ({
  id: 'act_package_test', title: '资源包测试',
  maps: [{ id: 'map_1', title: '测试地图', image }],
  flowOrder: ['node_1'],
  nodes: [{ id: 'node_1', mapId: 'map_1', title: '起点', description: '', x: 50, y: 50, next: null, coverImage: image,
    steps: [{ title: '步骤', image }], images: [{ url: image, caption: '攻略图' }] }],
  seasonQuests: [{ id: 'quest', title: '任务', overview: '', steps: [{ title: '任务图', image }] }],
})

describe('story guide libraries', () => {
  it('roundtrips all types of embedded image through the same format', () => {
    const library = makeStoryGuideLibrary([fixture()], 'test')
    expect(parseStoryGuideLibrary(`\uFEFF${serializeStoryGuideLibrary(library)}`)).toEqual(library)
  })

  it('normalizes old .spoe-story packages without dropping images or version', () => {
    const library = makeStoryGuideLibrary([fixture()], 'test')
    const { updatedAt, ...fields } = library
    expect(parseStoryGuideLibrary({ ...fields, format: 'superpoe-story-guide-package', exportedAt: updatedAt })).toEqual(library)
  })

  it('rejects duplicate chapter IDs and unsupported schemas', () => {
    expect(() => makeStoryGuideLibrary([fixture(), fixture()], 'test')).toThrow(/章节 ID 重复/)
    expect(() => parseStoryGuideLibrary({ ...makeStoryGuideLibrary([fixture()], 'test'), schemaVersion: 999 })).toThrow(/资源库/)
  })

  it.each(['/assets/maps/act1.png', 'https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,abc'])('rejects nonportable or malformed images (%s)', url => {
    const chapter = fixture()
    chapter.nodes[0].images = [{ url }]
    expect(() => makeStoryGuideLibrary([chapter], 'test')).toThrow(/本地图片/)
  })
})

describe('story guide file storage', () => {
  let directory: string
  beforeEach(async () => { directory = await mkdtemp(path.join(tmpdir(), 'superpoe-story-test-')) })
  afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

  it('imports a library and saves/exports the same standalone JSON', async () => {
    expect(await loadStoryGuideLibrary(directory)).toBeNull()
    const location = getStoryGuideLibraryPath(directory)
    const library = makeStoryGuideLibrary([fixture()], 'test')
    const content = serializeStoryGuideLibrary(library)
    await saveStoryGuideFile(location, content)
    const exported = path.join(directory, 'export', 'library.json')
    await saveStoryGuideFile(exported, (await loadStoryGuideLibrary(directory))!)
    expect(await readStoryGuideFile(exported)).toBe(content)
  })

  it('preserves existing data on invalid import and replaces it on valid save', async () => {
    const location = getStoryGuideLibraryPath(directory)
    const library = makeStoryGuideLibrary([fixture()], 'test')
    await saveStoryGuideFile(location, serializeStoryGuideLibrary(library))
    await expect(saveStoryGuideFile(location, '{')).rejects.toThrow()
    expect(parseStoryGuideLibrary(await loadStoryGuideLibrary(directory))).toEqual(library)
    const revised = makeStoryGuideLibrary([{ ...fixture(), title: '已更新' }], 'test')
    await saveStoryGuideFile(location, serializeStoryGuideLibrary(revised))
    expect(parseStoryGuideLibrary(await loadStoryGuideLibrary(directory))).toEqual(revised)
  })

  it('rejects oversized input before reading it', async () => {
    const oversized = path.join(directory, 'large.json')
    await writeFile(oversized, '')
    await truncate(oversized, STORY_GUIDE_LIBRARY_MAX_BYTES + 1)
    await expect(readStoryGuideFile(oversized)).rejects.toThrow(/过大/)
  })
})
