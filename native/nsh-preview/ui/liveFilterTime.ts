import { cleanup, effect, signal } from 'nsh'
import type { Translate } from '@/i18n/desktop'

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
  if (hours > 0) return t('liveFilter.inHoursMinutes', { hours, minutes })
  if (minutes > 0) return t('liveFilter.inMinutesSeconds', { minutes, seconds })
  return t('liveFilter.inSeconds', { seconds })
}

export function filterElapsedText(ms: number, t: Translate) {
  const total = Math.max(0, Math.floor(ms / 60_000))
  const hours = Math.floor(total / 60), minutes = total % 60
  if (total === 0) return t('liveFilter.justNow')
  if (hours > 0) return t('liveFilter.hoursMinutesAgo', { hours, minutes })
  return t('common.minutesAgo', { minutes })
}
