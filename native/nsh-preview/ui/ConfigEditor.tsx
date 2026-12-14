import { fetchPlannerAsset } from './plannerAsset'
import { cleanup, computed, effect, Scroll, signal, Text, View } from 'nsh'
import { Button, Checkbox } from 'nsh/base'
import { getPobXmlDirectChildren, type PobXmlElement } from '@/engine/pobXmlAst'
import { localizeCalculationConfigOption } from '@/i18n/configurationTranslations'
import { parseCsvRows, type Language } from '@/i18n/translationLoader'
import type { CalculationConfigOption, CalculationConfigValue } from '@/types/calc'
import { Action, Field, row } from './controls'
import type { EditorProps, Translate } from './editors'
import { focusRing } from './WorkbenchShell'
import { editConfigSets, type ConfigSetEdit } from './ConfigEditorModel'
import type { PobBuildObject } from '@/engine/pobBuildObject'

declare const __SUPERPOE_NSH_TREE__: boolean

interface ConfigEntry {
  key: string
  section: string
  label: string
  sourceLabel: string
  sourceTooltip?: string
  option?: CalculationConfigOption
  input?: PobXmlElement
}

const importedConfigs = new WeakMap<PobBuildObject, string>()

export function importedConfig(object: PobBuildObject): string {
  let xml = importedConfigs.get(object)
  if (!xml) {
    xml = object.toXml()
    importedConfigs.set(object, xml)
  }
  return xml
}

function displayTitle(value: string): string {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_entity, name: string) => entities[name])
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

function sectionLabel(section: string, t: Translate): string {
  switch (section) {
    case 'General': return t('General', '通用', '一般', '일반')
    case 'Skill Options': return t('Skill Options', '技能选项', '技能選項', '스킬 옵션')
    case 'When In Combat': return t('When In Combat', '战斗状态', '戰鬥狀態', '전투 중')
    case 'For Effective DPS': return t('For Effective DPS', '有效 DPS', '有效 DPS', '유효 DPS')
    case 'Enemy Stats': return t('Enemy Stats', '敌人数据', '敵人資料', '적 능력치')
    case 'Custom Modifiers': return t('Custom Modifiers', '自定义修正', '自訂修正', '사용자 지정 보정')
    case 'Quest Rewards': return t('Quest Rewards', '剧情奖励', '任務獎勵', '퀘스트 보상')
    case '__imported': return t('Imported values', '导入的配置', '匯入的設定', '가져온 설정')
    default: return section
  }
}

