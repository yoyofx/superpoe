import { fetchPlannerAsset } from './plannerAsset'
import { cleanup, computed, effect, Scroll, signal, Text, View } from 'nsh'
import { Button, Checkbox } from 'nsh/base'
import { getPobXmlDirectChildren, type PobXmlElement } from '@/engine/pobXmlAst'
import { localizeCalculationConfigOption } from '@/i18n/configurationTranslations'
import { parseCsvRows } from '@/i18n/translationLoader'
import type { CalculationConfigOption, CalculationConfigValue } from '@/types/calc'
import { Action, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { EditorProps } from './editors'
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
    case 'General': return t('build.general')
    case 'Skill Options': return t('build.skillOptions')
    case 'When In Combat': return t('build.whenInCombat')
    case 'For Effective DPS': return t('build.forEffectiveDps')
    case 'Enemy Stats': return t('build.enemyStats')
    case 'Custom Modifiers': return t('build.customModifiers')
    case 'Quest Rewards': return t('build.questRewards')
    case '__imported': return t('build.importedValues')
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
        props.reject(props.t('build.invalidNumericConfigurationValue'))
        return
      }
      props.apply(number)
    } else props.apply(draft())
  }
  const reset = () => props.t('build.usePoBDefault')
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
              justifyContent: 'space-between', gap: 4, borderWidth: 1, borderColor: '#333333', backgroundColor: '#0a0a0a' }}>
            <Text style={{ flex: 1, color: '#f1f1f1', fontSize: 12, numberOfLines: 1 }}>{selectedChoice()?.label ?? String(value() ?? '—')}</Text>
            <Text style={{ color: '#b6a77f', fontSize: 12 }}>{expanded() ? '▴' : '▾'}</Text>
          </Button>
        </If>
        <If when={!isCheck() && !isList()}>
          <Field label={label()} value={draft()} onChange={draft.set} onSubmit={isText() ? undefined : applyDraft}
            multiline={isText()} minHeight={isText() ? 90 : 32} disabled={props.locked} placeholder={String(option()?.placeholder ?? '')} />
          <If when={!isText()}><Action label={props.t('common.apply')} disabled={props.locked || draft() === String(value() ?? '')} onPress={applyDraft} /></If>
        </If>
        <If when={props.entry.input}>
          <Action label="↶" accessibilityLabel={reset() + ': ' + label()} disabled={props.locked} onPress={() => props.apply(undefined)} />
        </If>
      </View>
    </View>
    <If when={isText()}>
      <View style={{ ...row, justifyContent: 'flex-end' }}><Action label={props.t('common.apply')}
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
    title.set(displayTitle(active()?.attrib.title || t('build.default')))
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
    const language = t.language()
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
    const language = t.language()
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
        <Text style={{ color: '#919b91', fontSize: 11 }}>{t('build.skillDamageCalculationConditions')}</Text>
        <Text style={{ color: '#e1d6bd', fontSize: 21 }}>{t('build.damageConfiguration')}</Text>
      </View>
      <Text style={{ color: '#a9b2a4', fontSize: 12 }}>{t('build.optionCount', { count: entries().length })}</Text>
    </View>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#30342e' }}>
        <Text style={{ color: '#a8ac9f', fontSize: 12 }}>{t('build.configurationSet')}</Text>
        {sets().map(set => <Action label={displayTitle(set.attrib.title || 'Config ' + set.attrib.id)} selected={set === active()} disabled={props.locked}
          onPress={() => props.apply({ type: 'set-attribute-selector', selector: { elem: 'Config' },
            name: 'activeConfigSet', value: set.attrib.id, section: 'config' })} />)}
      </View>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 9, borderBottomWidth: 1, borderColor: '#30342e' }}>
        <View style={{ minWidth: 180, maxWidth: 260, flexGrow: 1 }}>
          <Field label={t('build.configurationName')} value={title()} onChange={title.set}
            disabled={props.locked || !props.restore} onSubmit={() => changeSet({ type: 'rename', title: title() })} />
        </View>
        <Action label={t('common.rename')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'rename', title: title() })} />
        <Action label={t('build.new')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'create', title: t('build.configNumber', { number: sets().length + 1 }), duplicate: false })} />
        <Action label={t('build.duplicate')} disabled={props.locked || !props.restore}
          onPress={() => changeSet({ type: 'create', title: t('build.configNumber', { number: sets().length + 1 }), duplicate: true })} />
        <Action label={deleting() ? t('build.confirmDelete') : t('common.delete')}
          disabled={props.locked || !props.restore || sets().length <= 1} onPress={() => deleting() ? changeSet({ type: 'delete' }) : deleting.set(true)} />
        <If when={deleting()}><Action label={t('common.cancel')} onPress={() => deleting.set(false)} /></If>
        <Action label={t('build.restoreImported')}
          disabled={props.locked || !props.restore} onPress={() => changeSet({ type: 'restore' })} />
      </View>
    <View style={{ ...row, flexWrap: 'wrap', gap: 12, paddingHorizontal: 18, paddingVertical: 10,
      borderBottomWidth: 1, borderColor: '#30342e', backgroundColor: '#121613' }}>
      <View style={{ flexGrow: 1, minWidth: 180, maxWidth: 520 }}>
        <Field label={t('build.searchConfiguration')}
          placeholder={t('build.searchOptionsOrKeys')}
          value={search()} onChange={search.set} />
      </View>
      <Checkbox accessibilityLabel={t('build.showAllConfigurations')} checked={showAll()}
        onChange={({ checked }) => showAll.set(checked)}
        style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
          borderColor: '#76684b', backgroundColor: showAll() ? '#655331' : '#101411' }}>
        <Text style={{ color: '#f0dcab', fontSize: 13 }}>{showAll() ? '✓' : ''}</Text>
      </Checkbox>
      <Text style={{ color: '#b3bcae', fontSize: 12 }}>{t('build.showAllConfigurations')}</Text>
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
            ? t('build.noMatchingConfigurationOptions')
            : t('build.calculateToLoadAvailableConfigurationOptions')}</Text>
        </View>
      </If>
    </Scroll>
  </View>
}
