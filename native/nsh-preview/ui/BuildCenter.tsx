import { computed, effect, Image, Scroll, signal, Text, View } from 'nsh'
import { Button, Input } from 'nsh/base'
import emptyBackground from '../../../public/assets/ui/workbench/empty-bg-Db1Ulifn.png'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { Portrait, buildPortraitSource } from './Portrait'
import type { LibraryEntry } from './builds'
import type { Translate } from './editors'
import type { createBuildSync } from './autoUpdate'

declare const __SUPERPOE_NSH_TREE__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean
const pageSize = 5
const line = { flexDirection: 'row', alignItems: 'center', gap: 8 } as const
const small = { color: '#a49e90', fontSize: 12, numberOfLines: 1 } as const
const title = { color: '#d8cba9', fontSize: 14, fontWeight: '500', numberOfLines: 1 } as const
const divider = { borderBottomWidth: 1, borderColor: '#39362f' } as const
const labelStyle = { ...small, color: '#aca085', fontSize: 13 } as const
const nameCell = { ...line, flex: 1.35, minWidth: 0 } as const
const classCell = { flex: 1, minWidth: 0 } as const
const sourceCell = { ...line, flex: 1.1, minWidth: 0 } as const

type BuildSync = ReturnType<typeof createBuildSync>
export function BuildSource(props: { entry: LibraryEntry; t: Translate; sync: BuildSync }) {
  const { t, sync } = props
  const label = () => {
    const entry = props.entry
    if (entry.source === 'pob') return 'PoB Code'
    if (entry.source !== 'wegame' && entry.source !== 'poe-ninja') return t('Local', '本地', '本機', '로컬')
    return (entry.source === 'wegame' ? 'WeGame' : 'poe.ninja') + (sync.checking() === entry.id ? ' · …'
      : entry.sync?.pending ? t(' · Pending', ' · 待应用', ' · 待套用', ' · 대기 중')
      : entry.sync?.enabled ? t(' · Auto', ' · 自动更新', ' · 自動更新', ' · 자동') : '')
  }
  return <View style={{ minWidth: 0, flexShrink: 1 }} tooltip={sync.failure(props.entry) || label()}>
    <Text style={small}>{label()}</Text>
    <If when={sync.failure(props.entry)}><Text style={{ ...small, color: '#f6b984' }}>{sync.failure(props.entry)}</Text></If>
  </View>
}