function ConfigRow(props: {
  entry: ConfigEntry; setId: string; locked: boolean; t: Translate; compact: boolean
  apply: (value: CalculationConfigValue | undefined) => void; reject: (error: string) => void
}) {
  const option = () => props.entry.option
  const value = () => configValue(props.entry.input) ?? option()?.value ?? option()?.defaultValue
  const isCheck = () => option()?.type === 'check' || (!option() && typeof value() === 'boolean')
  const isList = () => option()?.type === 'list'
  const isText = () => option()?.type === 'text'
  const isNumber = () => typeof value() === 'number' || ['count', 'countAllowZero', 'integer', 'float'].includes(option()?.type || '')
  const expanded = signal(false)
  const draft = signal('')
  effect(() => { props.setId; props.entry.key; draft.set(String(value() ?? '')) })
  const selectedChoice = () => option()?.choices?.find(choice => choice.value === value())
  const applyDraft = () => {
    if (props.locked || draft() === String(value() ?? '')) return
    if (isNumber()) {
      const number = Number(draft())
      if (!draft().trim() || !Number.isFinite(number) || (option()?.type !== 'float' && !!option() && !Number.isInteger(number))) {
        props.reject(props.t('Invalid numeric configuration value', '配置数值无效', '設定數值無效', '설정 숫자가 올바르지 않습니다'))
        return
      }
      props.apply(number)
    } else props.apply(draft())
  }
  const reset = () => props.t('Use PoB default', '使用 PoB 默认值', '使用 PoB 預設值', 'PoB 기본값 사용')
  const label = () => props.entry.label || props.entry.key
  return <View tooltip={option()?.tooltip} style={{ width: props.compact || isText() ? '100%' : '49%', minWidth: 0,
    borderBottomWidth: 1, borderColor: '#2c302c', paddingVertical: 9, paddingHorizontal: 2, gap: 6 }}>
    <View style={{ flexDirection: props.compact && !isCheck() ? 'column' : 'row', alignItems: props.compact && !isCheck() ? 'stretch' : 'center', gap: 10 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: option()?.valid === false ? '#d89581' : props.entry.input ? '#80c7ba' : '#d1c8b5', fontSize: 13 }}>{label()}</Text>
        <Text style={{ color: '#777d71', fontSize: 10 }}>{props.entry.key}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, width: props.compact && !isCheck() ? '100%' : isCheck() ? undefined : isText() ? '58%' : 180 }}>
        <If when={isCheck()}>
          <Checkbox accessibilityLabel={label()} checked={Boolean(value())} disabled={props.locked}
            onChange={({ checked }) => props.apply(checked)}
            style={{ width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
              borderColor: '#76684b', backgroundColor: value() ? '#655331' : '#101411', borderRadius: 2 }}>
            <Text style={{ color: '#f0dcab', fontSize: 14 }}>{value() ? '✓' : ''}</Text>
          </Checkbox>
        </If>
        <If when={isList()}>
          <Button accessibilityLabel={label()} disabled={props.locked || !option()?.choices?.length}
            onPress={() => expanded.set(!expanded())} focusVisibleStyle={focusRing}
            style={{ flex: 1, minWidth: 0, minHeight: 32, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center',
              justifyContent: 'space-between', gap: 4, borderWidth: 1, borderColor: '#514a39', backgroundColor: '#0b0d0c' }}>
            <Text style={{ flex: 1, color: '#e0d5bf', fontSize: 12, numberOfLines: 1 }}>{selectedChoice()?.label ?? String(value() ?? '—')}</Text>
            <Text style={{ color: '#b6a77f', fontSize: 12 }}>{expanded() ? '▴' : '▾'}</Text>
          </Button>
        </If>
        <If when={!isCheck() && !isList()}>
          <Field label={label()} value={draft()} onChange={draft.set} onSubmit={isText() ? undefined : applyDraft}
            multiline={isText()} minHeight={isText() ? 90 : 32} disabled={props.locked} placeholder={String(option()?.placeholder ?? '')} />
          <If when={!isText()}><Action label={props.t('Apply', '应用', '套用', '적용')} disabled={props.locked || draft() === String(value() ?? '')} onPress={applyDraft} /></If>
        </If>
        <If when={props.entry.input}>
          <Action label="↶" accessibilityLabel={reset() + ': ' + label()} disabled={props.locked} onPress={() => props.apply(undefined)} />
        </If>
      </View>
    </View>
    <If when={isText()}>
      <View style={{ ...row, justifyContent: 'flex-end' }}><Action label={props.t('Apply', '应用', '套用', '적용')}
        disabled={props.locked || draft() === String(value() ?? '')} onPress={applyDraft} /></View>
    </If>
    <If when={isList() && expanded()}>
      <View style={{ ...row, paddingLeft: 8, paddingBottom: 3 }}>
        {option()?.choices?.map(choice => <Action label={choice.label} selected={choice.value === value()} disabled={props.locked}
          onPress={() => { props.apply(choice.value); expanded.set(false) }} />)}
      </View>
    </If>
  </View>
}

