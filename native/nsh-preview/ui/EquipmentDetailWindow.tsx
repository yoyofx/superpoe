import { cleanup, computed, effect, Scroll, signal, Text, View } from 'nsh'
import { currentWindow, Window } from 'nsh/desktop'
import { parseEquipmentItemRaw } from '@/engine/equipment'
import type { EquipmentModifierGroup } from '@/types/equipment'
import { Action, Caption } from './controls'
import { EquipmentArt } from './EquipmentGrid'
import { marketModifierDescription } from './marketModifierDescription'
import { marketModifier, marketText } from './marketTranslation'
import type { Language } from '@/i18n/translationLoader'
import type { EquipmentHint } from './EquipmentTooltip'
import type { Translate } from '@/i18n/desktop'

export interface EquipmentDetailTarget {
  id: string
  name: string
  baseType: string
  read: (id: string) => Promise<EquipmentHint>
}

const windowId = 'equipment-pinned-detail'
const rarityColors: Record<string, string> = {
  normal: '#c8c8c8', magic: '#8888ff', rare: '#ffff77', unique: '#d9854d', relic: '#60c060',
}
const detailSection = { gap: 5, padding: 10, borderRadius: 12, backgroundColor: '#161616' } as const

export function createEquipmentDetailWindow(t: Translate, reportError: (error: unknown) => void, language: () => Language) {
  const selected = signal<EquipmentDetailTarget | null>(null)
  const title = () => t('equipment.superPoE2EquipmentDetails')
  cleanup(() => Window.get(windowId)?.close())

  function DetailWindow() {
    const win = currentWindow()
    const loaded = signal<{ target: EquipmentDetailTarget; hint: EquipmentHint | null } | null>(null)
    const detail = () => {
      const value = loaded()
      return value?.target === selected() ? value : null
    }
    const hint = () => detail()?.hint
    const rarity = () => hint()?.rarity ?? ''
    const item = computed(() => {
      const value = hint()
      return value?.snapshot ?? (value?.text ? parseEquipmentItemRaw(value.text) : undefined)
    })
    const groups = computed(() => {
      const labels: Record<EquipmentModifierGroup, string> = {
        enchant: t('equipment.enchantments'),
        rune: t('equipment.runeModifiers'),
        implicit: t('common.implicitModifiers'),
        explicit: t('common.explicitModifiers'),
      }
      return (Object.keys(labels) as EquipmentModifierGroup[]).map((group) => ({
        label: labels[group], modifiers: item()?.modifiers?.filter((modifier) => modifier.group === group) ?? [],
      })).filter(({ modifiers }) => modifiers.length > 0)
    })
    let request = 0
    cleanup(() => { request += 1 })
    cleanup(win.on('close', () => selected.set(null)))
    effect(() => win.set({ title: title() }))
    effect(() => {
      const target = selected()
      if (!target) return
      const pending = ++request
      void target.read(target.id).then((hint) => {
        if (pending === request && selected() === target) loaded.set({ target, hint })
      }).catch(() => {
        if (pending === request && selected() === target) loaded.set({ target, hint: null })
      })
    })

    return <View style={{ flex: 1, gap: 8, padding: 12, backgroundColor: '#090b09' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 8,
        borderWidth: 1, borderColor: rarityColors[rarity().toLowerCase()] ?? '#806841', borderRadius: 5 }}>
        <EquipmentArt name={selected()?.name ?? ''} baseType={selected()?.baseType ?? ''} size={54} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ color: rarityColors[rarity().toLowerCase()] ?? '#f2dcad', fontSize: 19, fontWeight: '600' }}>
            {marketText(t, selected()?.name)}
          </Text>
          <Caption value={marketText(t, selected()?.baseType) + (rarity() ? ' · ' + marketText(t, rarity()) : '')} />
        </View>
        <Action label="×" accessibilityLabel={t('equipment.closeEquipmentDetails')}
          onPress={() => win.close()} />
      </View>
      <If when={!detail()}><Caption value={t('equipment.loadingEquipmentDetailsProgress')} /></If>
      <If when={detail() && !hint()}>
        <Caption value={t('equipment.couldNotReadEquipmentDetails')} />
      </If>
      <If when={hint()}>
        <Scroll style={{ flex: 1 }} contentStyle={{ gap: 10, paddingRight: 8 }}>
          <If when={item()?.itemLevel || item()?.quality}><View style={detailSection}>
            <If when={item()?.itemLevel}><Caption value={t('common.itemLevelLabel') + item()?.itemLevel} /></If>
            <If when={item()?.quality}><Caption value={t('common.qualityLabel') + item()?.quality} /></If>
          </View></If>
          {groups().map(({ label, modifiers }) => <View style={detailSection}>
            <Caption value={label} />
            {modifiers.map(({ text }) => {
              const description = () => marketModifierDescription(language(), text)
              return <View style={{ gap: 2 }}>
                <Text style={{ color: '#b7b7ff', fontSize: 14 }}>{marketModifier(t, text)}</Text>
                <If when={description()}><Text style={{ color: '#bababa', fontSize: 12 }}>{description()}</Text></If>
              </View>
            })}
          </View>)}
          <If when={hint()?.affixTiers?.length}>
            <View style={detailSection}>
              <Caption value={t('equipment.affixTiers')} />
              {(hint()?.affixTiers ?? []).map((tier) => <Text style={{ color: '#b7b7ff', fontSize: 14 }}>{tier}</Text>)}
            </View>
          </If>
          <View style={detailSection}>
            <Caption value={t('equipment.equipmentSources')} />
            {(hint()?.sources ?? []).map((source) => <Caption value={source} />)}
            <If when={hint()?.tags.length}>
              <Caption value={t('equipment.tagsLabel') + (hint()?.tags ?? []).join(' · ')} />
            </If>
            <If when={hint()?.note}>
              <Caption value={t('equipment.noteLabel') + hint()?.note} />
            </If>
          </View>
          <If when={hint()?.text && !hint()?.snapshot}>
            <View style={detailSection}>
              <Caption value={t('equipment.itemText')} />
              <Text style={{ color: '#eef3fc', fontSize: 13 }}>{hint()?.text ?? ''}</Text>
            </View>
          </If>
        </Scroll>
      </If>
    </View>
  }

  return (target: EquipmentDetailTarget) => {
    selected.set(target)
    try {
      const window = Window.get(windowId) ?? Window.open(() => <DetailWindow />, {
        id: windowId, kind: 'panel', level: 'floating', parent: 'main', title: title(),
        defaultSize: { width: 500, height: 426 }, defaultPosition: 'center',
        minSize: { width: 360, height: 265 }, movable: true, resizable: true, activate: true,
        closeOnPress: true, closeOnEscape: true, closeOnBlur: false,
      })
      window.focus()
    } catch (error) {
      selected.set(null)
      reportError(error)
    }
  }
}
