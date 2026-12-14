import { host, signal, View } from 'nsh'
import { sanitizeSuperPoeBuildFileName } from '@/engine/superPoeBuildFile'
import { Caption, row } from './controls'
import { Command } from './WorkbenchShell'
import type { Translate } from './editors'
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
        ? props.t('Report image copied.', '报告图片已复制。', '報告圖片已複製。', '보고서 이미지를 복사했습니다.')
        : props.t('Report PNG saved.', '报告 PNG 已保存。', '報告 PNG 已儲存。', '보고서 PNG를 저장했습니다.'))
    } catch (error) {
      status.set(error instanceof Error ? error.message : String(error))
    } finally {
      working.set(false)
    }
  }

  return <View style={{ ...row, padding: 9, borderWidth: 1, borderColor: '#474135', borderRadius: 3, backgroundColor: '#141512' }}>
    <Command label={props.t('Save report PNG', '保存报告 PNG', '儲存報告 PNG', '보고서 PNG 저장')}
      disabled={props.disabled || working()} onPress={() => void exportImage(false)} />
    <Command label={props.t('Copy report image', '复制报告图片', '複製報告圖片', '보고서 이미지 복사')}
      disabled={props.disabled || working()} onPress={() => void exportImage(true)} />
    <If when={status()}><Caption value={status()} /></If>
  </View>
}
