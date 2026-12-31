import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { AgentTask } from '../../src/types/agent.js'

export const AGENT_SESSION_TASK_LIMIT = 40

export interface AgentHistoryTask extends AgentTask {
  modelScope?: string
}

export interface AgentHistorySession {
  id: string
  tasks: AgentHistoryTask[]
}

export interface AgentHistoryState {
  activeSessionId: string
  sessions: AgentHistorySession[]
}

function readTasks(value: unknown): AgentHistoryTask[] {
  if (!Array.isArray(value)) return []
  return value.filter((task): task is AgentHistoryTask => task && typeof task.id === 'string'
    && typeof task.question === 'string' && task.result && typeof task.result.status === 'string' && task.result.status !== 'running')
    .slice(-AGENT_SESSION_TASK_LIMIT).map((task) => {
      if ('actions' in task.result) {
        const { actions: _actions, ...result } = task.result
        if(result.status==='answered'&&Array.isArray(result.ui)){
          result.ui=result.ui.filter(block=>block?.type!=='ActionGroup')
        }
        return { ...task, result }
      }
      return task
    })
}

export class AgentHistory {
  constructor(private readonly file: string) {}

  load(): AgentHistoryState | undefined {
    try {
      if (statSync(this.file).size > 64_000_000) return
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<AgentHistoryState> | unknown[] | null
      if (Array.isArray(data)) {
        const id = randomUUID()
        return { activeSessionId: id, sessions: [{ id, tasks: readTasks(data) }] }
      }
      if (!data || !Array.isArray(data.sessions)) return
      const ids = new Set<string>()
      const sessions: AgentHistorySession[] = []
      for (const session of data.sessions) {
        if (!session || typeof session.id !== 'string' || !session.id || session.id.length > 64 || ids.has(session.id)) continue
        ids.add(session.id)
        sessions.push({ id: session.id, tasks: readTasks(session.tasks) })
      }
      if (!sessions.length) return
      // A cleared or still-empty tab has no durable history row.
      if (data.activeSessionId === '') {
        const id = randomUUID()
        return { activeSessionId:id, sessions:[...sessions,{id,tasks:[]}] }
      }
      const activeSessionId = data.activeSessionId && ids.has(data.activeSessionId) ? data.activeSessionId : sessions[0].id
      return { activeSessionId, sessions }
    } catch {
      return undefined
    }
  }

  save(state: AgentHistoryState): boolean {
    const partial = `${this.file}.tmp`
    try {
      mkdirSync(path.dirname(this.file), { recursive: true })
      const sessions = state.sessions.map(({ id, tasks }) => ({ id, tasks: tasks.filter(({ result }) => result.status !== 'running') }))
      const json=JSON.stringify({ activeSessionId: sessions.some(s=>s.id===state.activeSessionId)?state.activeSessionId:'', sessions },
        (key,value)=>key==='exportCopy'?undefined:value)
      if(Buffer.byteLength(json,'utf8')>64_000_000)return false
      writeFileSync(partial, json, { encoding: 'utf8', mode: 0o600 })
      renameSync(partial, this.file)
      return true
    } catch {
      try { rmSync(partial, { force: true }) } catch { /* Keep the current session usable. */ }
      return false
    }
  }
}
