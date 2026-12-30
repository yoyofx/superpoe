import { cleanup, host, Scroll, signal, Text, View } from 'nsh'
import { Link } from 'nsh/base'
import { createReferenceSiteId } from '@/engine/referenceSites'
import type { ReferenceCategory, ReferenceSiteConfig } from '@/types/reference'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { Command, focusRing, Icon, KOOK_INVITATION } from './WorkbenchShell'
import { filterReferenceSites, referenceCategories, referenceSiteLabel, referenceSiteMeta, type ReferenceCategoryFilter } from './referenceCatalog'
import { createReferenceSitesStore, type ReferenceSiteChange } from './referenceSitesStore'

const referenceSites = createReferenceSitesStore({
  read: () => host.call<ReferenceSiteConfig[]>('referenceSites.read'),
  change: operation => host.call<ReferenceSiteConfig[]>('referenceSites.change', operation),
})

function ExternalLink(props: { label: string; url: string; icon: string; disabled?: boolean; detail?: boolean; description?: string; category?: string; recommended?: string; openLabel?: string }) {
  if (props.detail) return <Link href={props.url} openWith="system" accessibilityLabel={props.label} disabled={props.disabled}
    focusVisibleStyle={focusRing} hoverStyle={{ backgroundColor: '#1b1b1b' }}
    style={{ flex: 1, minWidth: 0, padding: 12, gap: 10, justifyContent: 'space-between' }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
      <View style={{ width: 36, height: 36, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderColor: '#333333', borderRadius: 9, backgroundColor: '#1a1a1a' }}>
        <Icon name={props.icon} size={16} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
          <Text style={{ color: '#ac9b7b', fontSize: 11, numberOfLines: 1 }}>{props.category}</Text>
          <If when={props.recommended}><Text style={{ color: '#8c8c8c', fontSize: 10 }}>{props.recommended}</Text></If>
        </View>
        <Text style={{ color: '#e7d6ad', fontSize: 14, numberOfLines: 1 }}>{props.label}</Text>
        <If when={props.description}><Text style={{ color: '#bababa', fontSize: 12, numberOfLines: 3 }}>{props.description}</Text></If>
        <Text style={{ color: '#857d6d', fontSize: 11, numberOfLines: 1 }}>{props.url.replace(/^https?:\/\//i, '').split(/[/?#]/, 1)[0]}</Text>
      </View>
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 8, borderTopWidth: 1, borderColor: '#303030' }}>
      <Icon name="FileOutput" size={13} />
      <Text style={{ flex: 1, color: '#d2d2d2', fontSize: 12, numberOfLines: 1 }}>{props.openLabel}</Text>
      <Icon name="ChevronRight" size={13} />
    </View>
  </Link>
  return <Link href={props.url} openWith="system" accessibilityLabel={props.label} disabled={props.disabled}
    focusVisibleStyle={focusRing} hoverStyle={{ backgroundColor: '#202020', borderColor: '#626262' }}
    style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9,
      paddingHorizontal: 10, paddingVertical: 7, borderWidth: 1, borderColor: 'transparent' }}>
    <Icon name={props.icon} size={16} />
    <Text style={{ color: '#dcc592', fontSize: 13, numberOfLines: 1 }}>{props.label + ' ↗'}</Text>
  </Link>
}