function dateLabel(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function BuildName(props: { entry: LibraryEntry; t: Translate }) {
  const { t } = props
  const cn = () => props.entry.realm === 'cn'
  return <View style={{ ...line, gap: 5 }}>
    <Text style={{ ...title, flexShrink: 1 }}>{props.entry.name}</Text>
    <If when={props.entry.realm}>
      <View style={{ borderWidth: 1, borderColor: cn() ? '#71443e' : '#4d665e', backgroundColor: cn() ? '#241412' : '#13201c', paddingHorizontal: 4, paddingVertical: 1 }}>
        <Text style={{ color: cn() ? '#d47a70' : '#7eb39e', fontSize: 10 }}>{cn() ? t('CN', '国服', '國服', '중국') : t('Global', '国际服', '國際服', '글로벌')}</Text>
      </View>
    </If>
  </View>
}

function Mark(props: { entry: LibraryEntry; language: Language }) {
  return <Portrait size={34} label={translateClassName(props.entry.search?.className || 'S', props.language)}
    source={buildPortraitSource(props.entry.search?.version, props.entry.search?.className, props.entry.search?.ascendancyName)} />
}

function Section(props: { label: string; count: number; children?: JSX.Element }) {
  return <View style={{ ...line, ...divider, minHeight: 41, flexWrap: 'wrap', paddingVertical: 5 }}>
    <Text style={title}>{props.label}</Text>
    <View style={{ borderWidth: 1, borderColor: '#454137', paddingHorizontal: 6 }}><Text style={small}>{props.count}</Text></View>
    <View style={{ flex: 1 }} />
    {props.children}
  </View>
}

export function BuildCenter(props: {
  t: Translate; language: Language; locked: boolean; entries: LibraryEntry[]; filtered: LibraryEntry[]; activeId?: string; sync: BuildSync
  search: string; onSearch: (query: string) => void; version: string; versionLabel: string; filterLabel: string; canFilter: boolean
  chooseVersion: () => void; indexStatus: 'ready' | 'loading' | 'unavailable'
  remove: (entry: LibraryEntry) => void; check: (entry: LibraryEntry) => void
  open: (id: string) => void; create: () => void; pick: () => void; importBuild: (link: boolean) => void; market: () => void
}) {
  const { t } = props
  const className = (value?: string) => value ? translateClassName(value, props.language) : ''
  const width = signal(860)
  const compact = () => width() < 750
  const page = signal(1)
  effect(() => { props.search; props.version; page.set(1) })
  const pages = () => Math.max(1, Math.ceil(props.filtered.length / pageSize))
  const current = () => Math.min(page(), pages())
  const start = () => (current() - 1) * pageSize
  const rows = computed(() => props.filtered.slice(start(), start() + pageSize))
  const menu = signal('')
  let last = { id: '', at: 0 }
  function pressRow(id: string) {
    if (props.locked) return
    const at = Date.now()
    if (last.id === id && at - last.at < 450) { last.id = ''; props.open(id) }
    else last = { id, at }
  }
  const opened = (entry: LibraryEntry) => Date.parse(entry.updatedAt) || 0
  const recent = computed(() => [...props.entries].sort((a, b) => opened(b) - opened(a)).slice(0, 4))
  const create = () => <If when={__SUPERPOE_NSH_TREE__}><Command icon="Plus" primary label={t('New build', '新建构筑', '新增構築', '새 빌드')}
    disabled={props.locked} onPress={props.create} /></If>
  const importBuild = () => <Command icon="FileInput" label={t('Import build', '导入构筑', '匯入構築', '빌드 가져오기')}
    disabled={props.locked} onPress={() => props.importBuild(false)} />
  const openFile = () => <Command icon="FolderOpen" label={t('Open build', '打开构筑', '開啟構築', '빌드 열기')}
    accessibilityLabel={t('Open .spoe…', '打开 .spoe…', '開啟 .spoe…', '.spoe 열기…')} disabled={props.locked} onPress={props.pick} />
  const emptyText = () => props.indexStatus === 'loading'
    ? t('Reading saved build details…', '正在读取已保存的构筑信息…', '正在讀取已儲存的構築資訊…', '저장된 빌드 정보 읽는 중…')
    : props.indexStatus === 'unavailable'
      ? t('Some build details could not be read.', '部分构筑信息无法读取。', '部分構築資訊無法讀取。', '일부 빌드 정보를 읽지 못했습니다.')
      : t('No matching builds', '没有匹配的构筑', '沒有符合的構築', '일치하는 빌드가 없습니다')
  return <View style={{ flex: 1, minHeight: 0, paddingHorizontal: compact() ? 14 : 32 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <View style={{ ...line, justifyContent: 'flex-end', flexWrap: 'wrap', gap: 6, paddingVertical: 9 }}>
      <Command icon="BookOpen" label={t('Import from link', '从忍者网导入', '從忍者網匯入', '링크에서 가져오기')}
        disabled={props.locked} onPress={() => props.importBuild(true)} />
      <If when={props.entries.length > 0}>{openFile()}</If>{importBuild()}{create()}
    </View>
    <If when={props.entries.length === 0}>
      <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, justifyContent: 'center', paddingBottom: 80 }}>
        <View style={{ alignItems: 'center', justifyContent: 'center', gap: 16, minHeight: 200 }}>
          <Image src={emptyBackground} style={{ position: 'absolute', width: '88%', maxWidth: 720, height: 180, objectFit: 'fill', opacity: 0.64 }} />
          <View style={{ width: 48, height: 48, borderWidth: 1, borderColor: '#806e48', rotate: 45, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#c1a667', fontSize: 23, fontFamily: 'Georgia' }}>S</Text>
          </View>
          <Text style={{ color: '#c9bea5', fontSize: 18 }}>{t('No local builds yet', '还没有本地构筑', '尚無本機構築', '로컬 빌드가 없습니다')}</Text>
          <View style={{ ...line, flexWrap: 'wrap', justifyContent: 'center' }}>
            {create()}{openFile()}{importBuild()}
            <If when={__SUPERPOE_NSH_MARKET__}><Command icon="Store" label={t('Marketplace Enhancements', '集市增强', '市集增強', '거래소 강화')} onPress={props.market} disabled={props.locked} /></If>
          </View>
        </View>
      </Scroll>
    </If>
    <If when={props.entries.length > 0}>
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingTop: 24, paddingBottom: 24, gap: 8 }}>
        <Section label={t('Recently opened', '最近打开', '最近開啟', '최근 열어본 빌드')} count={recent().length} />
        <View style={{ ...line, flexWrap: 'wrap' }}>
          {recent().map(entry => <Button accessibilityLabel={entry.name} disabled={props.locked} onPress={() => props.open(entry.id)}
            style={{ ...line, width: width() < 430 ? '100%' : compact() ? '49%' : '24%', minWidth: 0, paddingHorizontal: 9, height: 76,
              borderWidth: 1, borderColor: '#403a2f', backgroundColor: '#101210' }}
            hoverStyle={{ borderColor: '#7a6843', backgroundColor: '#191a17' }} focusVisibleStyle={focusRing}>
            <Mark entry={entry} language={props.language} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <BuildName entry={entry} t={t} />
              <Text style={small}>{[entry.search?.className, entry.search?.ascendancyName].map(className).filter(Boolean).join(' · ') || '—'}</Text>
              <Text style={{ ...small, color: '#888274', fontSize: 11 }}>{dateLabel(entry.updatedAt)}</Text>
            </View>
          </Button>)}
        </View>
        <View style={{ height: 8 }} />
        <Section label={t('My builds', '我的构筑', '我的構築', '내 빌드')} count={props.filtered.length}>
          <View style={{ ...line, width: compact() ? 186 : 274, paddingHorizontal: 9, height: 32, backgroundColor: '#121411', borderWidth: 1, borderColor: '#454137' }}>
            <Icon name="Search" size={14} />
            <Input accessibilityLabel={t('Search builds', '搜索构筑', '搜尋構築', '빌드 검색')} value={props.search} onChange={({ value }) => props.onSearch(value)}
              placeholder={t('Search builds, classes, or ascendancies', '搜索构筑、职业或升华', '搜尋構築、職業或昇華', '빌드, 클래스 또는 전직 검색')}
              style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12, color: '#d4ccbd' }} />
          </View>
          <Command icon="ListFilter" label={props.versionLabel} accessibilityLabel={props.filterLabel} primary={!!props.version}
            disabled={props.locked || !props.canFilter} onPress={props.chooseVersion} />
        </Section>
        <Scroll horizontal style={{ flexShrink: 0 }} contentStyle={{ flexGrow: 1 }}>
          <View style={{ flexGrow: 1, minWidth: 730, backgroundColor: '#0e100f', borderWidth: 1, borderColor: '#4a4335' }}>
            <View style={{ ...line, ...divider, height: 35, paddingHorizontal: 12, backgroundColor: '#151611' }}>
              <View style={nameCell}><Text style={labelStyle}>{t('Build', '构筑名', '構築名稱', '빌드')}</Text></View>
              <View style={classCell}><Text style={labelStyle}>{t('Class / Ascendancy', '职业 / 升华', '職業 / 昇華', '클래스 / 전직')}</Text></View>
              <Text style={{ ...labelStyle, width: 55 }}>{t('Version', '版本', '版本', '버전')}</Text>
              <Text style={{ ...labelStyle, width: 65 }}>{t('Passives', '天赋点数', '天賦點數', '패시브')}</Text>
              <Text style={{ ...labelStyle, width: 119 }}>{t('Modified', '修改时间', '修改時間', '수정일')}</Text>
              <View style={sourceCell}><Text style={labelStyle}>{t('Source', '来源', '來源', '출처')}</Text></View>
              <View style={{ width: 65 }} />
            </View>
            {rows().map(entry => <View>
            <View onPress={() => pressRow(entry.id)} style={{ ...line, ...divider, height: 54, paddingHorizontal: 12 }} hoverStyle={{ backgroundColor: '#1a1912' }}>
              <Button accessibilityLabel={entry.name} style={nameCell} focusVisibleStyle={focusRing} disabled={props.locked} onPress={() => props.open(entry.id)}>
                <Mark entry={entry} language={props.language} /><View style={{ flex: 1, minWidth: 0 }} tooltip={entry.name}><BuildName entry={entry} t={t} /></View>
              </Button>
              <View style={{ ...classCell, gap: 3 }}>
                <Text style={small}>{[entry.search?.level && `Lv.${entry.search.level}`, className(entry.search?.className)].filter(Boolean).join(' · ') || '—'}</Text>
                <Text style={{ ...small, color: '#888274' }}>{className(entry.search?.ascendancyName) || '—'}</Text>
              </View>
              <Text style={{ ...small, width: 55 }}>{entry.search?.version?.replace('_', '.') || '—'}</Text>
              <Text style={{ ...small, width: 65 }}>{String(entry.search?.passiveCount ?? '—')}</Text>
              <Text style={{ ...small, width: 119 }}>{dateLabel(entry.updatedAt)}</Text>
              <View style={sourceCell}>
                <BuildSource t={t} sync={props.sync} entry={entry} />
                <If when={entry.sourceUrl && entry.sync?.backup && entry.id !== props.activeId}>
                  <Command compact icon="RotateCcw" label={t('Restore previous build', '还原更新前构筑', '還原更新前構築', '이전 빌드 복원')}
                    disabled={props.locked} onPress={() => props.sync.change(entry, 'restore')} />
                </If>
              </View>
              <Command label={t('More', '更多', '更多', '더 보기')} accessibilityLabel={t('More: ', '更多：', '更多：', '더 보기: ') + entry.name}
                primary={menu() === entry.id} disabled={props.locked} onPress={() => menu.set(menu() === entry.id ? '' : entry.id)} />
            </View>
            <If when={menu() === entry.id}>
              <View style={{ ...line, ...divider, padding: 8, justifyContent: 'flex-end', backgroundColor: '#191913' }}>
                <Command label={t('Open', '打开', '開啟', '열기')} disabled={props.locked} onPress={() => props.open(entry.id)} />
                <If when={!!entry.sourceUrl && (entry.source === 'poe-ninja' || entry.source === 'wegame')}>
                  <Command label={entry.sync?.enabled ? t('Disable auto-update', '关闭自动更新', '關閉自動更新', '자동 업데이트 끄기') : t('Enable auto-update', '开启自动更新', '開啟自動更新', '자동 업데이트 켜기')}
                    disabled={props.locked} onPress={() => props.sync.change(entry, 'toggle')} />
                  <Command label={t('Check for updates', '检查更新', '檢查更新', '업데이트 확인')} disabled={props.locked} onPress={() => props.check(entry)} />
                  <If when={entry.sync?.backup && entry.id !== props.activeId}>
                    <Command label={t('Restore previous build', '还原更新前构筑', '還原更新前構築', '이전 빌드 복원')} disabled={props.locked} onPress={() => props.sync.change(entry, 'restore')} />
                  </If>
                </If>
                <Command icon="Trash2" label={t('Delete build…', '删除构筑…', '刪除構築…', '빌드 삭제…')} disabled={props.locked} onPress={() => props.remove(entry)} />
              </View>
            </If>
            </View>)}
          </View>
        </Scroll>
        <If when={!props.filtered.length}><Text style={{ ...small, textAlign: 'center', paddingVertical: 24 }}>{emptyText()}</Text></If>
        <View style={{ ...line, paddingHorizontal: 8 }}>
          <Text style={{ ...small, flex: 1 }}>{`${props.filtered.length ? `${start() + 1}–${start() + rows().length}` : '0'} / ${props.filtered.length}`}</Text>
          <Command compact icon="ChevronLeft" label={t('Previous page', '上一页', '上一頁', '이전 페이지')} disabled={current() <= 1} onPress={() => page.set(current() - 1)} />
          <Text style={small}>{`${current()} / ${pages()}`}</Text>
          <Command compact icon="ChevronRight" label={t('Next page', '下一页', '下一頁', '다음 페이지')} disabled={current() >= pages()} onPress={() => page.set(current() + 1)} />
        </View>
      </Scroll>
    </If>
  </View>
}
