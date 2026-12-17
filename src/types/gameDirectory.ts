export type GameDirectoryRealm = 'cn' | 'global'

export type GameDirectoryDetectionStatus = 'found' | 'not-found' | 'unsupported'

export type GameDirectoryDetectionSource = 'running-client' | 'registry' | 'steam-library' | 'known-location' | 'manual'

export interface GameDirectoryDetectionResult {
  realm: GameDirectoryRealm
  status: GameDirectoryDetectionStatus
  checkedAt: string
  canceled?: boolean
  directory?: string
  executablePath?: string
  source?: GameDirectoryDetectionSource
}

export type GameLaunchLanguage = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'

export interface GameLaunchRequest {
  realm: 'global'
  directory?: string
  language: GameLaunchLanguage
}

export interface GameLaunchResult {
  realm: 'global'
  status: 'started' | 'running' | 'not-found' | 'unsupported' | 'failed'
  directory?: string
  executablePath?: string
  languageArgument?: string
  error?: string
}
