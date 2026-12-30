import { Menu } from 'nsh/desktop'
import { Clipboard, cleanup, computed, effect, Scroll, signal, Text, View } from 'nsh'
import type { EquipmentItem } from '@/types/equipment'
import { equipmentSlotNamesEqual } from '@/engine/equipmentSlot'
import { fitPaperDoll, getActivePaperDollSlots, PAPER_DOLL_SLOTS } from '@/engine/paperDollLayout'
import { CharacterSummary, EquipmentAffixSummary, type EquipmentCalculation } from './EquipmentSummary'
import { EquipmentReplacementPicker, type ReplacementContext } from './EquipmentReplacementPicker'
import { EquipmentDetails } from './EquipmentDetails'
import { parseEquipmentObject } from '@/engine/equipment'
import { Command } from './WorkbenchShell'
import { PaperDoll, slotLabel } from './PaperDoll'
import type { PobBuildCommand, PobBuildObject } from '@/engine/pobBuildObject'
import { Action, Caption, EditField, row } from './controls'
import type { Translate } from '@/i18n/desktop'

export interface EditorProps {
  object: PobBuildObject
  revision: number
  locked: boolean
  apply: (command: PobBuildCommand) => void
  t: Translate
}

export interface FavoriteSlotSelection { equipmentSetId: string; slotName: string; itemId: string; raw: string }

