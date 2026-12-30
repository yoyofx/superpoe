import { host, signal, View } from 'nsh'
import { sanitizeSuperPoeBuildFileName } from '@/engine/superPoeBuildFile'
import { Caption, row } from './controls'
import { Command } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'
import type { AnalysisImage } from './reportImages'

export function ReportImageActions(props: { report: () => AnalysisImage; disabled: boolean; t: Translate }) {
  const working = signal(false)
  const status = signal('')

  async function exportImage(copy: boolean) {
    if (working() || props.disabled) return
    working.set(true)
    status.set('')
    try {
      const report = props.report()
      const name = sanitizeSuperPoeBuildFileName(report.subtitle + ' - ' + report.title).replace(/\.spoe$/, '.png')
      const completed = await host.call('report.image', { copy, name, report }, { timeout: 0 })
      if (completed) status.set(copy
        ? props.t('analysis.reportImageCopied')
        : props.t('analysis.reportPngSaved'))
    } catch (error) {
      status.set(error instanceof Error ? error.message : String(error))
    } finally {
      working.set(false)
    }
  }

  return <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#474135', borderRadius: 3, backgroundColor: '#141512' }}>
    <Command label={props.t('analysis.saveReportPng')}
      disabled={props.disabled || working()} onPress={() => void exportImage(false)} />
    <Command label={props.t('analysis.copyReportImage')}
      disabled={props.disabled || working()} onPress={() => void exportImage(true)} />
    <If when={status()}><Caption value={status()} /></If>
  </View>
}
