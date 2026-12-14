import { cleanup, effect, signal, Text, View } from 'nsh'
import { Button, Input } from 'nsh/base'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { readCharacterDetails, type BuildSearchDetails } from './buildLibrarySearch'
import { Command, focusRing, Icon } from './WorkbenchShell'
import type { Translate } from './editors'

export type Page = 'equipment' | 'skills' | 'config' | 'stats' | 'damage' | 'investment' | 'tree' | 'planner' | 'sourceUpdate'
const line = { flexDirection: 'row', alignItems: 'center', gap: 6 } as const
const icons: Record<Page, string> = {
  equipment: 'Swords', skills: 'Sparkles', tree: 'Workflow', config: 'SlidersHorizontal', stats: 'ChartNoAxesCombined',
  damage: 'ChartPie', investment: 'TrendingUp', planner: 'NotebookText', sourceUpdate: 'RefreshCw',
}

export function BuildProfile(props: {
  t: Translate; language: Language; object: PobBuildObject; revision: number; loadCatalog: Parameters<typeof readCharacterDetails>[1]
  name: string; title: string; rename: (name: string) => void; locked: boolean; home: () => void; width: number; version: string
}) {
  const { t } = props
  const className = (value?: string) => value ? translateClassName(value, props.language) : ''
  const details = signal<BuildSearchDetails | null>(null)
  effect(() => {
    props.revision
    let active = true
    cleanup(() => { active = false })
    void readCharacterDetails(props.object.root, props.loadCatalog).then(data => { if (active) details.set(data) })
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
          <Text style={{ color: '#e8d8b5', fontFamily: 'Georgia', fontSize: 16 }}>SuperPoE2</Text>
          <Text style={{ color: '#938568', fontSize: 10 }}>{'NSH ' + props.version}</Text>
        </View>
      </If>
    </If>
    <Command compact icon="ArrowLeft" label={t('Back to build center', '返回构筑中心', '返回構築中心', '빌드 센터로 돌아가기')}
      accessibilityLabel={t('Build workspace', '构筑中心', '構築中心', '빌드 센터')} onPress={props.home} disabled={props.locked} />
    <View accessibilityLabel={props.title} tooltip={description()} style={{ flex: 1, minWidth: 0 }}>
      <Input accessibilityLabel={t('Build name', '构筑名称', '構築名稱', '빌드 이름')} placeholder={props.title} value={props.name}
        onChange={({ value }) => props.rename(value)} disabled={props.locked} style={{ color: '#eddbb6', fontSize: 15, height: 24, minWidth: 0 }} />
      <Text style={{ fontSize: 11, color: '#aa9a79', numberOfLines: 1 }}>{description()}</Text>
    </View>
  </View>
}

export function EditorTabs(props: {
  tabs: [Page, () => string][]; page: Page; select: (page: Page) => void; remote: boolean; t: Translate
  calculate: (restart: boolean) => void; calculating: boolean; locked: boolean; error: string; market?: () => void; library?: () => void
}) {
  const { t } = props
  const width = signal(1100)
  const tab = (id: Page, label: string) => <View tooltip={label}>
    <Button accessibilityLabel={label} selected={props.page === id} onPress={() => props.select(id)}
      style={{ ...line, height: 39, paddingHorizontal: width() >= 1200 ? 14 : 9, justifyContent: 'center' }}
      selectedStyle={{ backgroundImage: 'linear-gradient(#151612, #30291c)' }} hoverStyle={{ backgroundColor: '#27241a' }} focusVisibleStyle={focusRing}>
      <Icon name={icons[id]} size={15} />
      <If when={width() >= 1030 || props.page === id}><Text style={{ fontSize: 13, color: props.page === id ? '#f0d797' : '#b8ae98' }}>{label}</Text></If>
      <If when={props.page === id}><View style={{ position: 'absolute', bottom: 0, left: 6, right: 6, height: 2, backgroundColor: '#c6a160' }} /></If>
    </Button>
  </View>
  return <View onLayout={({ bounds }) => width.set(bounds.size.width)} style={{ ...line, flexWrap: 'wrap', gap: 2, backgroundColor: '#0e100e',
    borderBottomWidth: 1, borderColor: '#544830', paddingHorizontal: 8, paddingBottom: 2 }}>
    {props.tabs.map(([id, label]) => tab(id, label()))}
    <If when={props.remote}>{tab('sourceUpdate', t('Source update', '来源更新', '來源更新', '원본 업데이트'))}</If>
    <View style={{ flexGrow: 1 }} />
    <If when={props.market}>
      <Command compact icon="Store" label={t('Official marketplace', '集市增强', '市集增強', '공식 거래소')} onPress={() => props.market?.()} disabled={props.locked} />
      <Command compact icon="Archive" label={t('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')} onPress={() => props.library?.()} disabled={props.locked} />
    </If>
    <Command icon="Calculator" primary compact={width() < 700} label={props.calculating ? t('Calculating…', '计算中…', '計算中…', '계산 중…') : t('Calculate', '计算', '計算', '계산')}
      disabled={props.calculating || props.locked} onPress={() => props.calculate(false)} />
    <If when={props.error}>
      <Command icon="RotateCcw" compact label={t('Restart calculation', '重启计算', '重新啟動計算', '계산 다시 시작')}
        disabled={props.calculating || props.locked} onPress={() => props.calculate(true)} />
    </If>
  </View>
}