export function EquipmentEditor(props: EditorProps & EquipmentCalculation & {
  onPrice?: (selection: FavoriteSlotSelection) => void; replacement?: ReplacementContext
  focusSlot?: { id: string }; reject: (error: string) => void; onFavorite?: (selection: FavoriteSlotSelection) => void;
  onFindBetter?: (selection: FavoriteSlotSelection) => void;
}) {
  const equipment = computed(() => { props.revision; return parseEquipmentObject(props.object) })
  const active = () => equipment()?.itemSets.find((set) => set.id === equipment()?.activeItemSetId) || equipment()?.itemSets[0]
  const { t } = props
  const view = signal<'character' | 'offence' | 'defence'>('character')
  const slotName = signal('')
  const picking = signal(false)
  effect(() => {
    props.object
    slotName.set('')
    view.set('character')
  })
  effect(() => {
    if (props.focusSlot) { slotName.set(props.focusSlot.id); view.set('character') }
  })
  effect(() => {
    props.object; props.revision; props.replacement?.realm; slotName(); view()
    picking.set(false)
  })
  const slot = () => active()?.slots.find((entry) => equipmentSlotNamesEqual(entry.name, slotName()))
  const slotRaw = () => { props.revision; return props.object.getItemRaw(slot()?.itemId || '') }
  const selectSet = (itemSetId: string, useSecondWeaponSet: boolean) => {
    props.apply({ type: 'set-equipment-selection', itemSetId, useSecondWeaponSet, section: 'items' })
    slotName.set('')
  }
  function assign(value: string) {
    const id = value.trim() || '0'
    if (id !== '0' && !Object.prototype.hasOwnProperty.call(equipment()?.itemsById || {}, id)) throw new Error('Unknown item ID')
    props.apply({ type: 'set-equipment-slot', itemSetId: active()!.id, slotName: slotName(), itemId: id, section: 'items' })
  }
  function useSlot(action?: (selection: FavoriteSlotSelection) => void) {
    const set = active()
    const selected = slot()
    const raw = slotRaw()
    if (props.locked || !set || !selected?.itemId || selected.itemId === '0' || !raw) return
    action?.({ equipmentSetId: set.id, itemId: selected.itemId, slotName: selected.name, raw })
  }
  function copySlot() {
    const text = slotRaw()
    if (!text) return
    void Clipboard.writeText(text).then(status => {
      if (status === 'failed') props.reject(t('equipment.copyPobFailed'))
    }, reason => props.reject(String(reason)))
  }
  function slotMenu(name: string) {
    if (props.locked) return
    slotName.set(name)
    const selectedRevision = props.revision, object = props.object
    const safe = (run: () => void) => () => {
      if (!props.locked && selectedRevision === props.revision && props.object === object && slotName() === name) run()
    }
    const empty = !slotRaw()
    void Menu.popup([
      { label: t('equipment.copyItem'), disabled: empty, onSelect: safe(copySlot) },
      { label: t('equipment.checkSlotPrice'), disabled: empty || !props.onPrice, onSelect: safe(() => useSlot(props.onPrice)) },
      { label: t('equipment.findBetter'), disabled: empty || !props.onFindBetter, onSelect: safe(() => useSlot(props.onFindBetter)) },
      { label: t('equipment.favoriteItem'), disabled: empty || !props.onFavorite, onSelect: safe(() => useSlot(props.onFavorite)) },
      { label: t('equipment.replaceFromLibrary'), disabled: !props.replacement || !getActivePaperDollSlots(active()?.useSecondWeaponSet ? 2 : 1).some(entry => equipmentSlotNamesEqual(entry.slotName, name)), onSelect: safe(() => picking.set(true)) },
    ])
  }
  const selected = () => equipment()?.itemsById[slot()?.itemId ?? '']
  const extraSlots = computed(() => active()?.slots.filter(entry => !PAPER_DOLL_SLOTS.some(layout => equipmentSlotNamesEqual(layout.slotName, entry.name))) ?? [])
  const width = signal(1100)
  const stage = signal({ width: 700, height: 480 })
  const showSummary = signal(false)
  const stacked = () => width() < 760
  const overlay = () => width() < 1030
  const switchSet = (second: boolean) => {
    const set = active()
    if (set && set.useSecondWeaponSet !== second && !props.locked) selectSet(set.id, second)
  }
  let attempted: { object: PobBuildObject; revision: number } | undefined
  effect(() => {
    if (view() !== 'character' || !active() || props.locked || props.result || props.calculating) return
    const { object, revision } = props
    if (attempted?.object === object && attempted.revision === revision) return
    const timer = setTimeout(() => { attempted = { object, revision }; props.calculate() }, 250)
    cleanup(() => clearTimeout(timer))
  })
  const header = { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, minHeight: 46,
    borderBottomWidth: 1, borderColor: '#262626', backgroundColor: '#101010' } as const
  const title = { flex: 1, minWidth: 0, fontSize: 15, color: '#f1f1f1', numberOfLines: 1 } as const
  const characterLabel = () => t('equipment.characterStats')
  return <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: '#070707', overflow: 'hidden' }}
    onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <If when={!stacked() || showSummary()}>
      <View style={{ width: stacked() ? '100%' : 260, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: '#262626', backgroundColor: '#0d0d0d' }}>
        <View style={header}>
          <Action label={t('equipment.character')} accessibilityLabel={characterLabel()} selected={view() === 'character'} onPress={() => view.set('character')} />
          <Action label={t('equipment.offence')} accessibilityLabel={t('equipment.offenceAffixes')} selected={view() === 'offence'} onPress={() => view.set('offence')} />
          <Action label={t('stats.defence')} accessibilityLabel={t('equipment.defenceAffixes')} selected={view() === 'defence'} onPress={() => view.set('defence')} />
          <If when={stacked()}><Command compact icon="X" label={t('common.closeStats')} onPress={() => showSummary.set(false)} /></If>
        </View>
        <Scroll style={{ flex: 1 }}>
          <If when={view() === 'character'} else={<EquipmentAffixSummary t={t} equipment={equipment()} view={view() === 'offence' ? 'offence' : 'defence'} />}>
            <CharacterSummary t={t} locked={props.locked} result={props.result} calculate={props.calculate} calculating={props.calculating} />
          </If>
        </Scroll>
      </View>
    </If>
    <If when={!stacked() || !showSummary()}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={header}>
          <If when={stacked()}><Command compact icon="ChartNoAxesCombined" label={characterLabel()} onPress={() => showSummary.set(true)} /></If>
          <Text style={title}>{t('toolbar.equipment')}</Text>
          <If when={active()}>
            <Text style={{ color: '#bababa', fontSize: 12 }}>{t('equipment.weaponSetLabel')}</Text>
            <Action label="I" accessibilityLabel={t('build.weaponSetNumber', { number: 'I' })} selected={!active()?.useSecondWeaponSet} disabled={props.locked} onPress={() => switchSet(false)} />
            <Action label="II" accessibilityLabel={t('build.weaponSetNumber', { number: 'II' })} selected={active()?.useSecondWeaponSet} disabled={props.locked} onPress={() => switchSet(true)} />
          </If>
        </View>
        <View style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => stage.set(bounds.size)}>
          <Scroll style={{ flex: 1 }}><View style={{ padding: 10, gap: 10 }}>
            <View style={{ ...row, justifyContent: 'center' }}>
              {(equipment()?.itemSets || []).map(set => <Action label={set.title} selected={set.id === active()?.id}
                disabled={props.locked} onPress={() => selectSet(set.id, set.useSecondWeaponSet)} />)}
            </View>
            <If when={active()} else={<Caption value={t('equipment.noEquipmentSetInThisBuild')} />}>
              <View style={{ alignSelf: 'center', width: fitPaperDoll(stage().width - 24, Math.max(300, stage().height - (extraSlots().length ? 108 : 68))).width }}>
                <PaperDoll set={active()!} items={equipment()!.itemsById} selected={slotName()} select={slotName.set} menu={slotMenu} switchSet={switchSet} locked={props.locked} t={t} />
              </View>
              <If when={extraSlots().length}>
                <View style={{ ...row, justifyContent: 'center' }}>
                  <Caption value={t('equipment.otherSlots')} />
                  {extraSlots().map(entry => <Action label={entry.name} selected={slotName() === entry.name} onPress={() => slotName.set(entry.name)} />)}
                </View>
              </If>
            </If>
          </View></Scroll>
        </View>
      </View>
    </If>
    <If when={slot() && (!stacked() || !showSummary())}>
      <View style={{ ...(overlay() ? { position: 'absolute', top: 0, bottom: 0, right: 0 } : {}), width: Math.min(width(), overlay() ? 390 : Math.min(400, width() * 0.33)),
        borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: '#262626', backgroundColor: '#0d0d0d' }}>
        <View style={header}>
          <Text style={title}>{slotLabel(slotName(), t)}</Text>
          <Command compact icon="X" label={t('equipment.closeSlot')} onPress={() => slotName.set('')} />
        </View>
        <Scroll style={{ flex: 1 }}><View style={{ gap: 12, padding: 12 }}>
          <If when={selected()} else={<Caption value={t('equipment.emptySlot')} />}>
            <EquipmentDetails item={selected()!} set={active()!} items={equipment()!.itemsById} slotName={slotName()}
              object={props.object} revision={props.revision} t={t} />
          </If>
          <View style={row}>
            <Action label={t('equipment.copyItem')} disabled={!slotRaw()} onPress={copySlot} />
            <If when={props.onPrice}>
              <Action label={t('equipment.checkSlotPrice')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onPrice)} />
            </If>
            <If when={props.replacement && active() && getActivePaperDollSlots(active()?.useSecondWeaponSet ? 2 : 1).some(entry => equipmentSlotNamesEqual(entry.slotName, slotName()))}>
              <Action label={t('equipment.chooseReplacement')} disabled={props.locked || picking()} onPress={() => picking.set(true)} />
            </If>
            <If when={props.onFavorite}>
              <Action label={props.t('equipment.favoriteSlotEquipment')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFavorite)} />
            </If>
            <If when={props.onFindBetter}>
              <Action label={props.t('equipment.findBetter')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFindBetter)} />
            </If>
          </View>
          <If when={picking() && props.replacement}>
            <EquipmentReplacementPicker t={t} context={props.replacement!} slot={slotName()} locked={props.locked} close={() => picking.set(false)} />
          </If>
          <If when={!picking()}>
            <EditField resetKey={active()?.id + ':' + slotName()} label={props.t('equipment.itemId0Empty')}
              value={slot()?.itemId || '0'} applyLabel={props.t('equipment.assignItem')}
              apply={(value) => { try { assign(value) } catch (error) { props.reject(String(error)) } }} disabled={props.locked} />
            <EditField resetKey={active()?.id + ':' + slotName()} label={props.t('equipment.pobItemText')}
              value={slotRaw() || ''} multiline disabled={props.locked}
              applyLabel={props.t('equipment.replaceSlotItem')}
              apply={(raw) => props.apply({ type: 'replace-equipment-slot-raw', itemSetId: active()!.id, slotName: slotName(), raw, section: 'items' })} />
            <Text style={{ color: '#aaaaaa', fontSize: 12 }}>{Object.values<EquipmentItem>(equipment()?.itemsById || {}).map(item => item.id + ': ' + item.name).join(' · ')}</Text>
          </If>
        </View></Scroll>
      </View>
    </If>
  </View>
}
