import { useCallback, useEffect, useState } from 'react'
import type { CoopCommand, CoopState } from '@/types/controllerCoop'

export function useControllerCoop() {
  const [state, setState] = useState<CoopState>()
  const [error, setError] = useState<string>()
  const receive = useCallback((next: CoopState) => {
    setState(current => current && current.sequence > next.sequence ? current : next)
  }, [])
  const send = useCallback(async (command: CoopCommand) => {
    setError(undefined)
    try {
      const next = await window.pob2ControllerCoop!.command(command)
      receive(next)
      return command.type !== 'enable' || !next.error
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      return false
    }
  }, [receive])

  useEffect(() => {
    const bridge = window.pob2ControllerCoop
    if (!bridge) {
      setError('手柄双开需要在 SuperPoE2 桌面版中使用')
      return
    }
    let active = true
    let identifying = false
    const update = (next: CoopState) => {
      if (!active) return
      identifying = Boolean(next.identifying)
      receive(next)
    }
    const unsubscribe = bridge.onStateChanged(update)
    void bridge.getState().then(update).catch(reason => setError(String(reason)))
    return () => {
      active = false
      unsubscribe()
      if (identifying) void bridge.command({ type: 'cancel' }).catch(console.warn)
    }
  }, [receive])

  return { state, send, error, setError }
}
