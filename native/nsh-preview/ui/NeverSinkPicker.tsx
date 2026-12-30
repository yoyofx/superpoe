import { cleanup, host, Scroll, signal, View } from 'nsh'
import { fallbackNeverSinkCatalog, loadNeverSinkCatalog, normalizeNeverSinkCatalog, type NeverSinkAsset } from '@/engine/neverSinkCatalog'
import { validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { NEVER_SINK_TIERS, parseNeverSinkTier } from '@/components/market/currency/filter/shared/neversink'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { LiveFilterPickerDialog } from './LiveFilterPickerDialog'

export interface NeverSinkBase { name: string; text: string }

const fallback = fallbackNeverSinkCatalog()
const knownNames = new Set(fallback.assets.map(asset => asset.name))
const knownTier = (asset: NeverSinkAsset) => knownNames.has(asset.name)
const cacheMaxAge = 6 * 60 * 60_000

export function NeverSinkPicker(props: { t: Translate; locked: boolean; onUse: (file: NeverSinkBase) => void; onClose: () => void }) {
  const { t } = props
  const catalog = signal(fallback)
  const loading = signal(false)
  const downloading = signal('')
  const downloadError = signal('')
  let mounted = true
  cleanup(() => { mounted = false })

  async function load(force = false) {
    if (loading()) return
    loading.set(true)
    try {
      const cached = normalizeNeverSinkCatalog(await host.call('liveFilter.readNeverSinkCatalog').catch(() => null))
      if (cached) cached.assets = cached.assets.filter(knownTier)
      const age = Date.now() - Date.parse(cached?.checkedAt ?? '')
      if (!force && cached?.assets.length && age >= 0 && age < cacheMaxAge) {
        if (mounted) catalog.set({ ...cached, source: 'cache', stale: false })
        return
      }
      if (!mounted) return
      const result = await loadNeverSinkCatalog({
        cached, acceptAsset: knownTier,
        fetchImpl: async (url, options) => {
          const data = await host.call('liveFilter.neverSinkCatalogFetch', { url }, { timeout: 0, signal: options?.signal })
          return { ok: true, status: 200, json: async () => data }
        },
      })
      if (mounted && (result.source === 'github' || result.source === 'jsdelivr')) {
        await host.call('liveFilter.saveNeverSinkCatalog', result).catch(error => console.warn('Could not cache NeverSink tiers', error))
      }
      if (mounted) catalog.set(result)
    } finally {
      if (mounted) loading.set(false)
    }
  }

  async function download(asset: NeverSinkAsset) {
    if (props.locked || downloading()) return
    downloading.set(asset.name)
    downloadError.set('')
    try {
      const base = await host.call<NeverSinkBase>('liveFilter.downloadNeverSink', { name: asset.name }, { timeout: 0 })
      if (!mounted) return
      validateLiveFilterBase(base.text)
      props.onUse(base)
    } catch (error) {
      if (mounted) downloadError.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (mounted) downloading.set('')
    }
  }

  void load()
  const catalogLabel = () => {
    const { source, tag, stale } = catalog()
    const version = /^[a-z\d._-]{1,64}$/i.test(tag) ? tag : 'main'
    if (source === 'github') return `NeverSink · GitHub · ${version}`
    if (source === 'jsdelivr') return `NeverSink · jsDelivr · ${version}`
    if (source === 'cache') return stale
      ? t('liveFilter.neverSinkLastKnownCatalog')
      : t('liveFilter.neverSinkCachedCatalog')
    return t('liveFilter.neverSinkBuiltInTiers')
  }

  return <LiveFilterPickerDialog title={t('liveFilter.neverSinkFilterDownload')} onClose={props.onClose}>
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <View style={row}>
      <Caption value={catalogLabel()} />
      <Action label={t('liveFilter.refreshNeverSinkList')}
        disabled={loading() || props.locked} onPress={() => void load(true)} />
      <Action label={t('liveFilter.closeNeverSinkList')} onPress={props.onClose} />
    </View>
    <Caption value={t('liveFilter.downloadATierToUseAsThePreviewBase')} />
    <If when={loading()}><Caption value={t('liveFilter.checkingNeverSinkCatalogProgress')} /></If>
    <If when={downloading()}><Caption value={t('liveFilter.downloadingAndCheckingTheFilterProgress')} /></If>
    <If when={downloadError()}><Caption value={downloadError()} /></If>
    <Scroll style={{ flex: 1 }}>
      <View style={{ gap: 5 }}>
        {catalog().assets.map(asset => {
          const { code, labelKey, descriptionKey } = NEVER_SINK_TIERS[parseNeverSinkTier(asset.name)!]
          return <View style={row}>
            <Action label={t('liveFilter.downloadTier', { code })}
              disabled={!!downloading() || props.locked} onPress={() => void download(asset)} />
            <View style={{ flex: 1 }}><Caption value={t(labelKey)} /><Caption value={t(descriptionKey)} /></View>
          </View>
        })}
      </View>
    </Scroll>
    </View>
  </LiveFilterPickerDialog>
}
