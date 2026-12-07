import { computed, effect, Scroll, signal, View } from 'nsh'
import { parseEquipmentObject } from '@/engine/equipment'
import { parseSkillsObject } from '@/engine/skills'
import { getPobXmlDirectChildren, type PobXmlElement } from '@/engine/pobXmlAst'
import type { PobBuildCommand, PobBuildObject } from '@/engine/pobBuildObject'
import type { CalculationConfigOption, CalculationConfigValue } from '@/types/calc'
import { Action, Caption, EditField, Field, row } from './controls'

export type Translate = (en: string, zhCN: string, zhTW: string, koKR: string) => string

interface EditorProps {
  object: PobBuildObject
  revision: number
  locked: boolean
  apply: (command: PobBuildCommand) => void
  t: Translate
}

export interface FavoriteSlotSelection { equipmentSetId: string; slotName: string; itemId: string; raw: string }

export function EquipmentEditor(props: EditorProps & {
  reject: (error: string) => void; onFavorite?: (selection: FavoriteSlotSelection) => void;
  onFindBetter?: (selection: FavoriteSlotSelection) => void;
}) {
  const equipment = computed(() => { props.revision; return parseEquipmentObject(props.object) })
  const active = () => equipment()?.itemSets.find((set) => set.id === equipment()?.activeItemSetId) || equipment()?.itemSets[0]
  const slotName = signal('')
  const slot = () => active()?.slots.find((entry) => entry.name === slotName())
  const slotRaw = () => props.object.getItemRaw(slot()?.itemId || '')
  const selectSet = (itemSetId: string, useSecondWeaponSet: boolean) => {
    props.apply({ type: 'set-equipment-selection', itemSetId, useSecondWeaponSet, section: 'items' })
    slotName.set('')
  }
  function assign(value: string) {
    const id = value.trim() || '0'
    if (id !== '0' && !Object.hasOwn(equipment()?.itemsById || {}, id)) throw new Error('Unknown item ID')
    props.apply({ type: 'set-equipment-slot', itemSetId: active()!.id, slotName: slotName(), itemId: id, section: 'items' })
  }
  function useSlot(action?: (selection: FavoriteSlotSelection) => void) {
    const set = active()
    const selected = slot()
    const raw = slotRaw()
    if (props.locked || !set || !selected?.itemId || selected.itemId === '0' || !raw) return
    action?.({ equipmentSetId: set.id, itemId: selected.itemId, slotName: selected.name, raw })
  }
  return <Scroll style={{ flex: 1 }}>
    <View style={{ gap: 12 }}>
      <View style={row}>
        {(equipment()?.itemSets || []).map((set) => <Action label={set.title} selected={set.id === active()?.id}
          disabled={props.locked} onPress={() => selectSet(set.id, set.useSecondWeaponSet)} />)}
        <If when={active()}>
          <Action label={active()?.useSecondWeaponSet ? 'Weapon set II' : 'Weapon set I'} disabled={props.locked}
            onPress={() => selectSet(active()!.id, !active()?.useSecondWeaponSet)} />
        </If>
      </View>
      <Caption value={props.t('Choose a slot', '选择装备栏位', '選擇裝備欄位', '장비 슬롯 선택')} />
      <View style={row}>
        {(active()?.slots || []).map((entry) => <Action label={entry.name} selected={slotName() === entry.name}
          onPress={() => slotName.set(entry.name)} />)}
      </View>
      <If when={slot()}>
        <View style={row}>
          <If when={props.onFavorite}>
            <Action label={props.t('Favorite slot equipment', '收藏当前槽位装备', '收藏目前欄位裝備', '현재 슬롯 장비 즐겨찾기')}
              disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFavorite)} />
          </If>
          <If when={props.onFindBetter}>
            <Action label={props.t('Find better', '找到更好', '尋找更好', '더 나은 장비 찾기')}
              disabled={props.locked || slot()?.itemId === '0' || !slotRaw()} onPress={() => useSlot(props.onFindBetter)} />
          </If>
        </View>
        <Caption value={Object.values(equipment()?.itemsById || {}).map((item) => item.id + ': ' + item.name).join(' · ')} />
        <EditField label={props.t('Item ID (0 = empty)', '装备 ID（0 = 清空）', '裝備 ID（0 = 清空）', '아이템 ID (0 = 비움)')}
          value={slot()?.itemId || '0'} applyLabel={props.t('Assign item', '绑定装备', '綁定裝備', '장착')}
          apply={(value) => { try { assign(value) } catch (error) { props.reject(String(error)) } }} disabled={props.locked} />
        <EditField label={props.t('PoB item text', 'PoB 装备文本', 'PoB 裝備文字', 'PoB 아이템 텍스트')}
          value={slotRaw() || ''} multiline disabled={props.locked}
          applyLabel={props.t('Replace slot item', '替换栏位装备', '替換欄位裝備', '슬롯 아이템 교체')}
          apply={(raw) => props.apply({ type: 'replace-equipment-slot-raw', itemSetId: active()!.id, slotName: slotName(), raw, section: 'items' })} />
      </If>
    </View>
  </Scroll>
}

