import { cleanup, effect, signal, Text, View, type JSX } from 'nsh'
import { Button, Input } from 'nsh/base'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { readCharacterDetails, type BuildSearchDetails } from './buildLibrarySearch'
import { Command, focusRing, Icon } from './WorkbenchShell'
import type { Translate } from './editors'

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
    <Command compact icon="ArrowLeft" label={props.toCenter ? t('Back to build center', '返回构筑中心', '返回構築中心', '빌드 센터로 돌아가기')
      : t('Back to previous page', '返回上一页', '返回上一頁', '이전 페이지로 돌아가기')}
      accessibilityLabel={props.toCenter ? t('Build workspace', '构筑中心', '構築中心', '빌드 센터') : undefined} onPress={props.home} disabled={props.locked} />
    <View accessibilityLabel={props.title} tooltip={description()} style={{ flex: 1, minWidth: 0 }}>
      <Input accessibilityLabel={t('Build name', '构筑名称', '構築名稱', '빌드 이름')} placeholder={props.title} value={props.name}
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
    {tab('equipment', () => t('Equipment', '装备', '裝備', '장비'))}
    {tab('skills', () => t('Skills', '技能', '技能', '스킬'), skills)}
    <If when={props.tree}>{tab('tree', () => t('Passive tree', '天赋', '天賦', '패시브 트리'))}</If>
    {tab('damage', () => t('Analysis', '分析', '分析', '분석'), analysis)}
    <View style={{ width: 1, height: 18, marginHorizontal: 5, backgroundColor: '#514633' }} />
    <If when={props.remote}><Command compact icon="RefreshCw" label={t('Source update', '来源更新', '來源更新', '원본 업데이트')} disabled={props.locked} onPress={props.sourceUpdate} /></If>
    <If when={props.market}>
      <Command compact={width() < 1080 || !!Tools} icon="Store" label={t('Official marketplace', '集市增强', '市集增強', '공식 거래소')} onPress={() => props.market?.()} disabled={props.locked} />
      <If when={props.activeCount || props.pendingCount}>
        <Text style={{ fontSize: 12, color: '#e7c780' }}>{t('Live', '监控', '監控', '감시') + ` ${props.activeCount} · ` + t('Pending', '待处理', '待處理', '대기') + ` ${props.pendingCount}`}</Text>
      </If>
      <Command compact={width() < 1080 || !!Tools} icon="Archive" label={t('Equipment library', '装备仓库', '裝備倉庫', '장비 라이브러리')} onPress={() => props.library?.()} disabled={props.locked} />
    </If>
    <View style={{ flexGrow: 1 }} />
    <Command compact={!!Tools} icon="ChartNoAxesCombined" label={t('Stats', '属性', '屬性', '능력치')} disabled={props.locked} onPress={props.stats} />
    <Command icon="Calculator" primary compact={!!Tools || width() < 700} label={props.calculating ? t('Calculating…', '计算中…', '計算中…', '계산 중…') : t('Calculate', '计算', '計算', '계산')}
      disabled={props.calculating || props.locked} onPress={() => props.calculate(false)} />
    <If when={props.error}>
      <Command icon="RotateCcw" compact label={t('Restart calculation', '重启计算', '重新啟動計算', '계산 다시 시작')}
        disabled={props.calculating || props.locked} onPress={() => props.calculate(true)} />
    </If>
    <If when={Tools}><Tools /></If>
    </View>
    <If when={skills()}><View style={line}>
      {tab('skills', () => t('Skill groups', '技能组', '技能組', '스킬 그룹'))}
      {tab('config', () => t('Configuration', '配置', '設定', '설정'))}
    </View></If>
    <If when={analysis()}><View style={line}>
      {tab('damage', () => t('Damage structure', '伤害结构', '傷害結構', '피해 구조'))}
      {tab('investment', () => t('Attribute gains', '收益分析', '收益分析', '속성 수익'))}
    </View></If>
  </View>
}
