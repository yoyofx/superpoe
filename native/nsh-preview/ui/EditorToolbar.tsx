import { cleanup, effect, signal, Text, View, type JSX } from 'nsh'
import { Button, Input } from 'nsh/base'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { readCharacterDetails, type BuildSearchDetails } from './buildLibrarySearch'
import { Command, focusRing, Icon } from './WorkbenchShell'
import type { Translate } from '@/i18n/desktop'

export type Page = 'equipment' | 'skills' | 'config' | 'damage' | 'investment' | 'tree'
const line = { flexDirection: 'row', alignItems: 'center', gap: 6 } as const
const icons: Record<Page, string> = {
  equipment: 'Swords', skills: 'Sparkles', tree: 'Workflow', config: 'SlidersHorizontal',
  damage: 'ChartPie', investment: 'TrendingUp',
}

export function BuildProfile(props: {
  toCenter: boolean
  t: Translate; language: Language; object: PobBuildObject; revision: number; loadCatalog: Parameters<typeof readCharacterDetails>[1]
  onPassiveCount: (count?: number) => void; name: string; title: string; rename: (name: string) => void; locked: boolean; home: () => void; width: number; version: string
}) {
  const { t } = props
  const className = (value?: string) => value ? translateClassName(value, props.language) : ''
  const details = signal<BuildSearchDetails | null>(null)
  effect(() => {
    props.revision
    let active = true
    cleanup(() => { active = false })
    void readCharacterDetails(props.object.root, props.loadCatalog).then(data => { if (active) { details.set(data); props.onPassiveCount(data.passiveCount) } })
  })
  const description = () => {
    const data = details()
    return [data?.level && `Lv.${data.level}`, className(data?.className), className(data?.ascendancyName), data?.version?.replace('_', '.')].filter(Boolean).join(' · ')
  }
  return <View style={{ ...line, flex: 1, minWidth: 184, gap: 10 }}>
    <If when={props.width >= 930}>
      <Icon name="logo" size={39} />
      <If when={props.width >= 1210}>
        <View style={{ gap: 2, paddingRight: 12 }}>
          <Text style={{ color: '#f1f1f1', fontFamily: 'Georgia', fontSize: 16 }}>SuperPoE2</Text>
          <Text style={{ color: '#909090', fontSize: 10 }}>{'NSH ' + props.version}</Text>
        </View>
      </If>
    </If>
    <Command compact icon="ArrowLeft" label={props.toCenter ? t('common.backToBuildCenter')
      : t('common.backToPreviousPage')}
      accessibilityLabel={props.toCenter ? t('common.buildWorkspace') : undefined} onPress={props.home} disabled={props.locked} />
    <View accessibilityLabel={props.title} tooltip={description()} style={{ flex: 1, minWidth: 0 }}>
      <Input accessibilityLabel={t('build.buildName')} placeholder={props.title} value={props.name}
        onChange={({ value }) => props.rename(value)} disabled={props.locked} style={{ color: '#f1f1f1', fontSize: 15, height: 24, minWidth: 0 }} />
      <Text style={{ fontSize: 11, color: '#aaaaaa', numberOfLines: 1 }}>{description()}</Text>
    </View>
  </View>
}

export function EditorTabs(props: {
  tools?: () => JSX.Element; sourceUpdate: () => void; stats: () => void
  tree: boolean; passiveCount?: number; activeCount: number; pendingCount: number; page: Page; select: (page: Page) => void; remote: boolean; t: Translate
  calculate: (restart: boolean) => void; calculating: boolean; locked: boolean; error: string; market?: () => void; library?: () => void
}) {
  const { t } = props
  const Tools = props.tools
  const width = signal(1100)
  const skills = () => props.page === 'skills' || props.page === 'config'
  const analysis = () => props.page === 'damage' || props.page === 'investment'
  function tab(id: Page, label: () => string, selected = () => props.page === id) {
    return <View tooltip={label()}>
      <Button accessibilityLabel={label()} selected={selected()} onPress={() => props.select(id)} disabled={props.locked}
        style={{ ...line, height: 34, borderRadius: 17, paddingHorizontal: width() >= 1200 ? 14 : 9, justifyContent: 'center' }}
        selectedStyle={{ backgroundImage: 'linear-gradient(#373737, #222222)' }} hoverStyle={{ backgroundColor: '#292929' }} focusVisibleStyle={focusRing}>
        <Icon name={icons[id]} size={15} />
        <Text style={{ fontSize: 13, color: selected() ? '#f1f1f1' : '#aaaaaa' }}>{label()}</Text>
        <If when={id === 'tree' && props.passiveCount !== undefined}><Text style={{ fontSize: 12, color: '#f1f1f1' }}>{String(props.passiveCount)}</Text></If>
      </Button>
    </View>
  }
  return <View style={{ backgroundColor: '#0d0d0d', borderWidth: 1, borderRadius: 18, borderColor: '#262626', margin: 8, padding: 5 }}>
    <View onLayout={({ bounds }) => width.set(bounds.size.width)} style={{ ...line, flexWrap: 'wrap', gap: 2 }}>
    {tab('equipment', () => t('toolbar.equipment'))}
    {tab('skills', () => t('stats.skills'), skills)}
    <If when={props.tree}>{tab('tree', () => t('common.passiveTree'))}</If>
    {tab('damage', () => t('build.analysis'), analysis)}
    <View style={{ width: 1, height: 18, marginHorizontal: 5, backgroundColor: '#514633' }} />
    <If when={props.remote}><Command compact icon="RefreshCw" label={t('build.sourceUpdate')} disabled={props.locked} onPress={props.sourceUpdate} /></If>
    <If when={props.market}>
      <Command compact={width() < 1080 || !!Tools} icon="Store" label={t('common.officialMarketplace')} onPress={() => props.market?.()} disabled={props.locked} />
      <If when={props.activeCount || props.pendingCount}>
        <Text style={{ fontSize: 12, color: '#e7c780' }}>{t('build.live') + ` ${props.activeCount} · ` + t('build.pending') + ` ${props.pendingCount}`}</Text>
      </If>
      <Command compact={width() < 1080 || !!Tools} icon="Archive" label={t('common.equipmentLibrary')} onPress={() => props.library?.()} disabled={props.locked} />
    </If>
    <View style={{ flexGrow: 1 }} />
    <Command compact={!!Tools} icon="ChartNoAxesCombined" label={t('sidebar.stats')} disabled={props.locked} onPress={props.stats} />
    <Command icon="Calculator" primary compact={!!Tools || width() < 700} label={props.calculating ? t('common.calculatingProgress') : t('build.calculate')}
      disabled={props.calculating || props.locked} onPress={() => props.calculate(false)} />
    <If when={props.error}>
      <Command icon="RotateCcw" compact label={t('build.restartCalculation')}
        disabled={props.calculating || props.locked} onPress={() => props.calculate(true)} />
    </If>
    <If when={Tools}><Tools /></If>
    </View>
    <If when={skills()}><View style={line}>
      {tab('skills', () => t('build.skillGroups'))}
      {tab('config', () => t('build.configuration'))}
    </View></If>
    <If when={analysis()}><View style={line}>
      {tab('damage', () => t('common.damageStructure'))}
      {tab('investment', () => t('build.attributeGains'))}
    </View></If>
  </View>
}