export function ReferencePage(props: { t: Translate; locked: boolean; importLink: () => void; openOverlay?: () => void; initialCategory?: ReferenceCategoryFilter }) {
  const { t } = props
  const sites = signal<ReferenceSiteConfig[]>([])
  const loading = signal(true)
  const available = signal(false)
  const busy = () => loading() || props.locked
  const edit = signal<string | null>(null)
  const name = signal('')
  const url = signal('')
  const draftCategory = signal<ReferenceCategory>('custom')
  const error = signal('')
  const restoring = signal(false)
  const query = signal('')
  const category = signal<ReferenceCategoryFilter>(props.initialCategory ?? 'all')
  const filtered = () => filterReferenceSites(sites(), category(), query(), t)
  const viewportWidth = signal(0)
  const cardWidth = () => {
    const available = Math.max(1, viewportWidth() - 80)
    const columns = Math.min(6, Math.max(1, Math.floor((available + 10) / 255)))
    return Math.max(1, Math.floor((available - (columns - 1) * 10) / columns))
  }
  const editCategories: ReferenceCategory[] = ['builds', 'database', 'trade', 'tools', 'official', 'custom']
  const categories: ReferenceCategoryFilter[] = ['all', 'favorites', ...editCategories]
  const categoryLabel = (key: ReferenceCategoryFilter) => key === 'all'
    ? t('common.all') : key === 'favorites'
      ? t('reference.favorites') : t(referenceCategories[key])
  const categoryCount = (key: ReferenceCategoryFilter) => key === 'all' ? sites().length
    : key === 'favorites' ? sites().filter(site => site.favorite).length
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
    draftCategory.set(site ? referenceSiteMeta(site).category : 'custom')
    error.set('')
  }

  async function change(operation: ReferenceSiteChange) {
    if (busy()) return
    loading.set(true)
    error.set('')
    try {
      await referenceSites.change(operation)
      if (operation.action !== 'toggleFavorite') { edit.set(null); restoring.set(false) }
      if (operation.action === 'save' || operation.action === 'restoreDefaults') { query.set(''); category.set('all') }
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      loading.set(false)
    }
  }

  function save() {
    const id = edit()
    if (id === null) return
    void change({ action: 'save', id: id || createReferenceSiteId(sites()), name: name(), url: url(), category: draftCategory() })
  }

  const title = (site: ReferenceSiteConfig) => referenceSiteLabel(site, t)
  const icon = (site: ReferenceSiteConfig) => referenceSiteMeta(site).icon
  return <View style={{ flex: 1, minHeight: 0, backgroundColor: '#0c0c0c', borderColor: '#262626', borderWidth: 1, borderRadius: 18, overflow: 'hidden' }}>
    <View style={{ ...row, padding: 8, backgroundColor: '#101010', borderBottomWidth: 1, borderColor: '#333333' }}>
      <Scroll horizontal style={{ flex: 1, minWidth: 110, height: 38 }} contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
        {sites().map(site => <ExternalLink icon={icon(site)} label={title(site)} url={site.url} disabled={busy()} />)}
        <ExternalLink icon="Headphones" label={t('reference.openKookCommunity')} url={KOOK_INVITATION} disabled={busy()} />
      </Scroll>
      <Command primary icon="FileInput" label={t('reference.importPoeNinjaLinkProgress')}
        disabled={busy()} onPress={props.importLink} />
      <If when={props.openOverlay}>
        <Command icon="Layers" label={t('reference.openReferenceOverlay')}
          disabled={busy()} onPress={() => props.openOverlay?.()} />
      </If>
    </View>
    <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ padding: 16, gap: 10 }}
      onLayout={({ bounds }) => { if (bounds.size.width !== viewportWidth()) viewportWidth.set(bounds.size.width) }}>
    <View style={{ ...row, padding: 16, borderRadius: 14, backgroundImage: 'linear-gradient(110deg, #202020, #101010)', borderWidth: 1, borderColor: '#333333' }}>
      <View style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
        borderColor: '#444444', borderRadius: 11, backgroundColor: '#161616' }}><Icon name="Layers" size={20} /></View>
      <View style={{ flexGrow: 1, minWidth: 160, gap: 4 }}>
        <Text style={{ color: '#9c9689', fontSize: 10 }}>{t('reference.directoryTitle')}</Text>
        <Text style={{ color: '#f1f1f1', fontSize: 17 }}>{t('reference.referenceNavigation')}</Text>
        <Text style={{ color: '#ac9b7b', fontSize: 12 }}>{t('reference.referenceSitesOpenInYourDefaultBrowser')}</Text>
      </View>
      <Command primary icon="Plus" label={t('reference.addReferenceSite')}
        disabled={busy() || !available() || restoring()} onPress={() => editSite()} />
      <Command compact icon="RotateCcw" label={t('reference.restoreReferenceDefaults')}
        disabled={busy() || !available() || restoring()} onPress={() => { edit.set(null); restoring.set(true) }} />
    </View>
    <If when={restoring()}>
      <View style={row}>
        <Caption value={t('reference.replaceYourReferenceListWithTheDefaults')} />
        <Action label={t('reference.confirmRestoreDefaults')}
          disabled={busy()} onPress={() => void change({ action: 'restoreDefaults' })} />
        <Action label={t('common.cancel')} disabled={busy()} onPress={() => restoring.set(false)} />
      </View>
    </If>
    <If when={edit() !== null}>
      <View style={{ gap: 6 }}>
        <Field label={t('reference.siteName')} value={name()} onChange={name.set} disabled={busy()} />
        <Field label={t('reference.httpsUrl')} value={url()} onChange={url.set} disabled={busy()} />
        <Caption value={t('common.category')} />
        <View style={row}>{editCategories.map(key => <Action label={t(referenceCategories[key])} selected={draftCategory() === key}
          disabled={busy()} onPress={() => draftCategory.set(key)} />)}</View>
        <View style={row}>
          <Action label={t('reference.saveReferenceSite')}
            disabled={busy() || !name().trim() || !url().trim()} onPress={save} />
          <Action label={t('common.cancel')} disabled={busy()} onPress={() => edit.set(null)} />
        </View>
      </View>
    </If>
    <If when={error()}><Caption value={error()} /></If>
    <View style={viewportWidth() >= 1050 ? { flexDirection: 'row', alignItems: 'center', gap: 8 } : { gap: 8 }}>
      <View style={{ ...row, flex: viewportWidth() >= 1050 ? 1 : undefined, minWidth: 0 }}>
        <Field label={t('reference.searchReferenceSites')} value={query()} onChange={query.set}
          disabled={busy()} />
        <Action label={t('reference.clearFilters')} disabled={busy() || (!query() && category() === 'all')}
          onPress={() => { query.set(''); category.set('all') }} />
      </View>
      <Scroll horizontal style={{ flex: viewportWidth() >= 1050 ? 1 : undefined, minWidth: 0, height: 38 }}
        contentStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {categories.filter(key => key === 'all' || key === 'favorites' || categoryCount(key) > 0).map(key =>
          <Action label={categoryLabel(key) + ' (' + categoryCount(key) + ')'} selected={category() === key}
            disabled={busy()} onPress={() => category.set(key)} />)}
      </Scroll>
    </View>
    <View style={{ minWidth: 0, gap: 12, padding: 12, borderWidth: 1, borderColor: '#292929', borderRadius: 15, backgroundColor: '#0e0e0e' }}>
      <View style={{ ...row, justifyContent: 'space-between' }}>
        <View style={{ gap: 3 }}>
          <Text style={{ color: '#857d6d', fontSize: 10 }}>{t('reference.directoryHeading')}</Text>
          <Text style={{ color: '#f1f1f1', fontSize: 15 }}>{category() === 'all'
            ? t('reference.allReferenceSites') : categoryLabel(category())}</Text>
        </View>
        <Caption color="#ac9b7b" value={t('reference.siteCount', { visible: filtered().length, total: sites().length })} />
      </View>
      <If when={available() && filtered().length === 0}>
        <Caption value={category() === 'favorites' && !query().trim()
          ? t('reference.noFavoriteSitesYetSelectAStarToAddOne')
          : t('reference.noMatchingSitesTryAnotherKeywordOrCategory')} />
      </If>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 10 }}>
        {filtered().map(site => <View style={{ width: cardWidth(), minHeight: 192, borderWidth: 1, borderColor: '#303030',
          borderRadius: 12, overflow: 'hidden', backgroundColor: '#141414' }}>
          <ExternalLink detail icon={icon(site)} label={title(site)} url={site.url} disabled={busy()}
            category={categoryLabel(referenceSiteMeta(site).category)} description={t(referenceSiteMeta(site).description)}
            recommended={site.builtIn ? t('reference.recommended') : undefined}
            openLabel={t('reference.openInBrowser')} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, padding: 6, borderTopWidth: 1, borderColor: '#303030' }}>
            <Action label={site.favorite ? '★' : '☆'} selected={site.favorite}
              accessibilityLabel={(site.favorite ? t('reference.removeFromFavorites')
                : t('reference.addToFavorites')) + ': ' + site.name}
              disabled={busy() || restoring()} onPress={() => void change({ action: 'toggleFavorite', id: site.id })} />
            <View style={{ flex: 1 }} />
            <Command compact icon="Pencil" label={t('toolbar.edit') + ': ' + site.name}
              disabled={busy() || restoring()} onPress={() => editSite(site)} />
            <Command compact icon="Trash2" label={t('common.remove') + ': ' + site.name}
              disabled={busy() || restoring() || sites().length === 1} onPress={() => void change({ action: 'remove', id: site.id })} />
          </View>
        </View>)}
      </View>
    </View>
    </Scroll>
  </View>
}
