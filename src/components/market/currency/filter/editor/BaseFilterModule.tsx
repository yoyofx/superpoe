import { useState } from 'react'
import { ChevronDown, Download, FileSearch, FolderOpen, PackageSearch, RefreshCw, Trash2 } from 'lucide-react'
import { filterSharedMessages } from '@/i18n/messages/filterShared'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Alert, Badge, Button, Chip, CollapsiblePanel, DropdownMenu, IconButton } from '../shared/ui'
import { Modal } from '../shared/Dialog'
import { NEVER_SINK_TIERS, baseFileLabel, parseNeverSinkTier } from '../shared/neversink'

const PREVIEW_LIMIT = 12

function BasePickerDialog() {
  const l = useFilterLabel()
  const picker = useLiveFilterStore((state) => state.basePicker)
  const setPicker = useLiveFilterStore((state) => state.setBasePicker)
  const scanBusy = useLiveFilterStore((state) => state.scanBusy)
  const scanError = useLiveFilterStore((state) => state.scanError)
  const scanResults = useLiveFilterStore((state) => state.scanResults)
  const neversink = useLiveFilterStore((state) => state.neversink)
  const neversinkBusy = useLiveFilterStore((state) => state.neversinkBusy)
  const neversinkDownloadBusy = useLiveFilterStore((state) => state.neversinkDownloadBusy)
  const neversinkError = useLiveFilterStore((state) => state.neversinkError)
  const scanBaseFilters = useLiveFilterStore((state) => state.scanBaseFilters)
  const listNeverSink = useLiveFilterStore((state) => state.listNeverSink)
  const setBasePath = useLiveFilterStore((state) => state.setBasePath)
  const downloadNeverSink = useLiveFilterStore((state) => state.downloadNeverSink)
  const editingNew = useLiveFilterStore((state) => state.editingNew)
  const draftBasePath = useLiveFilterStore((state) => state.draftBasePath)
  const filterState = useLiveFilterStore((state) => state.state)
  const [hideDownloads, setHideDownloads] = useState(false)

  if (!picker || picker.kind === 'file') return null
  const scanning = picker.kind === 'scan'
  const busy = scanning ? scanBusy : Boolean(neversinkDownloadBusy)
  const error = scanning ? scanError : neversinkError
  const title = scanning ? l('Choose in-game filter', '选择游戏内过滤器', '選擇遊戲內篩選器') : l('NeverSink filter download', 'NeverSink 过滤器下载', 'NeverSink 篩選器下載')
  const description = scanning
    ? l('Scan the game filter directory. Choosing one replaces the current base filter.', '扫描游戏过滤器目录。选择后会替换当前的基础过滤器。', '掃描遊戲篩選器目錄。選擇後會取代目前的基礎篩選器。')
    : l('Fetched from GitHub, jsDelivr or a mirror. Downloading a tier applies it as this plan’s base filter.', '从 GitHub、jsDelivr 或镜像获取。下载后会自动作为当前方案的基础过滤器。', '從 GitHub、jsDelivr 或鏡像取得。下載後會自動作為目前方案的基礎篩選器。')
  const scanOptions = (scanResults ?? []).filter((entry) => !hideDownloads || !entry.path.includes('downloads'))
  const sinkOptions = (neversink?.assets ?? [])
    .map((asset) => ({ asset, tier: parseNeverSinkTier(asset.name) }))
    .sort((a, b) => (a.tier ?? 99) - (b.tier ?? 99) || a.asset.name.localeCompare(b.asset.name))
  const versionLabel = neversink?.source === 'fallback'
    ? l('Built-in 7 tiers', '内置 7 档', '內建 7 檔')
    : neversink && /^\d/.test(neversink.tag) ? `v${neversink.tag}` : l('Latest version', '最新版本', '最新版本')
  const sourceLabel = neversink?.source === 'jsdelivr'
    ? 'jsDelivr'
    : neversink?.source === 'cache'
      ? l('Cached list', '缓存列表', '快取清單')
      : neversink?.source === 'fallback'
        ? l('Built-in fallback', '内置备用', '內建備用')
        : 'GitHub'
  const sourceTitle = neversink?.checkedAt
    ? l(`Last checked: ${neversink.checkedAt}`, `上次检查：${neversink.checkedAt}`, `上次檢查：${neversink.checkedAt}`)
    : undefined
  const activeBasePath = editingNew ? draftBasePath : filterState?.basePath
  const activeBaseName = activeBasePath?.split(/[\\/]/).pop()
  const activeTier = activeBaseName ? parseNeverSinkTier(activeBaseName) : undefined
  return <Modal open onClose={() => setPicker(undefined)} title={title} description={description} size="md" busy={busy}
    footer={<>
      {scanning && <Button variant="ghost" disabled={busy} onClick={() => void scanBaseFilters()}>{l('Rescan', '重新扫描', '重新掃描')}</Button>}
      {!scanning && <Button variant="ghost" disabled={neversinkBusy || busy} onClick={() => void listNeverSink(true)}><RefreshCw className={neversinkBusy ? 'fl-scan-spin' : undefined} />{l('Refresh list', '刷新列表', '重新整理清單')}</Button>}
      <Button onClick={() => setPicker(undefined)}>{l('Close', '关闭', '關閉')}</Button>
    </>}>
    {scanning && <div className="fl-form-stack">
      <label className="fl-switch fl-switch-row"><button type="button" role="switch" aria-checked={hideDownloads} className={`fl-switch-track ${hideDownloads ? 'fl-switch-on' : ''}`} onClick={() => setHideDownloads(!hideDownloads)}><span className="fl-switch-thumb" /></button><span className="fl-switch-label">{l('Hide downloaded filters', '隐藏已下载过滤器', '隱藏已下載篩選器')}</span></label>
      {busy && <p className="fl-muted">{l('Scanning…', '正在扫描…', '正在掃描…')}</p>}
      {error && <Alert tone="ember">{error}</Alert>}
      {!busy && !error && !scanOptions.length && <p className="fl-muted">{l('No usable filters found. Choose a local file, or download a filter.', '没有找到可用的过滤器。可以选择本地文件，或下载过滤器。', '沒有找到可用的篩選器。可以選擇本機檔案，或下載篩選器。')}</p>}
      {!busy && scanOptions.length > 0 && <div className="fl-scan-list">{scanOptions.map((entry) => <button key={entry.path} type="button" onClick={() => void setBasePath(entry.path)}><span>{entry.name}</span><small>{entry.path}</small></button>)}</div>}
    </div>}
    {!scanning && <div className="fl-form-stack">
      {neversink && <div className="fl-neversink-meta">
        <Badge tone={neversink.source === 'fallback' ? 'ember' : neversink.source === 'cache' ? 'gold' : 'sage'} title={sourceTitle}>{sourceLabel}</Badge>
        <Badge tone="gold">{versionLabel}</Badge>
        <span className="fl-muted">{l(`${sinkOptions.length} tiers available`, `共 ${sinkOptions.length} 个档位`, `共 ${sinkOptions.length} 個檔位`)}</span>
        {neversinkBusy && <span className="fl-muted fl-neversink-loading"><RefreshCw className="fl-scan-spin" />{l('Refreshing online list…', '正在更新在线列表…', '正在更新線上清單…')}</span>}
      </div>}
      {error && <Alert tone="ember">{error}</Alert>}
      {!neversinkBusy && !error && (neversink?.source === 'cache' || neversink?.source === 'fallback') && <Alert tone="gold" title={neversink.source === 'cache' ? l('Using a cached list', '正在使用缓存列表', '正在使用快取清單') : l('Online list unavailable', '在线列表暂不可用', '線上清單暫時無法使用')}>
        {neversink.source === 'cache'
          ? l('Downloading still works. Refresh the list to check the latest NeverSink version.', '仍可正常下载；点击“刷新列表”可检查 NeverSink 最新版本。', '仍可正常下載；點擊「重新整理清單」可檢查 NeverSink 最新版本。')
          : l('The built-in 7 tiers are shown. Downloads still try GitHub, jsDelivr and mirrors in parallel; if all fail, choose a local .filter file.', '已显示内置的 7 个档位。下载仍会并行尝试 GitHub、jsDelivr 和镜像；若全部失败，请选择本地 .filter 文件。', '已顯示內建的 7 個檔位。下載仍會並行嘗試 GitHub、jsDelivr 和鏡像；若全部失敗，請選擇本機 .filter 檔案。')}
      </Alert>}
      {!sinkOptions.length && !neversinkBusy && <p className="fl-muted">{l('The download source returned no .filter files.', '下载源没有返回可用的 .filter 文件。', '下載來源沒有回傳可用的 .filter 檔案。')}</p>}
      {sinkOptions.length > 0 && <>
        <Alert tone="gold" title={l('Which tier should I pick?', '该选哪个档位？', '該選哪個檔位？')}>
          {l('The 7 tiers only control how much is hidden — the higher the number, the fewer items you see. 2-SEMI-STRICT is the official starting point for new players.', '7 个档位只决定隐藏物品的多少：数字越大，看到的物品越少。官方推荐新手从 2-SEMI-STRICT 开始。', '7 個檔位只決定隱藏物品的多寡：數字越大，看到的物品越少。官方推薦新手從 2-SEMI-STRICT 開始。')}
        </Alert>
        <div className="fl-neversink-list">
          {sinkOptions.map(({ asset, tier }) => {
            const info = tier !== undefined ? NEVER_SINK_TIERS[tier] : undefined
            const isActive = info !== undefined && tier === activeTier
            const rowDownloading = neversinkDownloadBusy === asset.url
            return <div key={asset.url} className={`fl-neversink-row ${info?.badge === 'recommended' ? 'fl-neversink-recommended' : ''}`}>
              <div className="fl-neversink-main">
                <div className="fl-neversink-head">
                  <strong>{info ? `${info.tier} · ${filterSharedMessages[info.labelKey][l.language()]}` : asset.name}</strong>
                  {info && <Badge>{info.code}</Badge>}
                  {isActive && <Badge tone="sage">{l('In use', '当前使用', '目前使用')}</Badge>}
                  {info?.badge === 'recommended' && <Badge tone="sage">{l('Recommended for beginners', '新手推荐', '新手推薦')}</Badge>}
                  {info?.badge === 'caution' && <Badge tone="ember" title={l('The author advises against using Very Strict or above while leveling.', '作者不建议练级期间使用 Very Strict 及以上档位。', '作者不建議練級期間使用 Very Strict 及以上檔位。')}>{l('Not for leveling', '不建议练级期使用', '不建議練級期使用')}</Badge>}
                </div>
                <p className="fl-neversink-desc">{info ? filterSharedMessages[info.descriptionKey][l.language()] : asset.name}</p>
              </div>
              <div className="fl-neversink-actions">
                {asset.size > 0 && <small>{Math.round(asset.size / 1024)} KB</small>}
                <Button size="sm" variant="primary" disabled={Boolean(neversinkDownloadBusy)} onClick={() => void downloadNeverSink(asset)}>{isActive || rowDownloading ? <RefreshCw className={rowDownloading ? 'fl-scan-spin' : undefined} /> : <Download />}{rowDownloading ? l('Downloading…', '正在下载…', '正在下載…') : isActive ? l('Update', '更新', '更新') : l('Download', '下载', '下載')}</Button>
              </div>
            </div>
          })}
        </div>
        <p className="fl-muted fl-neversink-note">{l('NeverSink filters do not auto-update; the author recommends redownloading at least once per league.', 'NeverSink 过滤器不会自动更新，作者建议每个赛季至少重新下载一次。', 'NeverSink 篩選器不會自動更新，作者建議每個賽季至少重新下載一次。')}</p>
      </>}
    </div>}
  </Modal>
}

