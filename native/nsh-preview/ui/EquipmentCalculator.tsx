import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { formatStat, isDpsStat, localizeDifferenceError, localizeSlotLabel, summaryStatsForGroup } from '@/equipmentDifference/display'
import type { EquipmentDifferenceResult, EquipmentSlotDiff } from '@/equipmentDifference/types'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, OverlayOpacity, row } from './controls'
import { prepareCustomItem } from './customItem'
import type { Translate } from './editors'
import { Command, Icon, panel } from './WorkbenchShell'

export const calculatorId = 'equipment-calculator'
export interface CalculatorContext {
  session: () => ActiveBuildSession | undefined
  revision: () => number
  language: () => Language
}

export function openCalculator(t: Translate, context: CalculatorContext, opacity: () => number, saveOpacity: (value: number) => void) {
  const existing = Window.get(calculatorId)
  if (existing) { existing.show(); return }
  const title = t('Equipment calculator', '装备计算器', '裝備計算器', '장비 계산기')
  function Calculator() {
    const win = currentWindow()
    const listening = signal(true)
    const item = signal('')
    const result = signal<EquipmentDifferenceResult | null>(null)
    const error = signal('')
    const reading = signal('')
    const busy = signal(false)
    const groups = computed(() => result()?.groups ?? [])
    void host.call('overlays.calculatorVisible', true).catch(() => {})
    cleanup(() => { void host.call('overlays.calculatorVisible', false).catch(() => {}) })

    effect(() => {
      if (!listening()) return
      let active = true
      let timer: ReturnType<typeof setTimeout> | undefined
      let since: number | null = null
      async function poll() {
        try {
          const next = await host.call<{ sequence: number; state: string; text?: string }>('price.readClipboard', { since })
          if (!active) return
          if (next.state !== 'clipboard-busy') since = next.sequence
          reading.set('')
          if (next.state === 'captured' && next.text) item.set(next.text)
        } catch {
          if (!active) return
          reading.set(t('Could not read the clipboard.', '无法读取剪贴板。', '無法讀取剪貼簿。', '클립보드를 읽지 못했습니다.'))
        }
        timer = setTimeout(() => void poll(), 350)
      }
      void poll()
      return () => { active = false; if (timer !== undefined) clearTimeout(timer) }
    })

    effect(() => {
      const text = item()
      const session = context.session()
      context.revision()
      result.set(null)
      error.set('')
      busy.set(false)
      if (!text || !session) return
      let active = true
      busy.set(true)
      async function calculate() {
        try {
          const { xml } = session!.object.snapshot()
          const { raw } = await prepareCustomItem(text, path => host.call<string | null>('build.plannerAsset', { path }))
          if (!active) return
          const compared = await host.call<EquipmentDifferenceResult>('build.compareEquipment', { xml, raw }, { timeout: 0 })
          if (active) result.set(compared)
        } catch {
          if (active) error.set(t('Could not compare this item.', '无法解析或比较这件装备。', '無法解析或比較這件裝備。', '이 장비를 비교할 수 없습니다.'))
        } finally {
          if (active) busy.set(false)
        }
      }
      void calculate()
      return () => { active = false }
    })

    function cards(summary: boolean) {
      return groups().map((group: EquipmentSlotDiff) => {
        const stats = summary ? summaryStatsForGroup(group) : group.changedStats.filter(stat => !isDpsStat(stat) && stat.key !== 'TotalEHP')
        if (!stats.length) return null
        return <View style={{ ...panel, padding: 12, gap: 6, minWidth: 200, flexGrow: 1 }}>
          <Caption value={localizeSlotLabel(group.slotLabel || group.slotName, context.language()) + (group.replacedItemName ? ' · ' + group.replacedItemName : '')} />
          {stats.map(stat => <Text style={{ fontSize: summary ? 16 : 14, color: stat.color === 'positive' ? '#91d5a6' : '#ef908c' }}>
            {formatStat(stat, context.language(), summary ? stat.key === 'TotalEHP' ? 'EHP' : 'DPS' : undefined)}
          </Text>)}
        </View>
      }).filter(Boolean)
    }
    const hint = () => listening()
      ? t('Hover an item in game and press Ctrl+C to compare.', '在游戏里悬停装备并按 Ctrl+C，复制后自动计算。', '在遊戲中懸停裝備並按 Ctrl+C，複製後自動計算。', '게임에서 장비에 마우스를 올리고 Ctrl+C를 누르세요.')
      : t('Clipboard listening is paused.', '已暂停剪贴板监听。', '已暫停剪貼簿監聽。', '클립보드 감시가 중지되었습니다.')
    const empty = t('No changes', '无变化', '無變化', '변경 사항 없음')
    return <View style={{ flex: 1, opacity: opacity() / 100, backgroundColor: '#050505', borderColor: '#373737', borderWidth: 1 }}>
      <View desktop={{ windowDrag: true }} style={{ ...row, backgroundColor: '#141414', padding: 10 }}>
        <Icon name="Calculator" /><Text style={{ fontSize: 16, color: '#f1f1f1', fontWeight: 600 }}>{title}</Text>
        <Caption color={listening() ? '#91d5a6' : '#aaa'} value={listening() ? t('● Listening', '● 监听中', '● 監聽中', '● 감시 중') : t('Paused', '已暂停', '已暫停', '일시 중지')} />
        <Action selected={listening()} label={listening() ? t('Stop listening', '关闭监听', '關閉監聽', '감시 중지') : t('Start listening', '开启监听', '開啟監聽', '감시 시작')}
          onPress={() => { reading.set(''); listening.set(!listening()) }} />
        <View style={{ flexGrow: 1 }} />
        <OverlayOpacity t={t} value={opacity()} save={saveOpacity} />
        <Command compact icon="X" label={t('Close calculator', '关闭计算器', '關閉計算器', '계산기 닫기')} onPress={() => win.close()} />
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ gap: 12, padding: 14, flexGrow: 1 }}>
        <If when={!item()}><View style={{ flex: 1, gap: 12, justifyContent: 'center', alignItems: 'center' }}>
          <Icon name="Calculator" size={34} />
          <Caption value={listening() ? t('Waiting for an item', '等待复制装备', '等待複製裝備', '장비 대기 중') : t('Calculator paused', '装备计算器已暂停', '裝備計算器已暫停', '계산기 일시 중지')} />
        </View></If>
        <If when={item() && !context.session()}><Caption value={t('Open a build first.', '请先打开一个构筑，才能计算装备差异。', '請先開啟一個構築，才能計算裝備差異。', '먼저 빌드를 여세요.')} /></If>
        <If when={busy()}><Caption value={t('Calculating…', '计算中…', '計算中…', '계산 중…')} /></If>
        <If when={error() || reading()}><Caption color="#ef908c" value={reading() || error()} /></If>
        <If when={result() && !result()!.success}><Caption color="#ef908c" value={localizeDifferenceError(result()!, context.language())} /></If>
        <If when={result()?.success}>
          <Caption value={t('Summary', '汇总', '彙總', '요약')} />
          <View style={row}>{cards(true)}<If when={!groups().some(group => summaryStatsForGroup(group).length)}><Caption value={empty} /></If></View>
          <Caption value={t('Details', '明细', '明細', '세부 정보')} />
          {cards(false)}
          <If when={!groups().some(group => group.changedStats.some(stat => !isDpsStat(stat) && stat.key !== 'TotalEHP'))}><Caption value={empty} /></If>
        </If>
      </Scroll>
      <View style={{ padding: 10, borderTopWidth: 1, borderColor: '#262626' }}><Caption value={hint()} color="#aaa" /></View>
    </View>
  }
  Window.open(Calculator, { id: calculatorId, title, kind: 'panel', level: 'floating', parent: 'main',
    taskbar: false, transparent: true, activate: false, closeOnPress: true, restoreBounds: true,
    defaultSize: { width: 520, height: 680 }, minSize: { width: 390, height: 430 } })
}