export function ConfigEditor(props: EditorProps & {
  options: CalculationConfigOption[]; reject: (error: string) => void; restore?: (xml: string) => boolean
}) {
  const { t } = props
  const config = computed(() => { props.revision; return getPobXmlDirectChildren(props.object.root, 'Config')[0] })
  const sets = computed(() => config() ? getPobXmlDirectChildren(config()!, 'ConfigSet') : [])
  const active = () => {
    props.revision
    return sets().find(set => Number(set.attrib.id) === (Number(config()?.attrib.activeConfigSet) || 1)) || sets()[0] || config()
  }
  const inputs = computed(() => active() ? getPobXmlDirectChildren(active()!, 'Input') : [])
  const search = signal('')
  const title = signal('')
  const deleting = signal(false)
  importedConfig(props.object)
  effect(() => {
    title.set(displayTitle(active()?.attrib.title || t('Default', '默认', '預設', '기본')))
    deleting.set(false)
  })
  function changeSet(edit: ConfigSetEdit) {
    if (props.locked || !props.restore) return
    try {
      props.restore(editConfigSets(props.object.toXml(), importedConfig(props.object), edit))
    } catch (error) {
      props.reject(error instanceof Error ? error.message : String(error))
    }
  }
  const showAll = signal(false)
  const width = signal(1000)
  // The config pane only needs option labels, not every passive and stat
  // template. Keep this small table separate from the full planner dictionary.
  const labels = signal(new Map<string, string>())
  effect(() => {
    const language = t('en', 'zh-rCN', 'zh-rTW', 'ko-KR') as Language
    labels.set(new Map())
    if (!__SUPERPOE_NSH_TREE__ || language === 'en') return
    let active = true
    cleanup(() => { active = false })
    void fetchPlannerAsset(`/data/Translate/${language}/ConfigOptions.csv`).then(async response => {
      if (!active || !response.ok) return
      const dictionary = new Map<string, string>()
      for (const [key, value] of parseCsvRows(await response.text())) {
        if (key && value && !dictionary.has(key.trim())) dictionary.set(key.trim(), value)
      }
      if (active) labels.set(dictionary)
    }).catch(() => { /* Missing translations retain the upstream labels. */ })
  })
  const entries = computed(() => {
    const language = t('en', 'zh-rCN', 'zh-rTW', 'ko-KR') as Language
    const dictionary = labels()
    const translate = (text: string) => dictionary.get(text.trim()) ?? text.split('\n').map(line => dictionary.get(line.trim()) ?? line).join('\n')
    const values = new Map(inputs().map(input => [input.attrib.name, input]))
    const result: ConfigEntry[] = []
    for (const original of props.options) {
      const input = values.get(original.key)
      values.delete(original.key)
      if (!showAll() && (!original.valid || !original.visible) && !input) continue
      const option = localizeCalculationConfigOption(original, language, translate)
      result.push({ key: option.key, section: option.section || 'General', label: option.label || option.key,
        sourceLabel: original.label || original.key, sourceTooltip: original.tooltip, option, input })
    }
    for (const [key, input] of values) result.push({ key, section: '__imported', label: key, sourceLabel: key, input })
    const filter = search().trim().toLowerCase()
    return filter ? result.filter(entry => [entry.key, entry.label, entry.sourceLabel, entry.option?.tooltip, entry.sourceTooltip]
      .some(value => value?.toLowerCase().includes(filter))) : result
  })
  const sections = computed(() => {
    const groups = new Map<string, ConfigEntry[]>()
    for (const entry of entries()) {
      const group = groups.get(entry.section) || []
      group.push(entry)
      groups.set(entry.section, group)
    }
    return [...groups].map(([name, options]) => ({ name, options }))
  })
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#101412' }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <View style={{ minHeight: 76, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#343731',
      backgroundColor: '#171a17', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ gap: 3, flex: 1 }}>
        <Text style={{ color: '#919b91', fontSize: 11 }}>{t('Skill damage calculation conditions', '技能伤害计算条件', '技能傷害計算條件', '스킬 피해 계산 조건')}</Text>
        <Text style={{ color: '#e1d6bd', fontSize: 21 }}>{t('Damage configuration', '伤害配置', '傷害設定', '피해 설정')}</Text>
      </View>
      <Text style={{ color: '#a9b2a4', fontSize: 12 }}>{t(`${entries().length} options`, `${entries().length} 项配置`, `${entries().length} 項設定`, `옵션 ${entries().length}개`)}</Text>
    </View>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#30342e' }}>
        <Text style={{ color: '#a8ac9f', fontSize: 12 }}>{t('Configuration set', '配置方案', '設定方案', '설정 세트')}</Text>
        {sets().map(set => <Action label={displayTitle(set.attrib.title || 'Config ' + set.attrib.id)} selected={set === active()} disabled={props.locked}
          onPress={() => props.apply({ type: 'set-attribute-selector', selector: { elem: 'Config' },
            name: 'activeConfigSet', value: set.attrib.id, section: 'config' })} />)}
      </View>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#30342e' }}>
        <View style={{ minWidth: 180, maxWidth: 260, flexGrow: 1 }}>
          <Field label={t('Configuration name', '方案名称', '方案名稱', '설정 이름')} value={title()} onChange={title.set}
            disabled={props.locked || !props.restore} onSubmit={() => changeSet({ type: 'rename', title: title() })} />
        </View>
        <Action label={t('Rename', '重命名', '重新命名', '이름 변경')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'rename', title: title() })} />
        <Action label={t('New', '新建', '新增', '새로 만들기')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'create', title: t(`Config ${sets().length + 1}`, `配置 ${sets().length + 1}`, `設定 ${sets().length + 1}`, `설정 ${sets().length + 1}`), duplicate: false })} />
        <Action label={t('Duplicate', '复制', '複製', '복제')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'create', title: t(`Config ${sets().length + 1}`, `配置 ${sets().length + 1}`, `設定 ${sets().length + 1}`, `설정 ${sets().length + 1}`), duplicate: true })} />
        <Action label={deleting() ? t('Confirm delete', '确认删除', '確認刪除', '삭제 확인') : t('Delete', '删除', '刪除', '삭제')}
          disabled={props.locked || !props.restore || sets().length <= 1} onPress={() => deleting() ? changeSet({ type: 'delete' }) : deleting.set(true)} />
        <If when={deleting()}><Action label={t('Cancel', '取消', '取消', '취소')} onPress={() => deleting.set(false)} /></If>
        <Action label={t('Restore imported', '恢复导入值', '恢復匯入值', '가져온 값 복원')}
          disabled={props.locked || !props.restore} onPress={() => changeSet({ type: 'restore' })} />
      </View>
    <View style={{ ...row, flexWrap: 'wrap', gap: 12, paddingHorizontal: 18, paddingVertical: 10,
      borderBottomWidth: 1, borderColor: '#30342e', backgroundColor: '#121613' }}>
      <View style={{ flexGrow: 1, minWidth: 180, maxWidth: 520 }}>
        <Field label={t('Search configuration', '搜索配置项', '搜尋設定項', '설정 검색')}
          placeholder={t('Search options or keys', '搜索配置名称或键', '搜尋設定名稱或鍵', '옵션 또는 키 검색')}
          value={search()} onChange={search.set} />
      </View>
      <Checkbox accessibilityLabel={t('Show all configurations', '显示全部配置', '顯示所有設定', '모든 설정 표시')} checked={showAll()}
        onChange={({ checked }) => showAll.set(checked)}
        style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
          borderColor: '#76684b', backgroundColor: showAll() ? '#655331' : '#101411' }}>
        <Text style={{ color: '#f0dcab', fontSize: 13 }}>{showAll() ? '✓' : ''}</Text>
      </Checkbox>
      <Text style={{ color: '#b3bcae', fontSize: 12 }}>{t('Show all configurations', '显示全部配置', '顯示所有設定', '모든 설정 표시')}</Text>
    </View>
    <Scroll style={{ flex: 1, minHeight: 0 }}>
      {sections().map(section => <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 18, minHeight: 43,
          borderBottomWidth: 1, borderColor: '#343830', backgroundColor: '#1a1e1a' }}>
          <Text style={{ color: '#d8cfb9', fontSize: 14 }}>{sectionLabel(section.name, t)}</Text>
          <View style={{ minWidth: 24, paddingHorizontal: 5, paddingVertical: 2, alignItems: 'center', backgroundColor: '#343a34', borderRadius: 2 }}>
            <Text style={{ color: '#b2bbad', fontSize: 10 }}>{String(section.options.length)}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 18 }}>
          {section.options.map(entry => <ConfigRow entry={entry} setId={active()?.attrib.id || ''} locked={props.locked} t={t}
            compact={width() < 850} reject={props.reject}
            apply={value => props.apply({ type: 'set-config-input', name: entry.key, value, section: 'config' })} />)}
        </View>
      </View>)}
      <If when={entries().length === 0}>
        <View style={{ padding: 30, alignItems: 'center' }}>
          <Text style={{ color: '#9ba69a', fontSize: 13 }}>{props.options.length || inputs().length
            ? t('No matching configuration options', '没有匹配的配置项', '沒有符合的設定項目', '일치하는 설정 옵션이 없습니다')
            : t('Calculate to load available configuration options.', '计算后加载可用配置项。', '計算後載入可用設定項。', '계산 후 사용 가능한 설정이 표시됩니다.')}</Text>
        </View>
      </If>
    </Scroll>
  </View>
}
