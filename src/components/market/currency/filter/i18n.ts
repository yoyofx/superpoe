import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'

export type FilterLabel = (en: string, cn: string, tw?: string) => string

export function useFilterLabel() {
  const { lang } = useTranslation()
  const label: FilterLabel = (en, cn, tw) => uiText(lang, en, cn, tw ?? cn, en)
  return Object.assign(label, { language: () => lang })
}

export function fileNameOf(path?: string): string | undefined {
  return path?.split(/[\\/]/).pop()
}

export function planFileLabel(name: string): string {
  return `${name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').trim() || '方案'}.filter`
}

export function formatTime(value?: string): string {
  if (!value) return '--'
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

/** 把剩余时间格式化为「X 分 Y 秒后」式倒计时文案（不足 1 分钟只显示秒）。 */
export function countdownText(ms: number, l: FilterLabel): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return l(`in ${hours}h ${minutes}m`, `${hours} 小时 ${minutes} 分后`, `${hours} 小時 ${minutes} 分後`)
  if (minutes > 0) return l(`in ${minutes}m ${seconds}s`, `${minutes} 分 ${seconds} 秒后`, `${minutes} 分 ${seconds} 秒後`)
  return l(`in ${seconds}s`, `${seconds} 秒后`, `${seconds} 秒後`)
}

/** 把已过去时间格式化为「X 分钟前」式文案（不足 1 分钟显示“刚刚”）。 */
export function elapsedText(ms: number, l: FilterLabel): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  if (total < 60) return l('just now', '刚刚', '剛剛')
  if (hours > 0) return l(`${hours}h ${minutes}m ago`, `${hours} 小时 ${minutes} 分钟前`, `${hours} 小時 ${minutes} 分鐘前`)
  return l(`${minutes}m ago`, `${minutes} 分钟前`, `${minutes} 分鐘前`)
}
