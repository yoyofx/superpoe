import { computed, effect, Scroll, signal, Text, View } from 'nsh'
import { Button, Input } from 'nsh/base'
import { translateClassName } from '@/i18n/classNames'
import type { Language } from '@/i18n/translationLoader'
import { Command, focusRing, Icon, panel } from './WorkbenchShell'
import { Portrait, buildPortraitSource } from './Portrait'
import { dateLabel } from './controls'
import type { LibraryEntry } from './builds'
import { BUILD_CENTER_PAGE_SIZE as pageSize, buildCenterNavigation } from './buildLibrarySearch'
import type { Translate } from '@/i18n/desktop'
import type { createBuildSync } from './autoUpdate'

declare const __SUPERPOE_NSH_MARKET__: boolean
const line = { flexDirection: 'row', alignItems: 'center', gap: 8 } as const
const small = { color: '#aaaaaa', fontSize: 12, numberOfLines: 1 } as const
const title = { color: '#f1f1f1', fontSize: 14, fontWeight: '500', numberOfLines: 1 } as const
const divider = { borderBottomWidth: 1, borderColor: '#262626' } as const
const labelStyle = { ...small, color: '#aaaaaa', fontSize: 13 } as const
const nameCell = { ...line, flex: 1.35, minWidth: 0 } as const
const classCell = { flex: 1, minWidth: 0 } as const
const sourceCell = { ...line, flex: 1.1, minWidth: 0 } as const

type BuildSync = ReturnType<typeof createBuildSync>
export function BuildSource(props: { entry: LibraryEntry; t: Translate; sync: BuildSync }) {
  const { t, sync } = props
  const label = () => {
    const entry = props.entry
    if (entry.source === 'pob') return t('build.pobCode')
    if (entry.source !== 'wegame' && entry.source !== 'poe-ninja') return t('build.local')
    return (entry.source === 'wegame' ? 'WeGame' : 'poe.ninja') + (sync.checking() === entry.id ? ' · …'
      : entry.sync?.pending ? t('build.pendingSuffix')
      : entry.sync?.enabled ? t('build.autoSuffix') : '')
  }
  return <View style={{ minWidth: 0, flexShrink: 1 }} tooltip={sync.failure(props.entry) || label()}>
    <Text style={small}>{label()}</Text>
    <If when={sync.failure(props.entry)}><Text style={{ ...small, color: '#f6b984' }}>{sync.failure(props.entry)}</Text></If>
  </View>
}

function BuildName(props: { entry: LibraryEntry; t: Translate }) {
  const { t } = props
  const cn = () => props.entry.realm === 'cn'
  return <View style={{ ...line, gap: 5 }}>
    <Text style={{ ...title, flexShrink: 1 }}>{props.entry.name}</Text>
    <If when={props.entry.realm}>
      <View style={{ borderWidth: 1, borderColor: cn() ? '#71443e' : '#4d665e', backgroundColor: cn() ? '#241412' : '#13201c', paddingHorizontal: 4, paddingVertical: 1 }}>
        <Text style={{ color: cn() ? '#d47a70' : '#7eb39e', fontSize: 10 }}>{cn() ? t('common.cn') : t('common.global')}</Text>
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
    <View style={{ borderWidth: 1, borderColor: '#333333', paddingHorizontal: 6, borderRadius: 9 }}><Text style={small}>{props.count}</Text></View>
    <View style={{ flex: 1 }} />
    {props.children}
  </View>
}

