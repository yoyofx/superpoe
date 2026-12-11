export type UpdateChannel = 'release' | 'dev'

export type UpdateState = { channel: UpdateChannel } & (
  | { status: 'checking' | 'up-to-date' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready'; version: string; error?: string }
  | { status: 'installing'; version: string }
  | { status: 'error'; step: 'check' | 'download' | 'install'; message?: string }
)
