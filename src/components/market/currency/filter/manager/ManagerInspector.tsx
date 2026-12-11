import { useEffect, useState } from 'react'
import { Eye, EyeOff, FilePen, Plus, PackageOpen, Pencil, Share2, Settings, Trash2, Copy, Download, RefreshCw } from 'lucide-react'
import { useFilterLabel, formatTime, countdownText } from '../i18n'
import { baseFileLabel } from '../shared/neversink'
import { useLiveFilterStore } from '../store'
import { Badge, Button, EmptyState, Field, IconButton, Panel, StatusDot, Switch, TextInput, useNow } from '../shared/ui'
import { Modal } from '../shared/Dialog'

function RulesOrder({ plan }: { plan?: { rules?: { id: string; name: string; enabled: boolean; hidden: boolean }[] } }) {
  const l = useFilterLabel()
  const rules = plan?.rules ?? []
  if (!rules.length) return <p className="fl-muted">{l('No custom rules.', '没有自定义规则。', '沒有自訂規則。')}</p>
  return <ol className="fl-rules-order">{rules.map((rule, index) => (
    <li key={rule.id}>
      <span className="fl-rules-index">{index + 1}</span>
      <span className={rule.enabled ? '' : 'fl-line-through'} title={rule.name}>{rule.name}</span>
      {rule.hidden ? <EyeOff className="fl-icon-ember" /> : rule.enabled && <Eye className="fl-icon-faint" />}
    </li>
  ))}</ol>
}

function SchemeDetail() {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const detail = useLiveFilterStore((state) => state.schemeDetail)
  const refreshing = useLiveFilterStore((state) => state.state?.library.plans.find((plan) => plan.id === state.schemeDetail?.id)?.refreshing)
  const now = useNow()
  if (!detail) return null
  const nextRefreshMs = detail.nextRefreshAt ? Date.parse(detail.nextRefreshAt) - now : undefined
  const rules = detail.plan?.rules ?? []
  const enabled = rules.filter((rule) => rule.enabled).length
  const hidden = rules.filter((rule) => rule.enabled && rule.hidden).length
  const rows: Array<[string, string]> = [
    [l('League', '赛季', '賽季'), detail.leagueId || l('Undecided league', '待选赛季', '待選賽季')],
    [l('Base filter', '基础过滤器', '基礎篩選器'), detail.basePath ? baseFileLabel(detail.basePath) ?? '--' : l('Custom rules only', '仅自定义规则', '僅自訂規則')],
    [l('Rules', '规则', '規則'), l(`${rules.length} rules · ${enabled} enabled · ${hidden} hidden`, `${rules.length} 条 · 启用 ${enabled} · 隐藏 ${hidden}`, `${rules.length} 條 · 啟用 ${enabled} · 隱藏 ${hidden}`)],
    [l('File updated', '文件更新', '檔案更新'), detail.refreshedAt ? formatTime(detail.refreshedAt) : l('Not updated yet', '尚未更新', '尚未更新')],
    [l('Next refresh', '下次刷新', '下次重新整理'), detail.nextRefreshAt
      ? nextRefreshMs !== undefined && nextRefreshMs > 0
        ? `${formatTime(detail.nextRefreshAt)} · ${countdownText(nextRefreshMs, l)}`
        : formatTime(detail.nextRefreshAt)
      : l('Not scheduled', '未排期', '未排期')],
  ]
  return <div>
    <div className="fl-detail-title"><StatusDot tone={refreshing ? 'gold' : detail.installed ? 'sage' : 'muted'} /><h3>{detail.name}</h3>{refreshing && <span className="fl-scheme-refreshing"><RefreshCw aria-hidden="true" />{l('Refreshing', '刷新中', '重新整理中')}</span>}</div>
    <div className="fl-detail-badges">
      <Badge>{detail.installed ? l('Installed', '已安装', '已安裝') : l('Not installed', '未安装', '未安裝')}</Badge>
    </div>
    <dl className="fl-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <div className="fl-detail-section"><h4>{l('Rule order', '规则顺序', '規則順序')}</h4><RulesOrder plan={detail.plan} /></div>
    <div className="fl-detail-grid">
      <Button variant="primary" className="fl-span-2" onClick={() => void store.openDraft(detail.id)}><FilePen />{l('Edit plan', '编辑方案', '編輯方案')}</Button>
      {detail.installed
        ? <Button className="fl-span-2" onClick={() => store.setDialog({ kind: 'uninstall', planId: detail.id })}>{l('Uninstall filter', '卸载过滤器', '卸載篩選器')}</Button>
        : <Button className="fl-span-2" onClick={() => void store.installScheme(detail.id)}>{l('Install to game', '安装到游戏', '安裝到遊戲')}</Button>}
      <Button onClick={() => store.setDialog({ kind: 'rename', planId: detail.id })}><Pencil />{l('Rename', '重命名', '重新命名')}</Button>
      <Button onClick={() => void store.copyScheme(detail.id)}><Copy />{l('Duplicate', '复制', '複製')}</Button>
      <Button onClick={() => void store.shareScheme(detail.id)}><Share2 />{l('Share', '分享码', '分享碼')}</Button>
      <Button onClick={() => void store.downloadZip(detail.id)}><Download />{l('ZIP', '下载 ZIP', '下載 ZIP')}</Button>
      {detail.installed && <>
        <Button variant="ghost" onClick={() => void store.regenerateScheme(detail.id)}><RefreshCw />{l('Regenerate', '重新生成', '重新產生')}</Button>
      </>}
      <Button variant="danger" className="fl-span-2" onClick={() => store.setDialog({ kind: 'remove', planId: detail.id })}><Trash2 />{l('Delete plan', '删除方案', '刪除方案')}</Button>
    </div>
  </div>
}

