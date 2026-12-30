import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { formatStat, isDpsStat, localizeDifferenceError, localizeSlotLabel, summaryStatsForGroup } from '@/equipmentDifference/display'
import type { EquipmentDifferenceResult, EquipmentSlotDiff } from '@/equipmentDifference/types'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, OverlayOpacity, row } from './controls'
import { prepareCustomItem } from './customItem'
import type { Translate } from '@/i18n/desktop'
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
  const title = () => t('common.equipmentCalculator')
  function Calculator() {
    const win = currentWindow()
    effect(() => win.set({ title: title() }))
    const listening = signal(true)
    const item = signal('')
    const result = signal<EquipmentDifferenceResult | null>(null)
    const comparisonFailed = signal(false)
    const readFailed = signal(false)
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
          readFailed.set(false)
          if (next.state === 'captured' && next.text) item.set(next.text)
        } catch {
          if (!active) return
          readFailed.set(true)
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
      comparisonFailed.set(false)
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
          if (active) comparisonFailed.set(true)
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
      ? t('equipment.hoverAnItemInGameAndPressCtrlPlusCToCompare')
      : t('equipment.clipboardListeningIsPaused')
    return <View style={{ flex: 1, opacity: opacity() / 100, backgroundColor: '#050505', borderColor: '#373737', borderWidth: 1 }}>
      <View desktop={{ windowDrag: true }} style={{ ...row, backgroundColor: '#141414', padding: 10 }}>
        <Icon name="Calculator" /><Text style={{ fontSize: 16, color: '#f1f1f1', fontWeight: 600 }}>{title()}</Text>
        <Caption color={listening() ? '#91d5a6' : '#aaa'} value={listening() ? t('equipment.listening') : t('equipment.paused')} />
        <Action selected={listening()} label={listening() ? t('equipment.stopListening') : t('equipment.startListening')}
          onPress={() => { readFailed.set(false); listening.set(!listening()) }} />
        <View style={{ flexGrow: 1 }} />
        <OverlayOpacity t={t} value={opacity()} save={saveOpacity} />
        <Command compact icon="X" label={t('equipment.closeCalculator')} onPress={() => win.close()} />
      </View>
      <Scroll style={{ flex: 1 }} contentStyle={{ gap: 12, padding: 14, flexGrow: 1 }}>
        <If when={!item()}><View style={{ flex: 1, gap: 12, justifyContent: 'center', alignItems: 'center' }}>
          <Icon name="Calculator" size={34} />
          <Caption value={listening() ? t('equipment.waitingForAnItem') : t('equipment.calculatorPaused')} />
        </View></If>
        <If when={item() && !context.session()}><Caption value={t('equipment.openABuildFirst')} /></If>
        <If when={busy()}><Caption value={t('common.calculatingProgress')} /></If>
        <If when={readFailed() || comparisonFailed()}>
          <Caption color="#ef908c" value={readFailed() ? t('equipment.couldNotReadTheClipboard') : t('equipment.couldNotCompareThisItem')} />
        </If>
        <If when={result() && !result()!.success}><Caption color="#ef908c" value={localizeDifferenceError(result()!, context.language())} /></If>
        <If when={result()?.success}>
          <Caption value={t('equipment.summary')} />
          <View style={row}>{cards(true)}<If when={!groups().some(group => summaryStatsForGroup(group).length)}><Caption value={t('equipment.noChanges')} /></If></View>
          <Caption value={t('equipment.details')} />
          {cards(false)}
          <If when={!groups().some(group => group.changedStats.some(stat => !isDpsStat(stat) && stat.key !== 'TotalEHP'))}><Caption value={t('equipment.noChanges')} /></If>
        </If>
      </Scroll>
      <View style={{ padding: 10, borderTopWidth: 1, borderColor: '#262626' }}><Caption value={hint()} color="#aaa" /></View>
    </View>
  }
  Window.open(Calculator, { id: calculatorId, title: title(), kind: 'panel', level: 'floating', parent: 'main',
    taskbar: false, transparent: true, activate: false, closeOnPress: true, restoreBounds: true,
    defaultSize: { width: 520, height: 680 }, minSize: { width: 390, height: 430 } })
}
