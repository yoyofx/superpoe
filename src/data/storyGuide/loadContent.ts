import libraryUrl from './library.json?url'
import areaData from './area-snapshot.json'
import { parseStoryGuideLibrary } from '@/engine/storyGuidePackage'
import type { StoryArea } from '@/types/storyGuide'

export const storyAreas = areaData.areas as StoryArea[]

export async function loadBundledStoryGuide() {
  const response = await fetch(libraryUrl, { cache: 'no-store' })
  if (!response.ok) throw new Error(`读取内置剧情资源库失败（${response.status}）`)
  return parseStoryGuideLibrary(await response.text())
}