function Overview() {
  const l = useFilterLabel()
  const store = useLiveFilterStore()
  const state = useLiveFilterStore((state) => state.state)
  const plans = state?.library.plans ?? []
  const installed = plans.filter((plan) => plan.installed).length
  return <div>
    <h3>{l('Library overview', '方案库概览', '方案庫概覽')}</h3>
    <p className="fl-muted">{l('Click a plan on the left to see details and more actions.', '点击左侧的方案查看详情和更多操作。', '點擊左側的方案查看詳情和更多操作。')}</p>
    <dl className="fl-overview">
      {([[l('All', '全部', '全部'), plans.length], [l('Installed', '已安装', '已安裝'), installed], [l('Leagues', '赛季', '賽季'), new Set(plans.map((plan) => plan.leagueId)).size]] as Array<[string, number]>).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="fl-overview-actions">
      <Button variant="primary" onClick={() => void store.openDraft(null)}><Plus />{l('New plan', '新建方案', '新建方案')}</Button>
      <Button onClick={() => store.setDialog({ kind: 'import' })}><PackageOpen />{l('Import share code', '导入分享码', '匯入分享碼')}</Button>
    </div>
  </div>
}

function RefreshSettings() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const updateSettings = useLiveFilterStore((state) => state.updateSettings)
  const [interval, setInterval] = useState<string | undefined>()
  const effective = state?.library.intervalMinutes ?? 60
  const paused = state?.library.paused ?? false
  const now = useNow()
  const nextScanAt = state?.library.nextScanAt
  const scanLeft = nextScanAt ? Math.max(0, Math.round((Date.parse(nextScanAt) - now) / 1000)) : undefined
  const activePlans = (state?.library.plans ?? []).filter((plan) => plan.installed).length
  return <Panel title={l('Auto refresh', '自动刷新', '自動重新整理')} bodyClassName="fl-panel-pad">
    <p className="fl-muted">{l('Every installed plan updates the in-game filter automatically. A global scan checks every 60 seconds which plans are due.', '已安装的方案会自动更新游戏里的过滤器。全局扫描每 60 秒检查一次哪些方案已到期。', '已安裝的方案會自動更新遊戲裡的篩選器。全域掃描每 60 秒檢查一次哪些方案已到期。')}</p>
    <div className="fl-settings-status" role="status">
      <StatusDot tone={paused ? 'ember' : 'sage'} />
      <span>{paused ? l('Auto refresh paused for this server', '本区服自动刷新已暂停', '本伺服器自動重新整理已暫停') : l('Scanning every 60s', '每 60 秒扫描一次', '每 60 秒掃描一次')}</span>
      {!paused && <span>· {l(`${activePlans} plans in auto refresh`, `${activePlans} 个方案参与自动刷新`, `${activePlans} 個方案參與自動重新整理`)}</span>}
      {!paused && scanLeft !== undefined && <span>· {l(`Next scan in ${scanLeft}s`, `下次扫描约 ${scanLeft} 秒后`, `下次掃描約 ${scanLeft} 秒後`)}</span>}
    </div>
    <form className="fl-settings-row" onSubmit={(event) => { event.preventDefault(); void updateSettings(Number(interval ?? effective), state?.library.paused ?? false) }}>
      <span className="fl-settings-label">{l('Refresh interval (minutes)', '刷新间隔（分钟）', '刷新間隔（分鐘）')}</span>
      <TextInput className="fl-settings-interval" type="number" min={1} max={1440} required value={interval ?? effective} onChange={(event) => setInterval(event.target.value)} />
      <Button type="submit">{l('Apply', '应用', '套用')}</Button>
    </form>
    <div className="fl-settings-row">
      <Switch label={l('Pause auto refresh on this server', '暂停本区服自动刷新', '暫停本伺服器自動重新整理')} checked={paused} onCheckedChange={(value) => void updateSettings(effective, value)} />
    </div>
  </Panel>
}

