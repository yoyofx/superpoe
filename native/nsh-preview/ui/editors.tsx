import { Menu } from 'nsh/desktop'
import { Clipboard, cleanup, computed, effect, Image, Scroll, signal, Text, View } from 'nsh'
import type { EquipmentItem } from '@/types/equipment'
import { fitPaperDoll, getActivePaperDollSlots, PAPER_DOLL_SLOTS } from '@/engine/paperDollLayout'
import { CharacterSummary, EquipmentAffixSummary, type EquipmentCalculation } from './EquipmentSummary'
import { EquipmentReplacementPicker, type ReplacementContext } from './EquipmentReplacementPicker'
import { parseEquipmentObject } from '@/engine/equipment'
import { Command } from './WorkbenchShell'
import { PaperDoll, slotLabel } from './PaperDoll'
import background from '../../../public/assets/ui/workbench/page-bg-21pjpjtV.jpg'
import type { PobBuildCommand, PobBuildObject } from '@/engine/pobBuildObject'
import { Action, Caption, EditField, row } from './controls'

export type Translate = (en: string, zhCN: string, zhTW: string, koKR: string) => string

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
  const slot = () => active()?.slots.find((entry) => entry.name === slotName())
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
      if (status === 'failed') props.reject(t('Copy failed', '复制失败', '複製失敗', '복사 실패'))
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
      { label: t('Copy item', '复制装备', '複製裝備', '장비 복사'), disabled: empty, onSelect: safe(copySlot) },
      { label: t('Check slot price', '槽位查价', '欄位查價', '슬롯 시세 확인'), disabled: empty || !props.onPrice, onSelect: safe(() => useSlot(props.onPrice)) },
      { label: t('Find better', '找到更好', '找到更好', '더 좋은 장비 찾기'), disabled: empty || !props.onFindBetter, onSelect: safe(() => useSlot(props.onFindBetter)) },
      { label: t('Favorite item', '收藏装备', '收藏裝備', '장비 저장'), disabled: empty || !props.onFavorite, onSelect: safe(() => useSlot(props.onFavorite)) },
      { label: t('Replace from library', '从仓库更换', '從倉庫更換', '보관함에서 교체'), disabled: !props.replacement || !getActivePaperDollSlots(active()?.useSecondWeaponSet ? 2 : 1).some(entry => entry.slotName === name), onSelect: safe(() => picking.set(true)) },
    ])
  }
  const selected = () => equipment()?.itemsById[slot()?.itemId ?? '']
  const extraSlots = computed(() => active()?.slots.filter(entry => !PAPER_DOLL_SLOTS.some(layout => layout.slotName === entry.name)) ?? [])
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
    borderBottomWidth: 1, borderColor: '#433c2e', backgroundColor: '#10120fde' } as const
  const title = { flex: 1, minWidth: 0, fontSize: 15, color: '#e6d3a1', numberOfLines: 1 } as const
  const characterLabel = () => t('Character stats', '角色属性', '角色屬性', '캐릭터 능력치')
  return <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: '#080a0a', overflow: 'hidden' }}
    onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <Image src={background} style={{ position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', opacity: 0.16, objectFit: 'cover', pointerEvents: 'none' }} />
    <If when={!stacked() || showSummary()}>
      <View style={{ width: stacked() ? '100%' : 260, borderRightWidth: 1, borderColor: '#433c2e', backgroundColor: '#0e100e' }}>
        <View style={header}>
          <Action label={t('Character', '人物', '人物', '캐릭터')} accessibilityLabel={characterLabel()} selected={view() === 'character'} onPress={() => view.set('character')} />
          <Action label={t('Offence', '进攻', '攻擊', '공격')} accessibilityLabel={t('Offence affixes', '进攻词缀', '攻擊詞綴', '공격 속성')} selected={view() === 'offence'} onPress={() => view.set('offence')} />
          <Action label={t('Defence', '防御', '防禦', '방어')} accessibilityLabel={t('Defence affixes', '防御词缀', '防禦詞綴', '방어 속성')} selected={view() === 'defence'} onPress={() => view.set('defence')} />
          <If when={stacked()}><Command compact icon="X" label={t('Close stats', '关闭属性', '關閉屬性', '능력치 닫기')} onPress={() => showSummary.set(false)} /></If>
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
          <Text style={title}>{t('Equipment', '装备', '裝備', '장비')}</Text>
          <If when={active()}>
            <Text style={{ color: '#ac9e7e', fontSize: 12 }}>{t('Weapon set', '武器组', '武器組', '무기 세트')}</Text>
            <Action label="I" accessibilityLabel="Weapon set I" selected={!active()?.useSecondWeaponSet} disabled={props.locked} onPress={() => switchSet(false)} />
            <Action label="II" accessibilityLabel="Weapon set II" selected={active()?.useSecondWeaponSet} disabled={props.locked} onPress={() => switchSet(true)} />
          </If>
        </View>
        <View style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => stage.set(bounds.size)}>
          <Scroll style={{ flex: 1 }}><View style={{ padding: 10, gap: 10 }}>
            <View style={{ ...row, justifyContent: 'center' }}>
              {(equipment()?.itemSets || []).map(set => <Action label={set.title} selected={set.id === active()?.id}
                disabled={props.locked} onPress={() => selectSet(set.id, set.useSecondWeaponSet)} />)}
            </View>
            <If when={active()} else={<Caption value={t('No equipment set in this build.', '当前构筑暂无装备方案。', '目前構築暫無裝備方案。', '장비 세트가 없습니다.')} />}>
              <View style={{ alignSelf: 'center', width: fitPaperDoll(stage().width - 24, Math.max(300, stage().height - (extraSlots().length ? 108 : 68))).width }}>
                <PaperDoll set={active()!} items={equipment()!.itemsById} selected={slotName()} select={slotName.set} menu={slotMenu} switchSet={switchSet} locked={props.locked} t={t} />
              </View>
              <If when={extraSlots().length}>
                <View style={{ ...row, justifyContent: 'center' }}>
                  <Caption value={t('Other slots', '其他槽位', '其他欄位', '기타 슬롯')} />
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
        borderLeftWidth: 1, borderColor: '#59492d', backgroundColor: '#0e100e' }}>
        <View style={header}>
          <Text style={title}>{slotLabel(slotName(), t)}</Text>
          <Command compact icon="X" label={t('Close slot', '关闭槽位', '關閉欄位', '슬롯 닫기')} onPress={() => slotName.set('')} />
        </View>
        <Scroll style={{ flex: 1 }}><View style={{ gap: 12, padding: 12 }}>
          <If when={selected()} else={<Caption value={t('Empty slot', '空槽位', '空欄位', '빈 슬롯')} />}>
            <View style={{ gap: 5, padding: 11, backgroundColor: '#171712', borderWidth: 1, borderColor: '#494231' }}>
              <Text style={{ color: '#edcd87', fontSize: 17 }}>{selected()?.name}</Text>
              <Text style={{ color: '#c2b59a', fontSize: 12 }}>{[selected()?.rarity, selected()?.baseType,
                selected()?.itemLevel && 'iLv. ' + selected()?.itemLevel, selected()?.quality && t('Quality ', '品质 ', '品質 ', '퀄리티 ') + selected()?.quality].filter(Boolean).join(' · ')}</Text>
              {(selected()?.modifiers ?? []).map(mod => <Text style={{ fontSize: 13, color: mod.group === 'implicit' ? '#9fc4be' : '#a7afe0' }}>{mod.text}</Text>)}
            </View>
          </If>
          <View style={row}>
            <Action label={t('Copy item', '复制装备', '複製裝備', '장비 복사')} disabled={!slotRaw()} onPress={copySlot} />
            <If when={props.onPrice}>
              <Action label={t('Check slot price', '槽位查价', '欄位查價', '슬롯 시세 확인')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onPrice)} />
            </If>
            <If when={props.replacement && active() && getActivePaperDollSlots(active()?.useSecondWeaponSet ? 2 : 1).some(entry => entry.slotName === slotName())}>
              <Action label={t('Choose replacement', '选择替换装备', '選擇替代裝備', '교체 장비 선택')} disabled={props.locked || picking()} onPress={() => picking.set(true)} />
            </If>
            <If when={props.onFavorite}>
              <Action label={props.t('Favorite slot equipment', '收藏当前槽位装备', '收藏目前欄位裝備', '현재 슬롯 장비 즐겨찾기')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFavorite)} />
            </If>
            <If when={props.onFindBetter}>
              <Action label={props.t('Find better', '找到更好', '尋找更好', '더 나은 장비 찾기')}
                disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFindBetter)} />
            </If>
          </View>
          <If when={picking() && props.replacement}>
            <EquipmentReplacementPicker t={t} context={props.replacement!} slot={slotName()} locked={props.locked} close={() => picking.set(false)} />
          </If>
          <If when={!picking()}>
            <EditField resetKey={active()?.id + ':' + slotName()} label={props.t('Item ID (0 = empty)', '装备 ID（0 = 清空）', '裝備 ID（0 = 清空）', '아이템 ID (0 = 비움)')}
              value={slot()?.itemId || '0'} applyLabel={props.t('Assign item', '绑定装备', '綁定裝備', '장착')}
              apply={(value) => { try { assign(value) } catch (error) { props.reject(String(error)) } }} disabled={props.locked} />
            <EditField resetKey={active()?.id + ':' + slotName()} label={props.t('PoB item text', 'PoB 装备文本', 'PoB 裝備文字', 'PoB 아이템 텍스트')}
              value={slotRaw() || ''} multiline disabled={props.locked}
              applyLabel={props.t('Replace slot item', '替换栏位装备', '替換欄位裝備', '슬롯 아이템 교체')}
              apply={(raw) => props.apply({ type: 'replace-equipment-slot-raw', itemSetId: active()!.id, slotName: slotName(), raw, section: 'items' })} />
            <Text style={{ color: '#918772', fontSize: 12 }}>{Object.values<EquipmentItem>(equipment()?.itemsById || {}).map(item => item.id + ': ' + item.name).join(' · ')}</Text>
          </If>
        </View></Scroll>
      </View>
    </If>
  </View>
}
