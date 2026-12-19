import { cleanup, host, List, Scroll, signal, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import { createReferenceSiteId } from '@/engine/referenceSites'
import type { ReferenceSiteConfig } from '@/types/reference'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { Command, focusRing, Icon, KOOK_INVITATION } from './WorkbenchShell'
import { filterReferenceSites, referenceCategories, referenceSiteLabel, referenceSiteMeta, type ReferenceCategoryFilter } from './referenceCatalog'
import { createReferenceSitesStore, type ReferenceSiteChange } from './referenceSitesStore'

const referenceSites = createReferenceSitesStore({
  read: () => host.call<ReferenceSiteConfig[]>('referenceSites.read'),
  change: operation => host.call<ReferenceSiteConfig[]>('referenceSites.change', operation),
})

function ExternalLink(props: { label: string; url: string; icon: string; disabled?: boolean; detail?: boolean; description?: string }) {
  return <Link href={props.url} openWith="system" accessibilityLabel={props.label} disabled={props.disabled}
    focusVisibleStyle={focusRing} hoverStyle={{ backgroundColor: '#202020', borderColor: '#626262' }}
    style={{ flex: props.detail ? 1 : undefined, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9,
      paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: 'transparent' }}>
    <Icon name={props.icon} size={16} />
    <View style={{ gap: 3, minWidth: 0, flexShrink: 1 }}>
      <Text style={{ color: '#dcc592', fontSize: 13, numberOfLines: 1 }}>{props.label + ' ↗'}</Text>
      <If when={props.description}><Text style={{ color: '#d2d2d2', fontSize: 12 }}>{props.description}</Text></If>
      <If when={props.detail}><Text style={{ color: '#938c7d', fontSize: 11, numberOfLines: 1 }}>{props.url}</Text></If>
    </View>
  </Link>
}

export function ReferencePage(props: { t: Translate; locked: boolean; importLink: () => void; openOverlay?: () => void }) {
  const { t } = props
  const sites = signal<ReferenceSiteConfig[]>([])
  const loading = signal(true)
  const available = signal(false)
  const busy = () => loading() || props.locked
  const edit = signal<string | null>(null)
  const name = signal('')
  const url = signal('')
  const error = signal('')
  const restoring = signal(false)
  const query = signal('')
  const category = signal<ReferenceCategoryFilter>('all')
  const filtered = () => filterReferenceSites(sites(), category(), query(), t)
  const categories: ReferenceCategoryFilter[] = ['all', 'builds', 'database', 'trade', 'tools', 'official', 'custom']
  const categoryLabel = (key: ReferenceCategoryFilter) => key === 'all'
    ? t('All', '全部', '全部', '전체') : t(...referenceCategories[key])
  const categoryCount = (key: ReferenceCategoryFilter) => key === 'all' ? sites().length
    : sites().filter(site => referenceSiteMeta(site).category === key).length
  cleanup(referenceSites.subscribe(next => { sites.set(next); available.set(true) }))

  async function load() {
    try {
      await referenceSites.read()
      available.set(true)
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      loading.set(false)
    }
  }
  void load()

  function editSite(site?: ReferenceSiteConfig) {
    edit.set(site?.id ?? '')
    name.set(site?.name ?? '')
    url.set(site?.url ?? '')
    error.set('')
  }

  async function change(operation: ReferenceSiteChange) {
    if (busy()) return
    loading.set(true)
    error.set('')
    try {
      await referenceSites.change(operation)
      edit.set(null)
      restoring.set(false)
      if (operation.action !== 'remove') { query.set(''); category.set('all') }
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      loading.set(false)
    }
  }

  function save() {
    const id = edit()
    if (id === null) return
    void change({ action: 'save', id: id || createReferenceSiteId(sites()), name: name(), url: url() })
  }

  const title = (site: ReferenceSiteConfig) => referenceSiteLabel(site, t)
  const icon = (site: ReferenceSiteConfig) => referenceSiteMeta(site).icon
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#0c0c0c', borderColor: '#262626', borderWidth: 1, borderRadius: 18, overflow: 'hidden' }}>
    <View style={{ ...row, padding: 8, backgroundColor: '#101010', borderBottomWidth: 1, borderColor: '#333333' }}>
      <Scroll horizontal style={{ flex: 1, minWidth: 110, height: 38 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        {sites().map(site => <ExternalLink icon={icon(site)} label={title(site)} url={site.url} disabled={busy()} />)}
        <ExternalLink icon="Headphones" label={t('Open KOOK community', '打开 KOOK 社区', '開啟 KOOK 社群', 'KOOK 커뮤니티 열기')} url={KOOK_INVITATION} disabled={busy()} />
      </Scroll>
      <Command primary icon="FileInput" label={t('Import poe.ninja link…', '导入 poe.ninja 链接…', '匯入 poe.ninja 連結…', 'poe.ninja 링크 가져오기…')}
        disabled={busy()} onPress={props.importLink} />
      <If when={props.openOverlay}>
        <Command icon="Layers" label={t('Open reference overlay', '打开资料浮窗', '開啟資料浮窗', '참고 오버레이 열기')}
          disabled={busy()} onPress={() => props.openOverlay?.()} />
      </If>
    </View>
    <View style={{ flex: 1, minHeight: 0, width: '100%', maxWidth: 760, alignSelf: 'center', padding: 16, gap: 10 }}>
    <View style={{ ...row, padding: 12, borderRadius: 12, backgroundImage: 'linear-gradient(110deg, #202020, #101010)', borderBottomWidth: 1, borderColor: '#333333' }}>
      <View style={{ flexGrow: 1, gap: 4 }}>
        <Text style={{ color: '#e3cf9b', fontSize: 17 }}>{t('Reference navigation', '资料站导航', '資料站導覽', '참고 사이트 탐색')}</Text>
        <Text style={{ color: '#ac9b7b', fontSize: 12 }}>{t('Reference sites open in your default browser.', '资料站会在默认浏览器打开。', '資料站會在預設瀏覽器開啟。', '참고 사이트는 기본 브라우저에서 열립니다.')}</Text>
      </View>
      <Command primary icon="Plus" label={t('Add reference site', '添加资料站', '新增資料站', '참고 사이트 추가')}
        disabled={busy() || !available() || restoring()} onPress={() => editSite()} />
      <Command compact icon="RotateCcw" label={t('Restore reference defaults', '恢复默认资料站', '還原預設資料站', '기본 참고 사이트 복원')}
        disabled={busy() || !available() || restoring()} onPress={() => { edit.set(null); restoring.set(true) }} />
    </View>
    <If when={restoring()}>
      <View style={row}>
        <Caption value={t('Replace your reference list with the defaults?', '用默认资料站替换当前列表？', '要以預設資料站取代目前清單嗎？', '현재 목록을 기본 목록으로 바꿀까요?')} />
        <Action label={t('Confirm restore defaults', '确认恢复默认', '確認還原預設', '기본 목록 복원 확인')}
          disabled={busy()} onPress={() => void change({ action: 'restoreDefaults' })} />
        <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => restoring.set(false)} />
      </View>
    </If>
    <If when={edit() !== null}>
      <View style={{ gap: 6 }}>
        <Field label={t('Site name', '资料站名称', '資料站名稱', '사이트 이름')} value={name()} onChange={name.set} disabled={busy()} />
        <Field label={t('HTTPS URL', 'HTTPS 地址', 'HTTPS 網址', 'HTTPS URL')} value={url()} onChange={url.set} disabled={busy()} />
        <View style={row}>
          <Action label={t('Save reference site', '保存资料站', '儲存資料站', '참고 사이트 저장')}
            disabled={busy() || !name().trim() || !url().trim()} onPress={save} />
          <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => edit.set(null)} />
        </View>
      </View>
    </If>
    <If when={error()}><Caption value={error()} /></If>
    <View style={row}>
      <Field label={t('Search reference sites', '搜索资料站', '搜尋資料站', '참고 사이트 검색')} value={query()} onChange={query.set}
        disabled={busy()} />
      <Action label={t('Clear filters', '清空筛选', '清除篩選', '필터 지우기')} disabled={busy() || (!query() && category() === 'all')}
        onPress={() => { query.set(''); category.set('all') }} />
    </View>
    <Scroll horizontal style={{ minHeight: 36, maxHeight: 42 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {categories.filter(key => key === 'all' || categoryCount(key) > 0).map(key =>
        <Action label={categoryLabel(key) + ' (' + categoryCount(key) + ')'} selected={category() === key}
          disabled={busy()} onPress={() => category.set(key)} />)}
    </Scroll>
    <Caption color="#ac9b7b" value={t(`${filtered().length} of ${sites().length} sites`, `显示 ${filtered().length} / ${sites().length} 个站点`,
      `顯示 ${filtered().length} / ${sites().length} 個站點`, `${sites().length}개 중 ${filtered().length}개 표시`)} />
    <If when={available() && filtered().length === 0}>
      <Caption value={t('No matching sites. Try another keyword or category.', '没有匹配的资料站，请更换关键词或分类。',
        '沒有符合的資料站，請更換關鍵字或分類。', '일치하는 사이트가 없습니다. 다른 검색어나 분류를 선택하세요.')} />
    </If>
    <List each={filtered()} keyExtractor={(site: ReferenceSiteConfig) => site.id}
      estimatedItemSize={94} style={{ flex: 1, minHeight: 0 }}>
      {(site: () => ReferenceSiteConfig) => <View style={{ paddingBottom: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingRight: 8, minHeight: 60,
          borderWidth: 1, borderColor: '#262626', backgroundColor: '#161616' }}>
          <ExternalLink detail icon={icon(site())} label={title(site())} url={site().url} disabled={busy()}
            description={t(...referenceSiteMeta(site()).description)} />
          <Command compact icon="Pencil" label={t('Edit', '编辑', '編輯', '편집') + ': ' + site().name}
            disabled={busy() || restoring()} onPress={() => editSite(site())} />
          <Command compact icon="Trash2" label={t('Remove', '移除', '移除', '제거') + ': ' + site().name}
            disabled={busy() || restoring() || sites().length === 1} onPress={() => void change({ action: 'remove', id: site().id })} />
        </View>
      </View>}
    </List>
    </View>
  </View>
}