export function SkillEditor(props: EditorProps & { reject: (error: string) => void; focusGroup?: { id: string } }) {
  const skills = computed(() => { props.revision; return parseSkillsObject(props.object) })
  const groupId = signal('')
  const gemIndex = signal(0)
  effect(() => {
    const focus = props.focusGroup
    if (focus) { groupId.set(focus.id); gemIndex.set(0) }
  })
  const group = () => skills().groups.find((item) => item.id === groupId())
  const gem = () => group()?.gems[gemIndex()]
  const groupTarget = () => ({ skillSetId: skills().activeSkillSetId, skillIndex: Number(groupId()) - 1, section: 'skills' })
  const updateGroup = (name: string, value: boolean) => props.apply({
    type: 'update-skill-group', ...groupTarget(), attributes: { [name]: String(value) },
  })
  const updateGem = (name: string, value: string) => props.apply({
    type: 'update-skill-gem', ...groupTarget(), gemIndex: gemIndex(), attributes: { [name]: value },
  })
  const updateInteger = (name: string, value: string) => {
    if (!/^d+$/.test(value) || !Number.isSafeInteger(Number(value)) || (name === 'level' && Number(value) < 1)) {
      props.reject('Invalid gem ' + name)
      return
    }
    updateGem(name, value)
  }
  const applyLabel = () => props.t('Apply', '应用', '套用', '적용')
  return <Scroll style={{ flex: 1 }}>
    <View style={{ gap: 12 }}>
      <View style={row}>
        {skills().skillSets.map((set) => <Action label={set.title} selected={set.id === skills().activeSkillSetId}
          disabled={props.locked} onPress={() => {
            props.apply({ type: 'set-active-skill-set', skillSetId: set.id, section: 'skills' })
            groupId.set('')
          }} />)}
      </View>
      <View style={row}>
        {skills().groups.map((item) => <Action label={item.id + ' · ' + item.gems[0].name} selected={item.id === groupId()}
          onPress={() => { groupId.set(item.id); gemIndex.set(0) }} />)}
      </View>
      <If when={group()}>
        <View style={row}>
          <Action label={props.t('Main skill', '主技能', '主技能', '주 스킬')} selected={groupId() === skills().activeGroupId}
            disabled={props.locked} onPress={() => props.apply({ type: 'set-main-socket-group', groupId: groupId(), section: 'skills' })} />
          <Action label={props.t('Enable group', '启用技能组', '啟用技能組', '스킬 그룹 사용')} selected={group()?.enabled}
            disabled={props.locked} onPress={() => updateGroup('enabled', !group()?.enabled)} />
          <Action label={props.t('Include in Full DPS', '计入总伤害', '計入總傷害', '전체 DPS에 포함')} selected={group()?.includeInFullDps}
            disabled={props.locked} onPress={() => updateGroup('includeInFullDPS', !group()?.includeInFullDps)} />
        </View>
        <View style={row}>
          {group()?.gems.map((item, index) => <Action label={item.name} selected={index === gemIndex()}
            onPress={() => gemIndex.set(index)} />)}
        </View>
        <EditField label={props.t('Gem level', '宝石等级', '寶石等級', '젬 레벨')} value={String(gem()?.level ?? '')}
          applyLabel={applyLabel()} disabled={props.locked} apply={(value) => updateInteger('level', value)} />
        <EditField label={props.t('Gem quality', '宝石品质', '寶石品質', '젬 퀄리티')} value={String(gem()?.quality ?? '')}
          applyLabel={applyLabel()} disabled={props.locked} apply={(value) => updateInteger('quality', value)} />
        <Action label={props.t('Enable gem', '启用宝石', '啟用寶石', '젬 사용')} selected={gem()?.enabled}
          disabled={props.locked} onPress={() => updateGem('enabled', String(!gem()?.enabled))} />
      </If>
    </View>
  </Scroll>
}

