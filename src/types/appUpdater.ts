export type UpdateChannel = 'release' | 'dev'

export type UpdateState = { channel: UpdateChannel } & (
  | { status: 'checking' | 'up-to-date' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready'; version: string; error?: string }
  | { status: 'installing'; version: string }
  | { status: 'error'; step: 'check' | 'download' | 'install'; message?: string }
)

type DownloadTestFile = { version: string; fileName: string; size?: number }

export type DownloadTestState = { channel: UpdateChannel } & (
  | { status: 'checking' | 'cancelling' | 'cancelled' }
  | ({ status: 'downloading'; percent: number } & DownloadTestFile)
  | ({ status: 'passed'; elapsedMs: number } & DownloadTestFile)
  | { status: 'failed'; step: 'check' | 'download'; message: string }
)
