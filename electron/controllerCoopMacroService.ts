import type { Control, CoopMacro, Player } from '../src/types/controllerCoop.js'

interface Run {
  targets: Player[]
  held?: Control
  timer?: NodeJS.Timeout
}

export class ControllerCoopMacroService {
  private readonly runs = new Map<string, Run>()

  constructor(private readonly changed: () => void, private readonly paused: () => boolean) {}

  pause() {
    for (const run of this.runs.values()) run.held = undefined
  }

  get running() {
    return [...this.runs].map(([id, run]) => ({ id, targets: run.targets }))
  }

  held(player: Player): Control[] {
    const keys: Control[] = []
    for (const run of this.runs.values()) {
      if (run.held && run.targets.includes(player)) keys.push(run.held)
    }
    return keys
  }

  start(macro: CoopMacro, targets: Player[]) {
    if (this.runs.has(macro.id)) return
    const run: Run = { targets }
    this.runs.set(macro.id, run)
    let remaining = macro.execution?.mode === 'continuous' ? Infinity : macro.execution?.count ?? 1
    const play = (index: number) => {
      if (this.runs.get(macro.id) !== run) return
      if (this.paused()) {
        run.timer = setTimeout(() => play(index), 100)
        return
      }
      if (index === macro.steps.length && --remaining > 0) index = 0
      const step = macro.steps[index]
      if (!step) {
        this.stop(macro.id)
        return
      }
      run.held = step.key
      run.timer = setTimeout(() => {
        if (this.runs.get(macro.id) !== run) return
        run.held = undefined
        run.timer = setTimeout(() => play(index + 1), step.waitMs)
        this.changed()
      }, 50)
      this.changed()
    }
    play(0)
  }

  stop(id: string) {
    const run = this.runs.get(id)
    if (!run) return
    clearTimeout(run.timer)
    this.runs.delete(id)
    this.changed()
  }

  cancelFor(player?: Player) {
    for (const [id, run] of this.runs) {
      if (player && !run.targets.includes(player)) continue
      clearTimeout(run.timer)
      this.runs.delete(id)
    }
  }
}
