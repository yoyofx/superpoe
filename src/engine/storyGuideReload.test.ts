import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadBundledStoryGuide } from '@/data/storyGuide/loadContent'
import { makeStoryGuideLibrary, serializeStoryGuideLibrary } from './storyGuidePackage'

afterEach(() => vi.unstubAllGlobals())

describe('story data reload', () => {
  it('fetches a fresh single-file library on each reload', async () => {
    const library = makeStoryGuideLibrary([{
      id: 'act1', title: '第一章', flowOrder: ['node_1'],
      maps: [{ id: 'map_1', title: '地图', image: 'data:image/png;base64,AA==' }],
      nodes: [{ id: 'node_1', mapId: 'map_1', title: '起点', description: '', x: 50, y: 50, next: null }],
    }], 'test')
    const mock = vi.fn(async (_url: string, _options: RequestInit) => new Response(serializeStoryGuideLibrary(library)))
    vi.stubGlobal('fetch', mock)
    expect((await loadBundledStoryGuide()).chapters[0].title).toBe('第一章')
    library.chapters[0].title = '重新加载的标题'
    expect((await loadBundledStoryGuide()).chapters[0].title).toBe('重新加载的标题')
    expect(mock).toHaveBeenCalledTimes(2)
    expect(mock).toHaveBeenLastCalledWith(expect.stringContaining('library.json'), { cache: 'no-store' })
  })

  it('reports failed or malformed library reads', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
    await expect(loadBundledStoryGuide()).rejects.toThrow('读取内置剧情资源库失败（503）')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{')))
    await expect(loadBundledStoryGuide()).rejects.toThrow()
  })
})
