import type { CharacterCalculation } from '../../src/agent/core/tools/buildSummary.js'

// Keep the native call serialized even when its caller stops waiting for it.
export function createTrialQueue(calculate: CharacterCalculation, busy: () => boolean) {
  const waiting: Array<() => Promise<void>> = []
  let running = false
  async function drain() {
    if (running) return
    running = true
    try {
      while (waiting.length) await waiting.shift()!()
    } finally {
      running = false
    }
  }
  return (input: Parameters<CharacterCalculation>[0], signal?: AbortSignal): ReturnType<CharacterCalculation> =>
    new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      if (waiting.length + Number(running) >= 12) throw new Error('Trial queue full')
      const expires = Date.now() + 20000
      const cancel = () => {
        const index = waiting.indexOf(run)
        if (index >= 0) waiting.splice(index, 1)
        reject(signal?.reason)
      }
      const run = async () => {
        try {
          do {
            await new Promise((resume) => setTimeout(resume, 16))
            signal?.throwIfAborted()
            if (Date.now() >= expires) throw new Error('Foreground calculation busy')
          } while (busy())
          const result = await calculate(input)
          signal?.throwIfAborted()
          resolve(result)
        } catch (error) {
          reject(error)
        } finally {
          signal?.removeEventListener('abort', cancel)
        }
      }
      signal?.addEventListener('abort', cancel, { once: true })
      waiting.push(run)
      void drain()
    })
}