function configValue(input?: PobXmlElement): CalculationConfigValue | undefined {
  if (!input) return undefined
  const { number, boolean, string } = input.attrib
  if (number !== undefined) return Number(number)
  if (string !== undefined) {
    const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
    return string.replace(/&(amp|lt|gt|quot|apos);/g, (_entity, name: string) => entities[name])
  }
  if (boolean !== undefined) return boolean === 'true'
}

export function ConfigEditor(props: EditorProps & { options: CalculationConfigOption[]; reject: (error: string) => void }) {
  const config = computed(() => { props.revision; return getPobXmlDirectChildren(props.object.root, 'Config')[0] })
  const sets = computed(() => config() ? getPobXmlDirectChildren(config()!, 'ConfigSet') : [])
  const active = () => {
    props.revision
    return sets().find((set) => Number(set.attrib.id) === (Number(config()?.attrib.activeConfigSet) || 1)) || sets()[0] || config()
  }
  const inputs = computed(() => active() ? getPobXmlDirectChildren(active()!, 'Input') : [])
  const search = signal('')
  const key = signal('')
  const entries = computed(() => {
    const options = new Map(props.options.filter((option) => option.valid && option.visible).map((option) => [option.key, option.label || option.key]))
    for (const input of inputs()) if (!options.has(input.attrib.name)) options.set(input.attrib.name, input.attrib.name)
    const filter = search().trim().toLowerCase()
    return [...options].filter(([id, label]) => (id + ' ' + label).toLowerCase().includes(filter))
  })
  const option = () => props.options.find((item) => item.key === key())
  const input = () => inputs().find((item) => item.attrib.name === key())
  const value = () => configValue(input()) ?? option()?.value ?? option()?.defaultValue
  const update = (value: CalculationConfigValue | undefined) => props.apply({ type: 'set-config-input', name: key(), value, section: 'config' })
  const updateText = (text: string) => {
    if (typeof value() === 'number' || ['count', 'countAllowZero', 'integer', 'float'].includes(option()?.type || '')) {
      const number = Number(text)
      if (!text.trim() || !Number.isFinite(number) || (option()?.type !== 'float' && option() && !Number.isInteger(number))) {
        props.reject('Invalid numeric configuration value')
        return
      }
      update(number)
    } else update(text)
  }

  return <View style={{ flex: 1, gap: 10 }}>
    <View style={row}>
      {sets().map((set) => <Action label={set.attrib.title || 'Config ' + set.attrib.id} selected={set === active()}
        disabled={props.locked} onPress={() => props.apply({ type: 'set-attribute-selector', selector: { elem: 'Config' },
          name: 'activeConfigSet', value: set.attrib.id, section: 'config' })} />)}
    </View>
    <Field label={props.t('Search configuration', '搜索配置项', '搜尋設定項', '설정 검색')} value={search()} onChange={search.set} />
    <If when={key() && (option() || input())}>
      <If when={option()?.type === 'list'}>
        <View style={row}>
          {option()?.choices?.map((choice) => <Action label={choice.label} selected={choice.value === value()}
            disabled={props.locked} onPress={() => update(choice.value)} />)}
        </View>
      </If>
      <If when={option()?.type === 'check' || typeof value() === 'boolean'}>
        <Action label={(option()?.label || key()) + ': ' + String(Boolean(value()))} selected={Boolean(value())}
          disabled={props.locked} onPress={() => update(!value())} />
      </If>
      <If when={option()?.type !== 'list' && option()?.type !== 'check' && typeof value() !== 'boolean'}>
        <EditField label={option()?.label || key()} value={String(value() ?? '')} multiline={option()?.type === 'text'}
          applyLabel={props.t('Apply configuration', '应用配置', '套用設定', '설정 적용')}
          disabled={props.locked} apply={updateText} />
      </If>
      <Action label={props.t('Use PoB default', '使用 PoB 默认值', '使用 PoB 預設值', 'PoB 기본값 사용')}
        disabled={props.locked || !input()} onPress={() => update(undefined)} />
    </If>
    <Scroll style={{ flex: 1 }}><View style={row}>
      {entries().map(([id, label]) => <Action label={label} selected={id === key()} onPress={() => key.set(id)} />)}
      <If when={entries().length === 0}>
        <Caption value={props.t('Calculate to load available configuration options.', '计算后加载可用配置项。', '計算後載入可用設定項。', '계산 후 사용 가능한 설정이 표시됩니다.')} />
      </If>
    </View></Scroll>
  </View>
}
