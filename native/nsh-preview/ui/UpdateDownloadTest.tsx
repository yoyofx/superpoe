import { cleanup, host, signal, View } from 'nsh'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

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
    notice.set(t('app.checkingTheSignedManifestAndDownloadingTheProgress'))
    try {
      const request = host.call<DownloadResult>('previewUpdate.testDownload', { channel: channel() }, { timeout: 0 })
      void refresh()
      const result = await request
      if (!disposed) {
        const origin = result.source === 'fallback'
          ? t('app.backupSource')
          : t('app.primarySource')
        notice.set(t('app.sha256AndPackageVerified')
          + ` · ${result.version} · ${(result.size / 1048576).toFixed(1)} MiB · ${(result.elapsedMs / 1000).toFixed(1)} s · ${origin}`)
      }
    } catch (error) {
      if (!disposed) {
        const message = error instanceof Error ? error.message : String(error)
        notice.set(message.includes('Download test cancelled')
          ? t('app.downloadTestCancelled')
          : t('app.downloadTestFailedLabel') + message)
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
    notice.set(t('app.cancellingAfterTheCurrentNetworkOperationProgress'))
    try {
      while (!disposed && running()) {
        if (await host.call<boolean>('previewUpdate.cancelDownloadTest')) return
        await new Promise<void>(resolve => setTimeout(resolve, 100))
      }
    } catch {
      if (!disposed) {
        cancelling.set(false)
        notice.set(t('app.couldNotCancelTheTest'))
      }
    }
  }

  return <View style={{ gap: 6, padding: 10, backgroundColor: '#1c1c15', borderRadius: 5 }}>
    <Caption value={t('app.downloadDiagnostics')} color="#e5d4ac" />
    <Caption value={t('app.downloadAndVerifyTheSignedNshPreviewPackage')} />
    <View style={row}>
      <If when={props.channels.includes('release')}><Action label={t('app.testRelease')} selected={channel() === 'release'} disabled={running() || props.disabled} onPress={() => channel.set('release')} /></If>
      <If when={props.channels.includes('dev')}><Action label={t('app.testDevelopment')} selected={channel() === 'dev'} disabled={running() || props.disabled} onPress={() => channel.set('dev')} /></If>
      <If when={!running()}><Action label={t('app.testDownload')} disabled={props.disabled || !props.channels.includes(channel())} onPress={() => void start()} /></If>
      <If when={running()}><Action label={cancelling() ? t('app.cancellingProgress') : t('app.cancelTest')} disabled={cancelling()} onPress={() => void cancel()} /></If>
    </View>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={progress()}><Caption value={progress()} /></If>
  </View>
}
