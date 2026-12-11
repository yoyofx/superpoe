import { useEffect, useState } from 'react'
import { FlaskConical } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { formatUiNumber, uiText } from '@/i18n/uiLocale'
import type { DownloadTestState, UpdateChannel } from '@/types/appUpdater'

export function UpdateDownloadTest({ updater, defaultChannel }: {
  updater: NonNullable<Window['pob2Updater']>
  defaultChannel: UpdateChannel
}) {
  const { lang } = useTranslation()
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const [channel, setChannel] = useState(defaultChannel)
  const [state, setState] = useState<DownloadTestState>()

  useEffect(() => {
    let useSnapshot = true
    const unsubscribe = updater.onDownloadTest((next) => {
      useSnapshot = false
      setState(next)
    })
    void updater.getDownloadTest().then((snapshot) => {
      if (!useSnapshot || !snapshot) return
      setChannel(snapshot.channel)
      setState(snapshot)
    }).catch(console.error)
    return () => {
      useSnapshot = false
      unsubscribe()
    }
  }, [updater])

  const start = async () => {
    setState({ channel, status: 'checking' })
    try {
      await updater.testDownload(channel)
    } catch (error) {
      setState({ channel, status: 'failed', step: 'check', message: String(error) })
    }
  }

  const cancellable = state?.status === 'checking' || state?.status === 'downloading'
  const cancelling = state?.status === 'cancelling'
  const result = state?.status === 'passed' || state?.status === 'downloading' ? state : undefined
  const channelLabel = l('Test channel', '测试通道', '測試頻道', '테스트 채널')
  const downloadLabel = l('Test download', '测试下载', '測試下載', '다운로드 테스트')
  const cancelLabel = l('Cancel test', '取消测试', '取消測試', '테스트 취소')
  const cancellingLabel = l('Cancelling…', '正在取消…', '正在取消…', '취소 중…')
  const releaseLabel = l('Release', '正式通道', '正式頻道', '정식 채널')
  const devLabel = l('Dev', '预览通道', '預覽頻道', '미리보기 채널')
  let statusText = ''
  if (state?.status === 'checking') {
    statusText = l('Reading update manifest…', '正在读取更新清单…', '正在讀取更新清單…', '업데이트 매니페스트 확인 중…')
  } else if (state?.status === 'downloading') {
    statusText = l('Downloading installer…', '正在下载安装包…', '正在下載安裝程式…', '설치 파일 다운로드 중…')
  } else if (state?.status === 'passed') {
    const duration = formatUiNumber(state.elapsedMs / 1000, lang, { maximumFractionDigits: 1 })
    statusText = l(`SHA-512 verified · ${duration} s`, `SHA-512 校验通过 · ${duration} 秒`, `SHA-512 驗證通過 · ${duration} 秒`, `SHA-512 검증 완료 · ${duration}초`)
  } else if (state?.status === 'cancelling') {
    statusText = cancellingLabel
  } else if (state?.status === 'cancelled') {
    statusText = l('Test cancelled', '已取消测试', '已取消測試', '테스트가 취소되었습니다')
  } else if (state?.status === 'failed') {
    statusText = state.step === 'check'
      ? l('Could not read update manifest', '读取更新清单失败', '讀取更新清單失敗', '업데이트 매니페스트를 읽지 못했습니다')
      : l('Download or verification failed', '下载或校验失败', '下載或驗證失敗', '다운로드 또는 검증에 실패했습니다')
  }

  return <section className="settings-section update-download-test">
    <header><FlaskConical aria-hidden="true" /><h3>{l('Download manager', '下载管理', '下載管理', '다운로드 관리')}</h3></header>
    <p>{l('Download and verify the latest installer. The temporary file is cleared after the test.', '完整下载并校验最新安装包，测试结束后清除临时文件。', '完整下載並驗證最新安裝程式，測試結束後清除暫存檔。', '최신 설치 파일을 다운로드하고 검증합니다. 테스트가 끝나면 임시 파일을 삭제합니다.')}</p>
    <div className="settings-row update-download-test-controls">
      <label htmlFor="download-test-channel">{channelLabel}</label>
      <select id="download-test-channel" value={channel} disabled={cancellable || cancelling} onChange={(event) => setChannel(event.currentTarget.value as UpdateChannel)}>
        <option value="release">{releaseLabel}</option>
        <option value="dev">{devLabel}</option>
      </select>
      <button
        type="button"
        className="secondary-command"
        disabled={cancelling}
        onClick={() => {
          if (cancellable) void updater.cancelDownloadTest().catch(console.error)
          else void start()
        }}
      >
        {cancelling ? cancellingLabel : cancellable ? cancelLabel : downloadLabel}
      </button>
    </div>
    {state && <div className="update-download-test-result" data-status={state.status}>
      {result && <div className="update-download-test-file">
        <strong>{result.fileName}</strong>
        {result.size !== undefined && <span>{formatUiNumber(result.size / (1024 * 1024), lang, { maximumFractionDigits: 1 })} MiB</span>}
      </div>}
      <div className="update-download-test-status">
        <span role="status">{state.channel === 'release' ? releaseLabel : devLabel} · {statusText}</span>
        {state.status === 'downloading' && <span aria-hidden="true">{state.percent}%</span>}
      </div>
      {state.status === 'downloading' && <progress aria-label={downloadLabel} max={100} value={state.percent} />}
      {state.status === 'failed' && <small>{state.message}</small>}
    </div>}
  </section>
}