function FilterDirectory() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const saveDirectory = useLiveFilterStore((state) => state.saveDirectory)
  const pickDirectory = useLiveFilterStore((state) => state.pickDirectory)
  const detectDirectory = useLiveFilterStore((state) => state.detectDirectory)
  const detection = useLiveFilterStore((state) => state.directoryDetection)
  const detecting = useLiveFilterStore((state) => state.directoryDetecting)
  const detectionError = useLiveFilterStore((state) => state.directoryDetectionError)
  const [value, setValue] = useState<string | undefined>()
  const override = state?.library.filterDirectory ?? ''
  const defaultDirectory = state?.library.defaultFilterDirectory ?? ''
  const effective = override || defaultDirectory
  const shown = value ?? override
  useEffect(() => { void detectDirectory() }, [detectDirectory])
  useEffect(() => {
    if (detection?.defaultExists && !override && value === undefined) setValue(detection.defaultDirectory)
  }, [detection, override, value])
  const hint = detecting
    ? l('Detecting the game filter directory…', '正在检测游戏过滤器目录…', '正在偵測遊戲篩選器目錄…')
    : detection
      ? detection.defaultExists
        ? l(
          `Detected the game filter directory with ${detection.filterFiles.length} filter file(s).`,
          `已检测到游戏过滤器目录，含 ${detection.filterFiles.length} 个过滤器文件。`,
          `已偵測到遊戲篩選器目錄，含 ${detection.filterFiles.length} 個篩選器檔案。`,
        )
        : detection.game?.status === 'found' && detection.game.directory
          ? l(
            `The game filter directory is not created yet. Game directory: ${detection.game.directory}. Run the game once, or choose a directory manually.`,
            `游戏过滤器目录尚未创建。游戏目录：${detection.game.directory}。请先运行一次游戏，或手动选择目录。`,
            `遊戲篩選器目錄尚未建立。遊戲目錄：${detection.game.directory}。請先執行一次遊戲，或手動選擇目錄。`,
          )
          : l(
            'The game filter directory could not be detected. Confirm the game is installed and has been run once, or choose a directory manually.',
            '未检测到游戏过滤器目录，也未找到游戏目录。请确认游戏已安装并运行过一次，或手动选择目录。',
            '未偵測到遊戲篩選器目錄，也未找到遊戲目錄。請確認遊戲已安裝並執行過一次，或手動選擇目錄。',
          )
      : undefined
  return <Panel title={l('Filter directory', '过滤器目录', '篩選器目錄')} bodyClassName="fl-panel-pad">
    <p className="fl-muted">{l('Shared by both servers. Used for new installations.', '两服共用过滤器目录。此设置用于新安装。', '兩服共用篩選器目錄。此設定用於新安裝。')}</p>
    <form className="fl-inline-form" onSubmit={(event) => { event.preventDefault(); void saveDirectory(shown.trim() || null) }}>
      <Field label={l('Filter directory', '过滤器目录', '篩選器目錄')} hint={hint} error={!detecting && detectionError ? detectionError : undefined}>
        <TextInput value={shown} placeholder={defaultDirectory} title={shown.trim() || defaultDirectory} onChange={(event) => setValue(event.target.value)} />
      </Field>
      <Button size="sm" onClick={() => void pickDirectory()}>{l('Browse', '浏览', '瀏覽')}</Button>
      <Button size="sm" disabled={detecting} onClick={() => void detectDirectory()}>
        <RefreshCw />{l('Detect automatically', '自动检测', '自動偵測')}
      </Button>
      <Button size="sm" variant="primary" type="submit" disabled={!shown.trim() || shown === effective}>{l('Save directory', '保存目录', '儲存目錄')}</Button>
      <Button size="sm" variant="ghost" disabled={!override} onClick={() => { setValue(undefined); void saveDirectory(null) }}>{l('Restore default', '恢复默认', '恢復預設')}</Button>
    </form>
    {!override && <p className="fl-muted">{l('No custom directory set yet, the detected game folder is used.', '尚未设置自定义目录，当前使用检测到的游戏目录。', '尚未設定自訂目錄，目前使用偵測到的遊戲目錄。')}</p>}
  </Panel>
}

export function ManagerInspector() {
  const l = useFilterLabel()
  const state = useLiveFilterStore((state) => state.state)
  const selected = useLiveFilterStore((state) => state.selectedSchemeId)
  const detail = useLiveFilterStore((state) => state.schemeDetail)
  if (!state) return <EmptyState compact title={l('Loading library…', '正在读取方案库…', '正在讀取方案庫…')} className="fl-py" />
  return <div className="fl-inspector-content">
    {selected ? <SchemeDetail key={selected} /> : <Overview />}
    {selected && !detail && <p className="fl-muted">{l('Loading plan detail…', '正在读取方案详情…', '正在讀取方案詳情…')}</p>}
  </div>
}

/** 方案库级全局设置：刷新设置与过滤器目录，以对话框形式从标题栏打开。 */
export function ManagerGlobalSettingsDialog() {
  const l = useFilterLabel()
  const [open, setOpen] = useState(false)
  return <>
    <IconButton label={l('Library settings', '全局设置', '全域設定')} title={l('Library settings', '全局设置', '全域設定')} onClick={() => setOpen(true)}><Settings /></IconButton>
    <Modal open={open} onClose={() => setOpen(false)} title={l('Library settings', '全局设置', '全域設定')} description={l('These settings apply to the whole plan library, not the selected plan.', '这些设置作用于整个方案库，与当前选中的方案无关。', '這些設定套用於整個方案庫，與目前選中的方案無關。')} size="lg">
      <div className="fl-global-settings">
        <RefreshSettings />
        <FilterDirectory />
      </div>
    </Modal>
  </>
}
