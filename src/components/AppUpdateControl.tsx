import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleAlert, CircleCheck, Download, RefreshCw, RotateCcw } from 'lucide-react'
import type { AppSettings } from '@/engine/appSettings'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import type { UpdateChannel, UpdateState } from '@/types/appUpdater'

interface AppUpdateControlProps {
  settings: AppSettings
  controlAnchor: HTMLDivElement | null
}

export function AppUpdateControl({ settings, controlAnchor }: AppUpdateControlProps) {
  const { lang } = useTranslation()
  const updater = window.pob2Updater
  const [states, setStates] = useState<Partial<Record<UpdateChannel, UpdateState>>>({})
  const configSynced = useRef(false)
  const channel = settings.updateChannel
  const state = states[channel]

  useEffect(() => {
    if (!updater) return
    updater.setConfig({ channel, intervalMinutes: settings.updateCheckIntervalMinutes })
    if (configSynced.current) updater.restartTimer()
    configSynced.current = true
  }, [updater, channel, settings.updateCheckIntervalMinutes])

  useEffect(() => {
    if (!updater) return
    const unsubscribe = updater.onState((next) => setStates((current) => ({ ...current, [next.channel]: next })))
    updater.ready()
    return unsubscribe
  }, [updater])

  if (!controlAnchor || !updater) return null

  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const ready = state?.status === 'ready'
  const busy = state?.status === 'checking' || state?.status === 'downloading' || state?.status === 'installing'
  const restartLabel = updater.restartsAfterInstall
    ? l('Restart now', '立即重启', '立即重啟', '지금 다시 시작')
    : l('Open installer', '打开安装包', '開啟安裝程式', '설치 프로그램 열기')
  const checkLabel = l('Check for updates', '检查更新', '檢查更新', '업데이트 확인')
  let label = checkLabel
  let statusText = ''
  let details = ''
  let Icon = RefreshCw
  switch (state?.status) {
    case 'checking':
      label = l('Checking…', '检查中…', '檢查中…', '확인 중…')
      break
    case 'downloading':
      Icon = Download
      label = l(`Downloading ${state.percent}%`, `下载中 ${state.percent}%`, `下載中 ${state.percent}%`, `다운로드 중 ${state.percent}%`)
      details = `v${state.version}`
      break
    case 'ready':
      Icon = RotateCcw
      label = restartLabel
      details = state.error ?? `v${state.version}`
      if (state.error) statusText = l('Could not start installer', '无法启动安装程序', '無法啟動安裝程式', '설치 프로그램을 시작할 수 없습니다')
      break
    case 'installing':
      Icon = RotateCcw
      label = l('Starting installer…', '正在启动安装…', '正在啟動安裝…', '설치 프로그램 시작 중…')
      break
    case 'up-to-date':
      Icon = CircleCheck
      label = l('Latest version', '最新版本', '最新版本', '최신 버전')
      statusText = l('Up to date', '已是最新版本', '已是最新版本', '최신 버전입니다')
      break
    case 'error':
      Icon = CircleAlert
      details = state.message ?? ''
      statusText = state.step === 'download'
        ? l('Download failed. Check again.', '下载失败，请重新检查', '下載失敗，請重新檢查', '다운로드에 실패했습니다. 다시 확인하세요')
        : state.step === 'install'
          ? l('Installer verification failed. Check again.', '安装包校验失败，请重新检查', '安裝程式驗證失敗，請重新檢查', '설치 파일을 검증하지 못했습니다. 다시 확인하세요')
          : l('Check failed. Try again.', '检查失败，请重试', '檢查失敗，請重試', '확인에 실패했습니다. 다시 시도하세요')
      break
  }

  const result = statusText ? (state?.status === 'up-to-date' ? 'success' : 'error') : undefined
  const actionLabel = result === 'success' ? checkLabel : label
  const accessibleLabel = statusText ? `${actionLabel} · ${statusText}` : label
  const onClick = async () => {
    try {
      if (ready) await updater.install()
      else await triggerManualUpdateCheck(channel)
    } catch (error) {
      const next: UpdateState = state?.status === 'ready'
        ? { ...state, error: String(error) }
        : { channel, status: 'error', step: 'check', message: String(error) }
      setStates((current) => ({ ...current, [channel]: next }))
    }
  }

  return createPortal(
    <>
      <button type="button" className={`icon-command center-update-button${ready ? ' update-ready' : ''}`}
        data-update-result={result} title={details ? `${accessibleLabel} · ${details}` : accessibleLabel}
        aria-label={accessibleLabel} disabled={busy} onClick={() => void onClick()}>
        <Icon aria-hidden="true" /><span>{label}</span>
      </button>
      <span className="sr-only" role="status">{statusText}</span>
    </>,
    controlAnchor,
  )
}

export async function triggerManualUpdateCheck(channel: UpdateChannel) {
  const result = await window.pob2Updater?.check(channel)
  return result?.status ?? 'unavailable'
}
