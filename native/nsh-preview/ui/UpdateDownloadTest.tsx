import { cleanup, host, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

type Channel = 'release' | 'dev'
interface DownloadResult {
  version: string
  size: number
  source: 'primary' | 'fallback'
  elapsedMs: number
}
interface DownloadStatus { status: 'idle' | 'checking' | 'downloading' | 'cancelling'; received: number; size: number }

export function UpdateDownloadTest(props: {
  t: Translate; channel: Channel; channels: Channel[]; disabled: boolean
  setBusy: (busy: boolean) => void
}) {
  const { t } = props
  const channel = signal<Channel>(props.channel)
  const running = signal(false)
  const cancelling = signal(false)
  const notice = signal('')
  const progress = signal('')
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  cleanup(() => { disposed = true; if (timer) clearTimeout(timer) })

  async function refresh() {
    if (disposed || !running()) return
    try {
      const status = await host.call<DownloadStatus>('previewUpdate.downloadTestStatus')
      if (!disposed && running() && status.status === 'downloading' && status.size > 0) {
        progress.set(`${Math.min(100, Math.floor(status.received * 100 / status.size))}% · ${(status.received / 1048576).toFixed(1)} / ${(status.size / 1048576).toFixed(1)} MiB`)
      }
    } catch {}
    if (!disposed && running()) timer = setTimeout(() => void refresh(), 500)
  }

  async function start() {
    if (running() || props.disabled) return
    running.set(true)
    cancelling.set(false)
    props.setBusy(true)
    progress.set('')
    notice.set(t('Checking the signed manifest and downloading the preview package…', '正在验证签名清单并下载预览包…', '正在驗證簽名清單並下載預覽包…', '서명된 매니페스트와 프리뷰 패키지를 확인하는 중…'))
    try {
      const request = host.call<DownloadResult>('previewUpdate.testDownload', { channel: channel() }, { timeout: 0 })
      void refresh()
      const result = await request
      if (!disposed) {
        const origin = result.source === 'fallback'
          ? t('backup source', '备用源', '備用來源', '백업 소스')
          : t('primary source', '主源', '主來源', '기본 소스')
        notice.set(t('SHA-256 and package verified', 'SHA-256 和预览包校验通过', 'SHA-256 與預覽包驗證通過', 'SHA-256 및 패키지 검증 완료')
          + ` · ${result.version} · ${(result.size / 1048576).toFixed(1)} MiB · ${(result.elapsedMs / 1000).toFixed(1)} s · ${origin}`)
      }
    } catch (error) {
      if (!disposed) {
        const message = error instanceof Error ? error.message : String(error)
        notice.set(message.includes('Download test cancelled')
          ? t('Download test cancelled.', '已取消下载测试。', '已取消下載測試。', '다운로드 테스트가 취소되었습니다.')
          : t('Download test failed: ', '下载测试失败：', '下載測試失敗：', '다운로드 테스트 실패: ') + message)
      }
    } finally {
      if (timer) clearTimeout(timer)
      if (!disposed) { running.set(false); cancelling.set(false); progress.set('') }
      props.setBusy(false)
    }
  }

  async function cancel() {
    if (!running() || cancelling()) return
    cancelling.set(true)
    notice.set(t('Cancelling after the current network operation…', '正在取消，等待当前网络操作结束…', '正在取消，等待目前網路操作結束…', '현재 네트워크 작업 후 취소하는 중…'))
    try {
      while (!disposed && running()) {
        if (await host.call<boolean>('previewUpdate.cancelDownloadTest')) return
        await new Promise<void>(resolve => setTimeout(resolve, 100))
      }
    } catch {
      if (!disposed) {
        cancelling.set(false)
        notice.set(t('Could not cancel the test.', '无法取消测试。', '無法取消測試。', '테스트를 취소하지 못했습니다.'))
      }
    }
  }

  return <View style={{ gap: 6, padding: 10, backgroundColor: '#1c1c15', borderRadius: 5 }}>
    <Caption value={t('Download diagnostics', '下载诊断', '下載診斷', '다운로드 진단')} color="#e5d4ac" />
    <Caption value={t('Download and verify the signed NSH preview package without installing it. The temporary file is deleted afterwards.', '完整下载并验证 NSH 签名预览包，不会安装，测试后删除临时文件。', '完整下載並驗證 NSH 簽名預覽包，不會安裝，測試後刪除暫存檔。', '서명된 NSH 프리뷰 패키지를 설치하지 않고 검증하며 임시 파일을 삭제합니다.')} />
    <View style={row}>
      <If when={props.channels.includes('release')}><Action label={t('Test release', '测试正式通道', '測試正式頻道', '정식 채널 테스트')} selected={channel() === 'release'} disabled={running() || props.disabled} onPress={() => channel.set('release')} /></If>
      <If when={props.channels.includes('dev')}><Action label={t('Test development', '测试开发通道', '測試開發頻道', '개발 채널 테스트')} selected={channel() === 'dev'} disabled={running() || props.disabled} onPress={() => channel.set('dev')} /></If>
      <If when={!running()}><Action label={t('Test download', '测试下载', '測試下載', '다운로드 테스트')} disabled={props.disabled || !props.channels.includes(channel())} onPress={() => void start()} /></If>
      <If when={running()}><Action label={cancelling() ? t('Cancelling…', '正在取消…', '正在取消…', '취소 중…') : t('Cancel test', '取消测试', '取消測試', '테스트 취소')} disabled={cancelling()} onPress={() => void cancel()} /></If>
    </View>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={progress()}><Caption value={progress()} /></If>
  </View>
}
