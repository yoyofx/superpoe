import type { GameRadarLog, GameRadarLogEntry } from '../src/types/gameRadar.js'

const logLimit = 200

export type RadarLogData = Record<string, string | number | boolean | undefined>
type RadarLogLevel = 'info' | 'warn' | 'error'
const levels = { info: 'INFO', warn: 'WARN', error: 'ERROR' } as const

export class GameRadarDiagnostics {
  private readonly entries: GameRadarLogEntry[] = []
  private process?: GameRadarLog['process']
  private lastStage = ''

  constructor(private readonly appVersion: string) {}

  beginSession(): void {
    this.entries.length = 0
    this.process = undefined
    this.resetStage()
    this.record('started', { appVersion: this.appVersion })
  }

  detectProcess(pid: number, name?: string): void {
    if (this.process) this.beginSession()
    this.process = { pid, name }
    this.record('process-detected', { pid, processName: name })
  }

  setProcessName(pid: number, name: string): void {
    if (this.process?.pid === pid) this.process = { pid, name }
  }

  getLog(): GameRadarLog {
    return { process: this.process, entries: this.entries.slice() }
  }

  drainEntries(): GameRadarLogEntry[] | undefined {
    return this.entries.length ? this.entries.splice(0) : undefined
  }

  record(event: string, data?: RadarLogData, level: RadarLogLevel = 'info'): void {
    this.entries.push({ time: new Date().toISOString(), level: levels[level], event, data })
    if (this.entries.length > logLimit) this.entries.shift()
  }

  stage(event: string, data?: RadarLogData, level: RadarLogLevel = 'info'): void {
    if (this.lastStage === event) return
    this.lastStage = event
    this.record(event, data, level)
  }

  resetStage(): void {
    this.lastStage = ''
  }
}