export function BaseFilterModule() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((store) => store.state)
  const draft = useLiveFilterStore((store) => store.draft)
  const editingNew = useLiveFilterStore((store) => store.editingNew)
  const draftBasePath = useLiveFilterStore((store) => store.draftBasePath)
  const open = useLiveFilterStore((store) => store.baseFilterOpen)
  const setOpen = useLiveFilterStore((store) => store.setBaseFilterOpen)
  const setBasePicker = useLiveFilterStore((store) => store.setBasePicker)
  const pickBaseFile = useLiveFilterStore((store) => store.pickBaseFile)
  const clearBase = useLiveFilterStore((store) => store.clearBase)
  const setPicker = useLiveFilterStore((store) => store.setPicker)
  const setExcluded = useLiveFilterStore((store) => store.setExcluded)
  const scanBaseFilters = useLiveFilterStore((store) => store.scanBaseFilters)
  const listNeverSink = useLiveFilterStore((store) => store.listNeverSink)
  const basePath = editingNew ? draftBasePath : state?.basePath
  const baseName = baseFileLabel(basePath)
  const skipped = draft?.excluded ?? []
  const catalog = useLiveFilterStore((store) => store.catalog)
  const itemName = (id: string) => {
    const item = catalog.find((entry) => entry.id === id)
    return item ? `${item.localName || item.name}${item.gemLevel !== undefined ? ` · Lv.${item.gemLevel}` : ''}` : id
  }

  return <>
    <CollapsiblePanel open={open} onOpenChange={setOpen} title={l('Base filter', '基础过滤器', '基礎篩選器')}
      summary={<span className={!baseName ? 'fl-text-ember' : undefined}>{baseName ?? (basePath ? l('Choose a base filter', '待选择', '待選擇') : l('Custom rules only', '仅自定义规则', '僅自訂規則'))}</span>}
      actions={basePath ? <Badge tone="muted">{l(`Skip ${skipped.length}`, `跳过 ${skipped.length} 项`, `跳過 ${skipped.length} 項`)}</Badge> : undefined}
      bodyClassName="fl-panel-pad">
      <div className="fl-base-row">
        <div className="fl-base-info">
          <p className="fl-base-name" title={basePath}>{baseName ?? (basePath ? l('Choose a base filter', '选择基础过滤器', '選擇基礎篩選器') : l('Custom rules only', '仅自定义规则', '僅自訂規則'))}</p>
          <p className="fl-base-hint">{editingNew
            ? basePath
              ? l('This base filter will be saved together with the plan.', '基础过滤器将随方案一起保存。', '基礎篩選器將隨方案一起儲存。')
              : l('Choose a base filter; it will be saved together with the plan.', '选择基础过滤器后，将随方案一起保存。', '選擇基礎篩選器後，將隨方案一起儲存。')
            : basePath ? l('Local file', '本地文件', '本機檔案') : l('Custom rules stack on top of the game default display.', '自定义规则会叠加在游戏默认显示之上。', '自訂規則會疊加在遊戲預設顯示之上。')}</p>
        </div>
        <div className="fl-base-actions">
          <Button variant="primary" size="sm" onClick={() => { setBasePicker({ kind: 'scan' }); void scanBaseFilters() }}><FileSearch />{l('Choose in-game filter', '选择游戏内过滤器', '選擇遊戲內篩選器')}</Button>
          <Button size="sm" onClick={() => { setBasePicker({ kind: 'neversink' }); void listNeverSink() }}><Download />{l('NeverSink filter download', 'NeverSink 过滤器下载', 'NeverSink 篩選器下載')}</Button>
          <DropdownMenu label={l('Other sources', '其他来源', '其他來源')} trigger={<Button size="sm"><FolderOpen />{l('Other sources', '其他来源', '其他來源')}<ChevronDown /></Button>} items={[
            { label: l('Choose local file…', '选择本地文件…', '選擇本機檔案…'), icon: <FolderOpen />, onSelect: () => void pickBaseFile() },
          ]} />
          {basePath && <Button size="sm" variant="ghost" onClick={() => void clearBase()}><Trash2 />{l('Clear base filter', '清除基础过滤器', '清除基礎篩選器')}</Button>}
        </div>
      </div>
      {basePath && <div className="fl-skipped">
        <div className="fl-skipped-head">
          <div>
            <h3>{l('Skipped items', '跳过物品', '跳過物品')}</h3>
            <p className="fl-muted">{l('Items on this list keep the base filter’s rules and effects.', '名单中的物品沿用基础过滤器的规则和特效。', '名單中的物品沿用基礎篩選器的規則和特效。')}</p>
          </div>
          <div className="fl-skipped-actions">
            <Badge tone="muted">{l(`Skipped ${skipped.length}`, `已跳过 ${skipped.length} 项`, `已跳過 ${skipped.length} 項`)}</Badge>
            <Button size="sm" onClick={() => setPicker({ kind: 'excluded' })}><PackageSearch />{l('Edit list', '编辑名单', '編輯名單')}</Button>
            {skipped.length > 0 && <Button size="sm" variant="ghost" onClick={() => setExcluded([])}>{l('Clear list', '清空名单', '清空名單')}</Button>}
          </div>
        </div>
        {skipped.length > 0 && <div className="fl-chip-row">
          {skipped.slice(0, PREVIEW_LIMIT).map((id) => <Chip key={id}>{itemName(id)}</Chip>)}
          {skipped.length > PREVIEW_LIMIT && <Chip>{l(`${skipped.length - PREVIEW_LIMIT} more`, `另有 ${skipped.length - PREVIEW_LIMIT} 项`, `另有 ${skipped.length - PREVIEW_LIMIT} 項`)}</Chip>}
        </div>}
      </div>}
    </CollapsiblePanel>
    <BasePickerDialog />
  </>
}
