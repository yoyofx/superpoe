import { cleanup, effect, signal } from 'nsh'
import type { Translate } from './editors'

export function createFilterCountdown(deadline: () => number | null, now: () => number) {
  const seconds = signal(0)
  effect(() => {
    const at = deadline()
    if (at === null) {
      seconds.set(0)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      const remaining = Math.max(0, at - now())
      seconds.set(Math.ceil(remaining / 1000))
      if (remaining > 0) timer = setTimeout(tick, Math.ceil(remaining % 1000 || 1000))
    }
    tick()
    cleanup(() => { if (timer !== undefined) clearTimeout(timer) })
  })
  return seconds
}

export function filterCountdownText(total: number, t: Translate) {
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60
  if (hours > 0) return t(`in ${hours}h ${minutes}m`, `${hours} 小时 ${minutes} 分后`, `${hours} 小時 ${minutes} 分後`, `${hours}시간 ${minutes}분 후`)
  if (minutes > 0) return t(`in ${minutes}m ${seconds}s`, `${minutes} 分 ${seconds} 秒后`, `${minutes} 分 ${seconds} 秒後`, `${minutes}분 ${seconds}초 후`)
  return t(`in ${seconds}s`, `${seconds} 秒后`, `${seconds} 秒後`, `${seconds}초 후`)
}

export function filterElapsedText(ms: number, t: Translate) {
  const total = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(total / 60), minutes = total % 60
  if (total === 0) return t('just now', '刚刚', '剛剛', '방금')
  if (hours > 0) return t(`${hours}h ${minutes}m ago`, `${hours} 小时 ${minutes} 分前`, `${hours} 小時 ${minutes} 分鐘前`, `${hours}시간 ${minutes}분 전`)
  return t(`${minutes}m ago`, `${minutes} 分钟前`, `${minutes} 分鐘前`, `${minutes}분 전`)
}
