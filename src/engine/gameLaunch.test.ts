import { describe, expect, it } from 'vitest'
import { gameLaunchArguments, gameLaunchLanguage } from '@/engine/gameLaunch'

describe('game quick launch arguments', () => {
  it.each([
    ['zh-rCN', 'zh-TW'],
    ['zh-rTW', 'zh-TW'],
    ['ko-KR', 'ko-KR'],
    ['en', 'en'],
  ] as const)('maps global UI language %s to --language %s', (uiLanguage, expected) => {
    expect(gameLaunchLanguage(uiLanguage)).toBe(expected)
    expect(gameLaunchArguments(uiLanguage)).toEqual(['--language', expected])
  })
})
