import type { GameLaunchLanguage } from '../types/gameDirectory.js'

export const GLOBAL_CHINESE_LANGUAGE = 'zh-TW'

export function gameLaunchLanguage(uiLanguage: GameLaunchLanguage): string {
  switch (uiLanguage) {
    case 'zh-rCN':
    case 'zh-rTW':
      return GLOBAL_CHINESE_LANGUAGE
    case 'ko-KR':
      return 'ko-KR'
    default:
      return 'en'
  }
}

export function gameLaunchArguments(uiLanguage: GameLaunchLanguage): string[] {
  return ['--language', gameLaunchLanguage(uiLanguage)]
}
