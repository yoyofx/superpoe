import { cleanup, host, Scroll, signal, View } from 'nsh'
import { fallbackNeverSinkCatalog, loadNeverSinkCatalog, normalizeNeverSinkCatalog, type NeverSinkAsset } from '@/engine/neverSinkCatalog'
import { validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { NEVER_SINK_TIERS, parseNeverSinkTier } from '@/components/market/currency/filter/shared/neversink'
import type { Language } from '@/i18n/translationLoader'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { LiveFilterPickerDialog } from './LiveFilterPickerDialog'

export interface NeverSinkBase { name: string; text: string }

const fallback = fallbackNeverSinkCatalog()
const knownNames = new Set(fallback.assets.map(asset => asset.name))
const knownTier = (asset: NeverSinkAsset) => knownNames.has(asset.name)
const cacheMaxAge = 6 * 60 * 60_000

export function NeverSinkPicker(props: { t: Translate; language: Language; locked: boolean; onUse: (file: NeverSinkBase) => void; onClose: () => void }) {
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
      ? t('NeverSink · Last known catalog', 'NeverSink · 上次可用档位', 'NeverSink · 上次可用檔位', 'NeverSink · 마지막 목록')
      : t('NeverSink · Cached catalog', 'NeverSink · 缓存档位', 'NeverSink · 快取檔位', 'NeverSink · 캐시 목록')
    return t('NeverSink · Built-in tiers', 'NeverSink · 内置档位', 'NeverSink · 內建檔位', 'NeverSink · 기본 등급')
  }

  return <LiveFilterPickerDialog title={t('NeverSink filter download', 'NeverSink 过滤器下载', 'NeverSink 篩選器下載', 'NeverSink 필터 다운로드')} onClose={props.onClose}>
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <View style={row}>
      <Caption value={catalogLabel()} />
      <Action label={t('Refresh NeverSink list', '刷新 NeverSink 列表', '重新整理 NeverSink 清單', 'NeverSink 목록 새로고침')}
        disabled={loading() || props.locked} onPress={() => void load(true)} />
      <Action label={t('Close NeverSink list', '关闭 NeverSink 列表', '關閉 NeverSink 清單', 'NeverSink 목록 닫기')} onPress={props.onClose} />
    </View>
    <Caption value={t('Download a tier to use as the preview base.', '下载档位后用作当前预览的底滤。', '下載檔位後用作目前預覽的底濾。', '등급을 내려받아 미리보기의 기본 필터로 사용합니다.')} />
    <If when={loading()}><Caption value={t('Checking NeverSink catalog…', '正在检查 NeverSink 档位…', '正在檢查 NeverSink 檔位…', 'NeverSink 목록 확인 중…')} /></If>
    <If when={downloading()}><Caption value={t('Downloading and checking the filter…', '正在下载并校验过滤器…', '正在下載並驗證過濾器…', '필터를 내려받아 확인하는 중…')} /></If>
    <If when={downloadError()}><Caption value={downloadError()} /></If>
    <Scroll style={{ flex: 1 }}>
      <View style={{ gap: 5 }}>
        {catalog().assets.map(asset => {
          const { code, label } = NEVER_SINK_TIERS[parseNeverSinkTier(asset.name)!]
          return <View style={row}>
            <Action label={t(`Download ${code}`, `下载 ${code}`, `下載 ${code}`, `${code} 다운로드`)}
              disabled={!!downloading() || props.locked} onPress={() => void download(asset)} />
            <Caption value={props.language === 'zh-rCN' ? label.cn : props.language === 'zh-rTW' ? label.tw : label.en} />
          </View>
        })}
      </View>
    </Scroll>
    </View>
  </LiveFilterPickerDialog>
}