export function BuildCenter(props: {
  t: Translate; language: Language; locked: boolean; entries: LibraryEntry[]; filtered: LibraryEntry[]; activeId?: string; sync: BuildSync
  search: string; onSearch: (query: string) => void; version: string; versionLabel: string; filterLabel: string; canFilter: boolean
  chooseVersion: () => void; indexStatus: 'ready' | 'loading' | 'unavailable'
  remove: (entry: LibraryEntry) => void; check: (entry: LibraryEntry) => void
  open: (id: string) => void; pick: () => void; importBuild: (link: boolean) => void; market: () => void
}) {
  const { t } = props
  const className = (value?: string) => value ? translateClassName(value, props.language) : ''
  const width = signal(860)
  const compact = () => width() < 750
  const page = signal(1)
  const menu = signal('')
  effect(() => { props.search; props.version; page.set(1); menu.set('') })
  const navigation = computed(() => buildCenterNavigation(page(), menu(), props.filtered.length))
  const pages = () => navigation().pages
  const current = () => navigation().page
  effect(() => {
    const next = navigation()
    if (next.page !== page()) { page.set(next.page); menu.set(next.menu) }
  })
  const start = () => (current() - 1) * pageSize
  const rows = computed(() => props.filtered.slice(start(), start() + pageSize))
  const goToPage = (target: number) => {
    const next = buildCenterNavigation(page(), menu(), props.filtered.length, target)
    page.set(next.page)
    menu.set(next.menu)
  }
  const openFile = () => <Command icon="FolderOpen" label={t('build.openBuild')}
    accessibilityLabel={t('common.openSpoeProgress')} disabled={props.locked} onPress={props.pick} />
  const starter = (icon: string, label: string, description: string, onPress: () => void) => <Button
    accessibilityLabel={label + ' · ' + description} disabled={props.locked} onPress={onPress} focusVisibleStyle={focusRing}
    hoverStyle={{ borderColor: '#626262', backgroundColor: '#202020' }}
    style={{ flexGrow: 1, flexBasis: 245, minHeight: 90, padding: 16, gap: 12, flexDirection: 'row', alignItems: 'flex-start',
      borderWidth: 1, borderRadius: 12, borderColor: '#262626', backgroundColor: '#070707' }}>
    <View style={{ padding: 8, borderRadius: 10, backgroundColor: '#141414', borderWidth: 1, borderColor: '#262626' }}><Icon name={icon} size={17} /></View>
    <View style={{ flex: 1, gap: 5 }}><Text style={title}>{label}</Text><Text style={{ ...small, numberOfLines: 2 }}>{description}</Text></View>
  </Button>
  const emptyText = () => props.indexStatus === 'loading'
    ? t('build.readingSavedBuildDetailsProgress')
    : props.indexStatus === 'unavailable'
      ? t('build.someBuildDetailsCouldNotBeRead')
      : t('build.noMatchingBuilds')
  return <View style={{ flex: 1, minHeight: 0, padding: 10 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <If when={props.entries.length === 0}>
      <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, alignItems: 'center', paddingTop: compact() ? 12 : 50 }}>
        <View style={{ ...panel, width: '100%', alignItems: 'center', gap: 16, padding: compact() ? 16 : 32 }}>
          <View style={{ ...panel, padding: 9 }}><Icon name="logo" size={39} /></View>
          <Text style={{ color: '#f1f1f1', fontSize: 20 }}>{t('build.noLocalBuildsYet')}</Text>
          <Text style={{ ...small, textAlign: 'center', numberOfLines: 2 }}>{t('build.createABuildImportAPoBCodeOrLoadACharacter')}</Text>
          <View style={{ ...line, width: '100%', alignItems: 'stretch', flexWrap: 'wrap', justifyContent: 'center' }}>
            {starter('FileInput', t('common.importBuild'), t('build.pasteAPoBCodeOrAShareLink'), () => props.importBuild(false))}
            {starter('BookOpen', t('common.importFromLink'), t('build.browseBuildsAndImportACharacterLink'), () => props.importBuild(true))}
          </View>
          <View style={{ ...line, flexWrap: 'wrap', justifyContent: 'center' }}>
            {openFile()}
            <If when={__SUPERPOE_NSH_MARKET__}><Command icon="Store" label={t('common.marketplaceEnhancements')} onPress={props.market} disabled={props.locked} /></If>
          </View>
        </View>
      </Scroll>
    </If>
    <If when={props.entries.length > 0}>
      <Scroll style={{ ...panel, flex: 1, minHeight: 0 }} contentStyle={{ padding: compact() ? 10 : 16, gap: 10 }}>
        <Section label={t('build.myBuilds')} count={props.filtered.length}>
          {openFile()}
          <View style={{ ...line, width: compact() ? 186 : 274, borderRadius: 10, paddingHorizontal: 9, height: 32, backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333' }}>
            <Icon name="Search" size={14} />
            <Input accessibilityLabel={t('build.searchBuilds')} value={props.search} onChange={({ value }) => props.onSearch(value)}
              placeholder={t('build.searchBuildsClassesOrAscendancies')}
              style={{ flex: 1, minWidth: 0, height: 30, fontSize: 12, color: '#d2d2d2' }} />
          </View>
          <Command icon="ListFilter" label={props.versionLabel} accessibilityLabel={props.filterLabel} primary={!!props.version}
            disabled={props.locked || !props.canFilter} onPress={props.chooseVersion} />
        </Section>
        <Scroll horizontal style={{ flexShrink: 0 }} contentStyle={{ flexGrow: 1 }}>
          <View style={{ flexGrow: 1, minWidth: 730, borderRadius: 12, overflow: 'hidden', backgroundColor: '#0e0e0e', borderWidth: 1, borderColor: '#333333' }}>
            <View style={{ ...line, ...divider, height: 35, paddingLeft: 12, paddingRight: 8, backgroundColor: '#161616' }}>
              <View style={nameCell}><Text style={labelStyle}>{t('build.build')}</Text></View>
              <View style={classCell}><Text style={labelStyle}>{t('build.classAscendancy')}</Text></View>
              <Text style={{ ...labelStyle, width: 55 }}>{t('build.version')}</Text>
              <Text style={{ ...labelStyle, width: 65 }}>{t('build.passiveCount')}</Text>
              <Text style={{ ...labelStyle, width: 119 }}>{t('build.modified')}</Text>
              <View style={sourceCell}><Text style={labelStyle}>{t('build.source')}</Text></View>
              <View style={{ width: 102 }} />
            </View>
            {rows().map(entry => <View>
            <View style={{ ...line, ...divider, paddingRight: 8 }} hoverStyle={{ backgroundColor: '#1a1a1a' }}>
              <Button accessibilityLabel={entry.name} style={{ ...line, flex: 1, height: 54, paddingLeft: 12 }}
                focusVisibleStyle={focusRing} disabled={props.locked} onPress={() => props.open(entry.id)}>
                <View style={nameCell}>
                  <Mark entry={entry} language={props.language} /><View style={{ flex: 1, minWidth: 0 }} tooltip={entry.name}><BuildName entry={entry} t={t} /></View>
                </View>
                <View style={{ ...classCell, gap: 3 }}>
                  <Text style={small}>{[entry.search?.level && `Lv.${entry.search.level}`, className(entry.search?.className)].filter(Boolean).join(' · ') || '—'}</Text>
                  <Text style={{ ...small, color: '#909090' }}>{className(entry.search?.ascendancyName) || '—'}</Text>
                </View>
                <Text style={{ ...small, width: 55 }}>{entry.search?.version?.replace('_', '.') || '—'}</Text>
                <Text style={{ ...small, width: 65 }}>{String(entry.search?.passiveCount ?? '—')}</Text>
                <Text style={{ ...small, width: 119 }}>{dateLabel(entry.updatedAt)}</Text>
                <View style={sourceCell}>
                  <BuildSource t={t} sync={props.sync} entry={entry} />
                </View>
              </Button>
              <View style={{ ...line, width: 102, justifyContent: 'flex-end', gap: 4 }}>
                <If when={entry.sourceUrl && entry.sync?.backup && entry.id !== props.activeId}>
                  <Command compact icon="RotateCcw" label={t('build.restorePreviousBuild')}
                    disabled={props.locked} onPress={() => props.sync.change(entry, 'restore')} />
                </If>
                <Command label={t('build.more')} accessibilityLabel={t('build.moreLabel') + entry.name}
                  primary={menu() === entry.id} disabled={props.locked} onPress={() => menu.set(menu() === entry.id ? '' : entry.id)} />
              </View>
            </View>
            <If when={menu() === entry.id}>
              <View style={{ ...line, ...divider, padding: 8, justifyContent: 'flex-end', backgroundColor: '#161616' }}>
                <Command label={t('build.open')} disabled={props.locked} onPress={() => props.open(entry.id)} />
                <If when={!!entry.sourceUrl && (entry.source === 'poe-ninja' || entry.source === 'wegame')}>
                  <Command label={entry.sync?.enabled ? t('common.disableAutoUpdate') : t('build.enableAutoUpdate')}
                    disabled={props.locked} onPress={() => props.sync.change(entry, 'toggle')} />
                  <Command label={t('common.checkForUpdates')} disabled={props.locked} onPress={() => props.check(entry)} />
                  <If when={entry.sync?.backup && entry.id !== props.activeId}>
                    <Command label={t('build.restorePreviousBuild')} disabled={props.locked} onPress={() => props.sync.change(entry, 'restore')} />
                  </If>
                </If>
                <Command icon="Trash2" label={t('common.deleteBuildProgress')} disabled={props.locked} onPress={() => props.remove(entry)} />
              </View>
            </If>
            </View>)}
          </View>
        </Scroll>
        <If when={!props.filtered.length}><Text style={{ ...small, textAlign: 'center', paddingVertical: 24 }}>{emptyText()}</Text></If>
        <View style={{ ...line, paddingHorizontal: 8 }}>
          <Text style={{ ...small, flex: 1 }}>{`${props.filtered.length ? `${start() + 1}–${start() + rows().length}` : '0'} / ${props.filtered.length}`}</Text>
          <Command compact icon="ChevronLeft" label={t('common.previousPage')} disabled={current() <= 1} onPress={() => goToPage(current() - 1)} />
          <Text style={small}>{`${current()} / ${pages()}`}</Text>
          <Command compact icon="ChevronRight" label={t('common.nextPage')} disabled={current() >= pages()} onPress={() => goToPage(current() + 1)} />
        </View>
      </Scroll>
    </If>
  </View>
}
