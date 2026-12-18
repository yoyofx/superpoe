import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { BarChart3, ChevronLeft, ChevronRight, Copy, Edit3, FileArchive, ImagePlus, LocateFixed, Map, PackageOpen, Plus, RefreshCw, Save, Search, Timer, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react'
import { BuildCenterNav } from '@/components/BuildCenter'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import { loadBundledStoryGuide, storyAreas } from '@/data/storyGuide/loadContent'
import { createStoryNode, deleteStoryNode, findStoryArea, setStoryFlow, storyNodeName, validateStoryChapter } from '@/engine/storyGuide'
import { makeStoryGuideLibrary, parseStoryGuideLibrary, serializeStoryGuideLibrary, STORY_GUIDE_IMAGE_MAX_BYTES } from '@/engine/storyGuidePackage'
import { isInlineStoryImage, STORY_IMAGE_ACCEPT } from '@/engine/storyGuideAssets'
import type { StoryAreaEvent, StoryChapter, StoryGuideLibraryPayload, StoryNode, StoryStep } from '@/types/storyGuide'
import { CampaignStatistics } from './CampaignStatistics'
import './storyGuide.css'

interface Props {
  realm: 'international' | 'chinese'
  onBack: () => void
  onSettings: () => void
  onCenter: () => void
  onLibrary: () => void
  onTradeCenter: () => void
  onCurrencyMarket: () => void
  onStoryGuide: () => void
  onGameOverlays: () => void
  onCommunity: () => void
  onReference: () => void
  onAbout: () => void
}

// Drafts survive navigation within this app session while the persistent library loads.
let sessionDrafts: StoryChapter[] | undefined
let sessionContentVersion = ''
const sessionDirty = new Set<string>()
const sessionStructuralChanges = new Set<string>()
let pendingWrite: Promise<unknown> = Promise.resolve()
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const queryFlag = (name: string) => new URLSearchParams(location.search).get(name) === '1' || new URLSearchParams(location.hash.split('?')[1] ?? '').get(name) === '1'
const hasDraftChanges = () => sessionDirty.size > 0 || sessionStructuralChanges.size > 0
const storyAssetUrl = (image: string) => image.startsWith('data:image/') ? image : ''

async function loadResources() {
  await pendingWrite
  const content = await window.pob2StoryGuide?.loadLibrary()
  if (content != null) return { library: parseStoryGuideLibrary(content), local: true }
  return { library: await loadBundledStoryGuide(), local: false }
}

function writeResources(library: StoryGuideLibraryPayload) {
  const bridge = window.pob2StoryGuide
  if (!bridge) throw new Error('剧情资源保存仅在桌面版中可用。')
  const write = pendingWrite.then(() => bridge.saveLibrary(serializeStoryGuideLibrary(library)))
  pendingWrite = write.catch(() => {})
  return write
}

export function StoryGuidePage({ onBack, onSettings, ...props }: Props) {
  const { lang } = useTranslation()
  const [initial, setInitial] = useState(() => sessionDrafts ? { chapters: sessionDrafts, contentVersion: sessionContentVersion } : null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (initial) return
    let active = true
    void loadResources().then(({ library }) => {
      if (active) {
        sessionDrafts = library.chapters
        sessionContentVersion = library.contentVersion
        setInitial(library)
      }
    }).catch(error => { if (active) setLoadError(errorText(error)) })
    return () => { active = false }
  }, [initial, attempt])
  return <>
    <WorkbenchPageHeader title={uiText(lang, 'Campaign racing', '剧情竞速', '劇情競速', '캠페인 레이싱')}
      onBack={onBack} onSettings={onSettings} onCommunity={props.onCommunity} />
    {initial ? <StoryGuideWorkspace {...props} initial={initial} /> : <div className="story-guide">
      <BuildCenterNav active="story" showBrand={false} {...props} />
      <main className="sg-workspace">
        <div className="sg-notice" role="status">
          <span>{loadError ? `读取剧情资源失败：${loadError}` : '正在加载剧情资源…'}</span>
          {loadError && <button aria-label="重新加载数据" title="重新加载数据" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}><RefreshCw size={15} /></button>}
        </div>
      </main>
    </div>}
  </>
}

function StoryGuideWorkspace({ realm: initialRealm, initial, ...navigation }: Omit<Props, 'onBack' | 'onSettings'> & { initial: Pick<StoryGuideLibraryPayload, 'chapters' | 'contentVersion'> }) {
  const [chapters, setChapters] = useState(initial.chapters)
  const [contentVersion, setContentVersion] = useState(initial.contentVersion)
  const [chapterId, setChapterId] = useState(chapters[0].id)
  const [nodeId, setNodeId] = useState(chapters[0].flowOrder[0] ?? chapters[0].nodes[0]?.id ?? '')
  const [mapId, setMapId] = useState(chapters[0].maps[0]?.id ?? '')
  const [realm, setRealm] = useState(initialRealm)
  const [editing, setEditing] = useState(() => queryFlag('edit'))
  const [statsOpen, setStatsOpen] = useState(false)
  const debug = queryFlag('debug')
  const [following, setFollowing] = useState(true)
  const [area, setArea] = useState<StoryAreaEvent | null>(null)
  const lastEventAt = useRef(-1)
  const [query, setQuery] = useState('')
  const [zoom, setZoom] = useState(1)
  const [notice, setNotice] = useState('')
  const [reloading, setReloading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const reloadPending = useRef(false)
  const saveSequence = useRef(0)
  const [timerVisible, setTimerVisible] = useState<boolean | null>(null)
  const [timerPending, setTimerPending] = useState(false)
  const timerChanging = useRef(false)
  const timerRevision = useRef(0)

  useEffect(() => {
    const desktop = window.pob2Desktop
    if (!desktop) return
    let active = true
    const unsubscribe = desktop.onTimerVisibilityChanged(visible => {
      timerRevision.current += 1
      if (active) setTimerVisible(visible)
    })
    const revision = timerRevision.current
    void desktop.getTimerVisibility().then(visible => {
      if (active && timerRevision.current === revision) setTimerVisible(visible)
    }).catch(error => {
      if (active) setNotice(`读取计时器状态失败：${errorText(error)}`)
    })
    return () => { active = false; unsubscribe() }
  }, [])

  const toggleTimer = async () => {
    const desktop = window.pob2Desktop
    if (!desktop || timerVisible === null || timerChanging.current) return
    timerChanging.current = true
    setTimerPending(true)
    const revision = timerRevision.current
    try {
      const visible = await desktop.setTimerVisibility(!timerVisible, 'campaign')
      if (timerRevision.current === revision) setTimerVisible(visible)
    } catch (error) {
      setNotice(`切换计时器显示失败：${errorText(error)}`)
    } finally {
      timerChanging.current = false
      setTimerPending(false)
    }
  }
  const [lightbox, setLightbox] = useState<{ url: string; caption?: string } | null>(null)
  const [editorTarget, setEditorTarget] = useState<'node' | 'chapter'>('node')
  const chaptersRef = useRef(chapters)
  chaptersRef.current = chapters
  const itinerary = useRef<HTMLElement>(null)
  const details = useRef<HTMLElement>(null)
  const chapter = chapters.find(item => item.id === chapterId) ?? chapters[0]
  const node = chapter.nodes.find(item => item.id === nodeId)
  const map = chapter.maps.find(item => item.id === mapId) ?? chapter.maps[0]
  const issues = useMemo(() => validateStoryChapter(chapter), [chapter])
  const currentMatch = useMemo(() => area ? findStoryArea(chapters, area.areaId) : null, [chapters, area])
  const matchedChapterId = currentMatch?.chapter.id
  const matchedNodeId = currentMatch?.node.id
  const matchedMapId = currentMatch?.node.mapId
  const selectNode = (target: StoryNode) => { setNodeId(target.id); setMapId(target.mapId); setEditorTarget('node') }
  const selectChapter = (target: StoryChapter) => {
    setChapterId(target.id)
    const first = target.nodes.find(item => item.id === target.flowOrder[0]) ?? target.nodes[0]
    setNodeId(first?.id ?? '')
    setMapId(first?.mapId ?? target.maps[0]?.id ?? '')
    setZoom(1)
    setQuery('')
    setNotice('')
  }
  const replaceChapter = (next: StoryChapter, previousId = chapter.id) => {
    setChapters(previous => {
      const updated = previous.map(item => item.id === previousId ? next : item)
      sessionDrafts = updated
      return updated
    })
    if (previousId !== next.id) setChapterId(next.id)
    sessionDirty.delete(previousId)
    sessionDirty.add(next.id)
  }
  const deleteChapter = () => {
    if (chapters.length <= 1) {
      setNotice('至少需要保留一个章节，当前章节不能删除。')
      return
    }
    if (!window.confirm(`确定删除章节“${chapter.title}”吗？当前章节中的地图、节点和攻略内容都会从草稿中移除。`)) return
    const remaining = chapters.filter(item => item.id !== chapter.id)
    const nextChapter = remaining[Math.max(0, chapters.findIndex(item => item.id === chapter.id) - 1)] ?? remaining[0]
    const nextNode = nextChapter.nodes.find(item => item.id === nextChapter.flowOrder[0]) ?? nextChapter.nodes[0]
    sessionDrafts = remaining
    sessionDirty.delete(chapter.id)
    if (sessionStructuralChanges.has(`added:${chapter.id}`)) sessionStructuralChanges.delete(`added:${chapter.id}`)
    else sessionStructuralChanges.add(`deleted:${chapter.id}`)
    setChapters(remaining)
    setChapterId(nextChapter.id)
    setNodeId(nextNode?.id ?? '')
    setMapId(nextNode?.mapId ?? nextChapter.maps[0]?.id ?? '')
    setEditorTarget('chapter')
    setNotice(`已删除章节“${chapter.title}”。`)
  }
  const addChapter = () => {
    let suffix = 1
    while (chapters.some(item => item.id === `chapter_${suffix}`)) suffix += 1
    const id = `chapter_${suffix}`
    const sourceMap = chapter.maps[0]
    const mapId = 'map_1'
    const newChapter: StoryChapter = {
      id,
      title: `新章节 ${suffix}`,
      flowOrder: ['node_1'],
      maps: [{ id: mapId, title: `新章节 ${suffix}地图`, image: sourceMap?.image ?? '' }],
      nodes: [{ id: 'node_1', mapId, title: '新区域', description: '', x: 50, y: 50, next: null }],
    }
    const updated = [...chapters, newChapter]
    sessionDrafts = updated
    sessionStructuralChanges.add(`added:${id}`)
    sessionDirty.add(id)
    setChapters(updated)
    setChapterId(id)
    setNodeId('node_1')
    setMapId(mapId)
    setEditorTarget('chapter')
    setNotice(`已添加“${newChapter.title}”，请在章节设置中修改标题、地图和节点内容。`)
  }
  const updateNode = (patch: Partial<StoryNode>) => {
    if (node) replaceChapter({ ...chapter, nodes: chapter.nodes.map(item => item.id === node.id ? { ...item, ...patch } : item) })
  }
  const reloadData = async () => {
    if (reloadPending.current) return
    if ((sessionDirty.size || sessionStructuralChanges.size) && !window.confirm('重新加载将放弃当前草稿中的修改、新增或删除的章节，并重新读取数据目录中的剧情资源。继续吗？')) return
    reloadPending.current = true
    setReloading(true)
    try {
      const { library, local } = await loadResources()
      const loaded = library.chapters
      const nextChapter = loaded.find(item => item.id === chapter.id) ?? loaded[0]
      const nextNode = nextChapter.nodes.find(item => item.id === nodeId)
        ?? nextChapter.nodes.find(item => item.id === nextChapter.flowOrder[0]) ?? nextChapter.nodes[0]
      sessionDrafts = loaded
      sessionContentVersion = library.contentVersion
      sessionDirty.clear()
      sessionStructuralChanges.clear()
      setChapters(loaded)
      setContentVersion(library.contentVersion)
      setChapterId(nextChapter.id)
      setNodeId(nextNode?.id ?? '')
      setMapId(nextChapter.maps.some(item => item.id === mapId) ? mapId : nextNode?.mapId ?? nextChapter.maps[0]?.id ?? '')
      setLightbox(null)
      setNotice(`${local ? '已重新读取数据目录中的' : '已重新加载内置'} ${loaded.length} 个章节，${loaded.reduce((total, item) => total + item.nodes.length, 0)} 个区域。`)
    } catch (error) {
      setNotice(`重新加载失败：${errorText(error)}。现有内容和草稿已保留。`)
    } finally {
      reloadPending.current = false
      setReloading(false)
    }
  }
  useEffect(() => setRealm(initialRealm), [initialRealm])
  useEffect(() => {
    const bridge = window.pob2StoryGuide
    if (!bridge) return
    let disposed = false
    const receive = (event: StoryAreaEvent | null) => {
      if (!disposed && event && event.enteredAt >= lastEventAt.current) {
        lastEventAt.current = event.enteredAt
        if (findStoryArea(chaptersRef.current, event.areaId)) setArea(event)
      }
    }
    const unsubscribe = bridge.onAreaChanged(receive)
    void bridge.getCurrentArea().then(receive).catch(() => {})
    return () => { disposed = true; unsubscribe() }
  }, [])
  useEffect(() => {
    if (!matchedChapterId || !matchedNodeId || !matchedMapId || !following || editing) return
    setChapterId(matchedChapterId)
    setNodeId(matchedNodeId)
    setMapId(matchedMapId)
  }, [matchedChapterId, matchedNodeId, matchedMapId, area?.enteredAt, following, editing])
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (sessionDirty.size || sessionStructuralChanges.size) { event.preventDefault(); event.returnValue = '' }
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [])
  useEffect(() => {
    if (details.current) details.current.scrollTop = 0
    const container = itinerary.current
    const selected = container?.querySelector<HTMLElement>('[aria-current="step"]')
    if (!container || !selected) return
    const bounds = container.getBoundingClientRect()
    const target = selected.getBoundingClientRect()
    if (target.top < bounds.top) container.scrollTop += target.top - bounds.top - 12
    else if (target.bottom > bounds.bottom) container.scrollTop += target.bottom - bounds.bottom + 12
  }, [chapterId, nodeId, editing, query])

  const addNode = (duplicate = false) => {
    if (!map) return
    const added = createStoryNode(chapter, map.id, duplicate ? node : undefined)
    replaceChapter({ ...chapter, nodes: [...chapter.nodes, added] })
    selectNode(added)
  }
  const saveResources = () => { void persistChapters(chapters, contentVersion, true) }
  const importResources = async () => {
    const bridge = window.pob2StoryGuide
    if (!bridge) { setNotice('剧情资源包导入仅在桌面版中可用。'); return }
    if (!window.confirm('导入资源包将替换当前剧情资源库，继续吗？')) return
    setImporting(true)
    try {
      const result = await bridge.openPackage()
      if (result.canceled || !result.content) return
      const library = parseStoryGuideLibrary(result.content)
      await writeResources(library)
      const loaded = library.chapters
      const first = loaded[0]
      const firstNode = first.nodes.find(item => item.id === first.flowOrder[0]) ?? first.nodes[0]
      sessionDrafts = loaded
      sessionContentVersion = library.contentVersion
      sessionDirty.clear()
      sessionStructuralChanges.clear()
      setChapters(loaded)
      setContentVersion(library.contentVersion)
      setChapterId(first.id)
      setNodeId(firstNode?.id ?? '')
      setMapId(firstNode?.mapId ?? first.maps[0]?.id ?? '')
      setEditing(true)
      setEditorTarget('chapter')
      setLightbox(null)
      setNotice(`已导入 ${loaded.length} 个章节并保存到本机数据目录。`)
    } catch (error) { setNotice(`导入剧情资源包失败：${errorText(error)}`) }
    finally { setImporting(false) }
  }
  const exportResources = async () => {
    const bridge = window.pob2StoryGuide
    if (!bridge) { setNotice('剧情资源包导出仅在桌面版中可用。'); return }
    setExporting(true)
    try {
      const result = await bridge.savePackage({ content: serializeStoryGuideLibrary(makeStoryGuideLibrary(chapters, contentVersion)), fileName: 'library.json' })
      if (!result.canceled) setNotice(`剧情资源包已导出：${result.filePath ?? '已保存'}`)
    } catch (error) { setNotice(`导出剧情资源包失败：${errorText(error)}`) }
    finally { setExporting(false) }
  }
  const orderedNodes = [...chapter.flowOrder.map(id => chapter.nodes.find(item => item.id === id)).filter((item): item is StoryNode => Boolean(item)), ...chapter.nodes.filter(item => !chapter.flowOrder.includes(item.id))]
  const visibleNodes = orderedNodes.filter(item => `${storyNodeName(item, realm)} ${item.title} ${item.id} ${item.areaId ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const flowIndex = node ? chapter.flowOrder.indexOf(node.id) : -1
  const liveNodeId = currentMatch?.chapter.id === chapter.id ? currentMatch.node.id : undefined

  const persistChapters = useCallback(async (snapshot: StoryChapter[], version: string, showNotice = false) => {
    const bridge = window.pob2StoryGuide
    if (!bridge) return false
    const sequence = ++saveSequence.current
    setSaving(true)
    try {
      await writeResources(makeStoryGuideLibrary(snapshot, version))
      if (sequence === saveSequence.current) {
        if (sessionDrafts === snapshot) {
          sessionDirty.clear()
          sessionStructuralChanges.clear()
        }
        if (showNotice) setNotice('剧情资源库已保存到 Electron 数据目录。')
      }
      return true
    } catch (error) {
      if (sequence === saveSequence.current) setNotice(`保存剧情资源失败：${errorText(error)}`)
      return false
    } finally {
      if (sequence === saveSequence.current) setSaving(false)
    }
  }, [])

  useEffect(() => {
    if (!hasDraftChanges() || importing || reloading) return
    const timer = window.setTimeout(() => { if (hasDraftChanges()) void persistChapters(chapters, contentVersion) }, 700)
    return () => window.clearTimeout(timer)
  }, [chapters, contentVersion, importing, reloading, persistChapters])

  const resourcesBusy = importing || reloading
  const activelyFollowing = following && !editing && currentMatch !== null
  let followStatus = '手动浏览'
  if (following) {
    if (editing) followStatus = '编辑时暂停跟随'
    else followStatus = currentMatch ? '正在跟随' : '等待游戏区域日志'
  }

  return <div className={`story-guide${editing ? ' is-editing' : ''}`}>
    <BuildCenterNav active="story" showBrand={false} {...navigation} />
    <main className="sg-workspace">
      <header className="sg-header">
        <div className="sg-header-actions">
          <button className={statsOpen ? 'active' : ''} aria-pressed={statsOpen} onClick={() => setStatsOpen(value => !value)}><BarChart3 size={15} />{statsOpen ? '返回路线' : '竞速统计'}</button>
          <button type="button" role="switch" aria-label="计时竞速" aria-checked={timerVisible === true} className={timerVisible ? 'active' : ''} disabled={!window.pob2Desktop || timerVisible === null || timerPending} title={window.pob2Desktop ? '显示或隐藏计时竞速窗口，计时会继续运行' : '计时竞速仅在桌面版中可用'} onClick={() => void toggleTimer()}><Timer size={15} />{timerPending ? '正在切换…' : timerVisible === null ? '计时竞速' : timerVisible ? '计时竞速：显示' : '计时竞速：隐藏'}</button>
          <select aria-label="区域名称版本" value={realm} onChange={event => setRealm(event.target.value as typeof realm)}><option value="chinese">国服名称</option><option value="international">国际服名称</option></select>
          <button disabled={resourcesBusy || saving || exporting} onClick={() => void reloadData()}><RefreshCw size={15} className={reloading ? 'sg-reloading' : undefined} />{reloading ? '正在加载…' : '重新加载数据'}</button>
          <button disabled={resourcesBusy} className={editing ? 'active' : ''} onClick={() => { setStatsOpen(false); setEditing(!editing); setEditorTarget('node'); setNotice('') }}><Edit3 size={15} />{editing ? '返回路线' : '编辑内容'}</button>
        </div>
        <div className="sg-controls">
          <section className="sg-control" aria-labelledby="sg-follow-title">
            <div className="sg-control-heading">
              <h2 id="sg-follow-title"><LocateFixed size={19} aria-hidden="true" />自动跟随</h2>
              <button type="button" role="switch" aria-labelledby="sg-follow-title" aria-checked={following}
                aria-describedby="sg-follow-description sg-follow-status" className="sg-control-switch"
                disabled={editing} onClick={() => setFollowing(value => !value)}>
                <span className="sg-control-track" aria-hidden="true" />{following ? '已开启' : '已关闭'}
              </button>
            </div>
            <p id="sg-follow-description" className="sg-control-description" title="切换游戏区域时，攻略自动跳到对应路线节点。">切换游戏区域时，攻略自动跳到对应路线节点。</p>
            <div id="sg-follow-status" className="sg-control-status" data-phase={activelyFollowing ? 'following' : undefined} role="status"
              title={currentMatch ? `${followStatus} · 最近识别区域 · ${storyNodeName(currentMatch.node, realm)}` : followStatus}>
              <strong>{followStatus}</strong>
              {currentMatch && <span>最近识别区域 · {storyNodeName(currentMatch.node, realm)}</span>}
            </div>
          </section>
        </div>
      </header>
      {editing && !statsOpen && <div className="sg-editor-toolbar" ref={element => element?.toggleAttribute('inert', resourcesBusy)}>
        <button onClick={addChapter}><Plus size={14} />添加章节</button>
        <button className="sg-danger-button" disabled={chapters.length <= 1} onClick={deleteChapter} title={chapters.length <= 1 ? '至少保留一个章节' : '删除当前章节'}><Trash2 size={14} />删除章节</button>
        <button onClick={() => addNode()}><Plus size={14} />添加支线节点</button>
        <button disabled={!node} onClick={() => addNode(true)}><Copy size={14} />复制节点</button>
        <button onClick={saveResources} disabled={saving || resourcesBusy || exporting}><Save size={14} />{saving ? '正在保存…' : '保存资源'}</button>
        <button onClick={() => void importResources()} disabled={saving || resourcesBusy || exporting}><PackageOpen size={14} />{importing ? '正在导入…' : '导入资源包'}</button>
        <button onClick={() => void exportResources()} disabled={saving || resourcesBusy || exporting}><FileArchive size={14} />{exporting ? '正在导出…' : '导出资源包'}</button>
        <small>{saving ? '资源正在写入数据目录' : sessionDirty.has(chapter.id) || sessionStructuralChanges.size ? '有未保存的修改' : '修改会自动保存 · 拖动地图节点维护坐标'}</small>
      </div>}
      {notice && <div className="sg-notice" role="status"><span>{notice}</span><button aria-label="关闭提示" onClick={() => setNotice('')}><X size={14} /></button></div>}
      {statsOpen ? <CampaignStatistics /> : <div className="sg-columns" ref={element => element?.toggleAttribute('inert', resourcesBusy)} aria-busy={resourcesBusy}>
        <aside ref={itinerary} className="sg-itinerary" aria-label="章节和路线">
          <nav className="sg-chapters" aria-label="章节">{chapters.map(item => <button key={item.id} className={chapter.id === item.id ? 'active' : ''} onClick={() => { selectChapter(item); if (editing) setEditorTarget('chapter') }} title={editing ? '编辑章节设置' : undefined}>{item.title}</button>)}</nav>
          <label className="sg-search"><Search size={14} /><input aria-label="查找区域" placeholder="查找区域 / ID" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <div className="sg-route-label"><span>{chapter.title} · 路线</span><small>{chapter.nodes.length} 个区域</small></div>
          <ol className="sg-node-list">{visibleNodes.map((item, row) => {
            const index = chapter.flowOrder.indexOf(item.id)
            return <li key={`${item.id}-${row}`}><button className={`${node?.id === item.id ? 'selected' : ''} ${liveNodeId === item.id ? 'live' : ''}`} onClick={() => selectNode(item)} aria-current={node?.id === item.id ? 'step' : undefined}>
              <span className="sg-route-number">{index < 0 ? '支' : String(index + 1).padStart(2, '0')}</span><span><strong>{storyNodeName(item, realm)}</strong><small>{editing ? item.areaId || '待关联区域 ID' : item.badge?.text || (index < 0 ? '可选支线' : item.hint?.trim().split('\n')[0] || '主线路')}</small></span>{liveNodeId === item.id && <i title="游戏当前区域" />}
            </button></li>
          })}</ol>
          {!visibleNodes.length && <p className="sg-empty">没有匹配区域，试试区域名称或日志 ID。</p>}
          {editing && <details className="sg-validation"><summary>校验 · {issues.filter(issue => issue.level === 'error').length} 个错误 / {issues.filter(issue => issue.level === 'warning').length} 个提醒</summary>{issues.length ? issues.map((issue, index) => <button key={index} className={issue.level} onClick={() => { const target = chapter.nodes.find(item => item.id === issue.nodeId); if (target) selectNode(target) }}>{issue.nodeId && `${issue.nodeId}：`}{issue.message}</button>) : <p>章节结构校验通过。</p>}</details>}
        </aside>
        <section className="sg-map-panel" aria-label="章节地图">
          <div className="sg-map-toolbar"><select aria-label="章节地图" value={map?.id ?? ''} onChange={event => { setMapId(event.target.value); if (editing) setEditorTarget('chapter') }}>{chapter.maps.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select><span /><button aria-label="缩小地图" disabled={zoom <= 1} onClick={() => setZoom(value => Math.max(1, value - .25))}><ZoomOut size={15} /></button><button onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button><button aria-label="放大地图" disabled={zoom >= 2.5} onClick={() => setZoom(value => Math.min(2.5, value + .25))}><ZoomIn size={15} /></button></div>
          {map && <StoryMapStage key={`${chapter.id}:${map.id}`} chapter={chapter} mapId={map.id} selectedId={node?.id} liveId={liveNodeId} realm={realm} editing={editing} debug={debug} zoom={zoom} onZoom={setZoom} onSelect={selectNode} onMove={(id, point) => replaceChapter({ ...chapter, nodes: chapter.nodes.map(item => item.id === id ? { ...item, ...point } : item) })} />}
          <footer className="sg-map-caption"><span>{debug ? '测量模式 · 单击取坐标 · 拖动平移 · 滚轮缩放' : editing ? '拖动节点编辑 · 拖动空白平移 · 滚轮缩放' : '拖动地图 · 滚轮缩放 · 点击区域查看攻略'}</span><small>地图来自游戏截图</small></footer>
        </section>
        <aside ref={details} className="sg-details" aria-label={editing ? editorTarget === 'chapter' ? '章节与地图编辑器' : '节点编辑器' : '区域攻略'}>
          {editing ? editorTarget === 'chapter' ? <ChapterEditor chapter={chapter} chapterIds={chapters.map(item => item.id)} selectedMapId={map?.id} onSelectMap={setMapId} onChange={next => replaceChapter(next)} /> : node ? <NodeEditor key={`${chapter.id}:${node.id}`} chapter={chapter} node={node} onChange={updateNode} onChapter={replaceChapter} onDelete={() => {
            const next = deleteStoryNode(chapter, node.id)
            replaceChapter(next)
            const first = next.nodes.find(item => item.id === next.flowOrder[0]) ?? next.nodes[0]
            if (first) selectNode(first); else setNodeId('')
          }} /> : <p className="sg-empty">添加一个节点，开始维护当前章节。</p> : node ? <>
            <div className="sg-detail-heading"><small>{chapter.title} / {flowIndex >= 0 ? `主线 ${flowIndex + 1}` : '可选支线'}</small><h2>{storyNodeName(node, realm)}</h2>{node.names && <p>{storyNodeName(node, realm === 'chinese' ? 'international' : 'chinese')}</p>}{node.badge && <span className="sg-reward">{node.badge.text}</span>}</div>
            <div className="sg-detail-body"><p className="sg-description">{node.description}</p>{node.hint && <blockquote>{node.hint}</blockquote>}{node.rewards && <div className="sg-reward">奖励 · {node.rewards}</div>}{node.seasonReward && <div className="sg-season-reward">赛季奖励 · {node.seasonReward}</div>}
              {node.coverImage && <GuideImage url={node.coverImage} onOpen={setLightbox} />}
              {node.steps?.map((step, index) => <section className="sg-step" key={index}><h3><span>{index + 1}</span>{step.title}</h3>{step.body && <p>{step.body}</p>}{step.image && <GuideImage url={step.image} caption={step.title} onOpen={setLightbox} />}</section>)}
              {node.images?.map((img, index) => <GuideImage key={index} {...img} onOpen={setLightbox} />)}
              {chapter.seasonQuests?.length ? <section className="sg-season"><h2 className="sg-season-title">赛季任务 · {chapter.seasonQuests.length}</h2>{chapter.seasonQuests.map(quest => <section key={quest.id}><h3>{quest.title}</h3><p>{quest.overview}</p>{quest.steps.map((step, index) => <div key={index}><h4>{index + 1}. {step.title}</h4><p>{step.body}</p>{step.image && <GuideImage url={step.image} caption={step.title} onOpen={setLightbox} />}</div>)}{quest.reward && <p className="sg-reward">奖励 · {quest.reward}</p>}{quest.note && <p>{quest.note}</p>}</section>)}</section> : null}
            </div>
            <nav className="sg-next"><button disabled={flowIndex <= 0} onClick={() => { const previous = chapter.nodes.find(item => item.id === chapter.flowOrder[flowIndex - 1]); if (previous) selectNode(previous) }}><ChevronLeft size={15} />上一区域</button><button disabled={!node.next || !chapter.nodes.some(item => item.id === node.next)} onClick={() => { const next = chapter.nodes.find(item => item.id === node.next); if (next) selectNode(next) }}>下一区域<ChevronRight size={15} /></button></nav>
          </> : <p className="sg-empty">选择一个地图节点查看攻略。</p>}
        </aside>
      </div>}
    </main>
    {lightbox && <StoryDialog label="攻略图片" className="sg-lightbox" onClose={() => setLightbox(null)}><button aria-label="关闭图片" onClick={() => setLightbox(null)}><X /></button><figure onClick={event => event.stopPropagation()}><img src={storyAssetUrl(lightbox.url)} alt={lightbox.caption || '攻略地图'} />{lightbox.caption && <figcaption>{lightbox.caption}</figcaption>}</figure></StoryDialog>}
  </div>
}

function StoryDialog({ label, className = '', onClose, children }: { label: string; className?: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = root.current!
    const focusable = () => [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, input, select, a[href], [tabindex="0"]')]
    ;(focusable()[0] ?? dialog).focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); return }
      if (event.key !== 'Tab') return
      const targets = focusable()
      const first = targets[0] ?? dialog
      const last = targets[targets.length - 1] ?? dialog
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); if (previous?.isConnected) previous.focus() }
  }, [])
  return <div ref={root} tabIndex={-1} className={`sg-modal ${className}`} role="dialog" aria-modal="true" aria-label={label} onClick={event => { if (event.target === event.currentTarget) close.current() }}>{children}</div>
}

function GuideImage({ url, caption, onOpen }: { url: string; caption?: string; onOpen: (image: { url: string; caption?: string }) => void }) {
  if (!storyAssetUrl(url)) return null
  return <figure className="sg-guide-image"><button onClick={() => onOpen({ url, caption })} aria-label={`放大图片${caption ? `：${caption}` : ''}`}><img loading="lazy" src={storyAssetUrl(url)} alt={caption || '区域攻略截图'} /></button>{caption && <figcaption>{caption}</figcaption>}</figure>
}

function readLocalImage(event: ChangeEvent<HTMLInputElement>, onRead: (dataUrl: string) => void, onError: (message: string) => void) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  if (!STORY_IMAGE_ACCEPT.split(',').includes(file.type)) { onError('请选择 PNG、JPG、WebP、GIF 或 AVIF 图片。'); return }
  if (file.size > STORY_GUIDE_IMAGE_MAX_BYTES) { onError('图片请控制在 16 MB 以内。'); return }
  const reader = new FileReader()
  reader.onload = () => {
    if (typeof reader.result !== 'string' || !isInlineStoryImage(reader.result)) { onError('读取图片失败。'); return }
    onRead(reader.result)
  }
  reader.onerror = () => onError('读取图片失败，请重试。')
  reader.readAsDataURL(file)
}

function StoryImageField({ label, image, onChange, onError }: { label: string; image?: string | null; onChange: (image: string) => void; onError: (message: string) => void }) {
  return <div className="sg-inline-image-actions">
    <label className="sg-file-button"><ImagePlus size={14} />{label}<input type="file" accept={STORY_IMAGE_ACCEPT} onChange={event => readLocalImage(event, value => { onError(''); onChange(value) }, onError)} /></label>
    {image && <><small>已嵌入图片</small><button type="button" onClick={() => onChange('')}>清除图片</button></>}
  </div>
}

function ChapterEditor({ chapter, chapterIds, selectedMapId, onSelectMap, onChange }: {
  chapter: StoryChapter
  chapterIds: string[]
  selectedMapId?: string
  onSelectMap: (mapId: string) => void
  onChange: (chapter: StoryChapter) => void
}) {
  const [message, setMessage] = useState('')
  const selectedMap = chapter.maps.find(map => map.id === selectedMapId) ?? chapter.maps[0]
  const updateMap = (mapId: string, patch: Partial<StoryChapter['maps'][number]>) => {
    onChange({ ...chapter, maps: chapter.maps.map(map => map.id === mapId ? { ...map, ...patch } : map) })
  }
  const updateChapterId = (value: string) => {
    const id = value.trim()
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) { setMessage('章节 ID 只能包含字母、数字、下划线和短横线。'); return }
    if (chapterIds.some(item => item !== chapter.id && item === id)) { setMessage('这个章节 ID 已经被其他章节使用。'); return }
    setMessage('')
    onChange({ ...chapter, id })
  }
  const addMap = () => {
    let suffix = 1
    while (chapter.maps.some(map => map.id === `map_${suffix}`)) suffix += 1
    const next = { id: `map_${suffix}`, title: `新地图 ${suffix}`, image: '' }
    onChange({ ...chapter, maps: [...chapter.maps, next] })
    onSelectMap(next.id)
    setMessage('已添加地图，请选择本地图片。')
  }
  const removeMap = (mapId: string) => {
    if (chapter.maps.length <= 1) { setMessage('章节至少需要保留一张地图。'); return }
    if (chapter.nodes.some(node => node.mapId === mapId)) { setMessage('这张地图仍被节点使用，请先把节点移动到其他地图。'); return }
    const maps = chapter.maps.filter(map => map.id !== mapId)
    onChange({ ...chapter, maps })
    onSelectMap(maps[0].id)
    setMessage('已移除未被节点使用的地图。')
  }
  return <div className="sg-node-editor sg-chapter-editor">
    <header><div className="sg-chapter-editor-title"><div><small>章节设置 / {chapter.id}</small><h2>章节与地图</h2></div></div><p>修改章节信息和地图资源，改动会留在当前草稿。</p></header>
    <label>章节标题<input value={chapter.title} onChange={event => onChange({ ...chapter, title: event.target.value })} /></label>
    <label>章节 ID<input value={chapter.id} onChange={event => updateChapterId(event.target.value)} /><small className="sg-field-help">用于章节数据和计时分段关联，建议保持稳定。</small></label>
    <div className="sg-chapter-editor-heading"><span><Map size={15} />地图清单</span><button onClick={addMap}><Plus size={13} />添加地图</button></div>
    <div className="sg-map-edit-list">{chapter.maps.map(map => <article className={`sg-map-edit-card${selectedMap?.id === map.id ? ' selected' : ''}`} key={map.id}>
      <button className="sg-map-edit-select" onClick={() => onSelectMap(map.id)}><span>{map.title || '未命名地图'}</span><small>{map.id}</small></button>
      <label>地图标题<input value={map.title} onChange={event => updateMap(map.id, { title: event.target.value })} /></label>
      <div className="sg-map-image-actions"><StoryImageField label="选择地图图片" image={map.image} onError={setMessage} onChange={image => { updateMap(map.id, { image }); onSelectMap(map.id) }} />{chapter.maps.length > 1 && <button className="sg-danger-button" onClick={() => removeMap(map.id)}><Trash2 size={13} />移除地图</button>}</div>
      {map.image && storyAssetUrl(map.image) ? <img className="sg-map-edit-preview" src={storyAssetUrl(map.image)} alt={`${map.title}预览`} /> : <div className="sg-map-edit-empty">尚未设置可预览的地图图片</div>}
    </article>)}</div>
    {message && <p className="sg-editor-message" role="status">{message}</p>}
    {selectedMap && <p className="sg-field-help">当前地图：{selectedMap.title}。地图上的节点坐标、路线和节点内容仍在节点编辑器中维护。</p>}
  </div>
}

function StoryMapStage({ chapter, mapId, selectedId, liveId, realm, editing, debug, zoom, onZoom, onSelect, onMove }: {
  chapter: StoryChapter; mapId: string; selectedId?: string; liveId?: string; realm: 'international' | 'chinese'; editing: boolean; debug: boolean; zoom: number
  onZoom: (zoom: number) => void; onSelect: (node: StoryNode) => void; onMove: (id: string, point: { x: number; y: number }) => void
}) {
  const frame = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id?: string; pointerId: number; x: number; y: number; left: number; top: number; moved: boolean; capture: HTMLElement } | null>(null)
  const suppressClick = useRef(false)
  const zoomRef = useRef(zoom)
  const zoomAnchor = useRef<{ x: number; y: number; u: number; v: number } | null>(null)
  const [panning, setPanning] = useState(false)
  const [position, setPosition] = useState<{ id: string; x: number; y: number } | null>(null)
  const [marker, setMarker] = useState<{ x: number; y: number } | null>(null)
  const map = chapter.maps.find(item => item.id === mapId)!
  const nodes = chapter.nodes.filter(node => node.mapId === mapId && Number.isFinite(node.x) && Number.isFinite(node.y))
  const selected = nodes.find(node => node.id === selectedId)
  const selectedX = selected?.x
  const selectedY = selected?.y
  const locateSelected = useCallback(() => {
    if (editing || selectedX === undefined || selectedY === undefined || !frame.current || !viewport.current) return
    const container = viewport.current
    const bounds = container.getBoundingClientRect()
    const mapBounds = frame.current.getBoundingClientRect()
    const x = mapBounds.left - bounds.left + mapBounds.width * selectedX / 100
    const y = mapBounds.top - bounds.top + mapBounds.height * selectedY / 100
    container.scrollBy({
      left: x < 28 || x > container.clientWidth - 28 ? x - container.clientWidth / 2 : 0,
      top: y < 28 || y > container.clientHeight - 28 ? y - container.clientHeight / 2 : 0,
    })
  }, [editing, selectedX, selectedY])
  useEffect(() => {
    const request = requestAnimationFrame(locateSelected)
    return () => cancelAnimationFrame(request)
  }, [chapter.id, mapId, selectedId, locateSelected])
  // Keep the same map point under the pointer (or viewport centre for toolbar zoom).
  useLayoutEffect(() => {
    const container = viewport.current
    const image = frame.current
    const previousZoom = zoomRef.current
    zoomRef.current = zoom
    if (!container || !image || previousZoom === zoom) return
    const width = image.offsetWidth
    const height = image.offsetHeight
    const oldWidth = width * previousZoom / zoom
    const oldHeight = height * previousZoom / zoom
    const x = container.clientWidth / 2
    const y = container.clientHeight / 2
    const anchor = zoomAnchor.current ?? {
      x, y,
      u: (container.scrollLeft + x) / oldWidth,
      v: (container.scrollTop + y - Math.max(0, (container.clientHeight - oldHeight) / 2)) / oldHeight,
    }
    zoomAnchor.current = null
    container.scrollLeft = anchor.u * width - anchor.x
    container.scrollTop = Math.max(0, (container.clientHeight - height) / 2) + anchor.v * height - anchor.y
  }, [zoom])
  useEffect(() => {
    const container = viewport.current!
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      if (drag.current || !event.deltaY || !frame.current) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1)
      const next = Math.max(1, Math.min(2.5, zoomRef.current * Math.exp(-delta * .0015)))
      if (next === zoomRef.current) return
      const bounds = container.getBoundingClientRect()
      const image = frame.current.getBoundingClientRect()
      zoomAnchor.current = {
        x: event.clientX - bounds.left - container.clientLeft,
        y: event.clientY - bounds.top - container.clientTop,
        u: (event.clientX - image.left) / image.width,
        v: (event.clientY - image.top) / image.height,
      }
      onZoom(next)
    }
    container.addEventListener('wheel', wheel, { passive: false })
    return () => container.removeEventListener('wheel', wheel)
  }, [onZoom])
  useEffect(() => {
    const cancel = () => {
      const active = drag.current
      drag.current = null
      if (active?.capture.hasPointerCapture(active.pointerId)) active.capture.releasePointerCapture(active.pointerId)
      setPosition(null)
      setPanning(false)
    }
    cancel()
    setMarker(null)
    window.addEventListener('blur', cancel)
    return () => { window.removeEventListener('blur', cancel); cancel() }
  }, [editing, debug])
  const coordinates = (event: ReactPointerEvent) => {
    const rect = frame.current!.getBoundingClientRect()
    return { x: Math.round(Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100)) * 10) / 10, y: Math.round(Math.max(0, Math.min(100, (event.clientY - rect.top) / rect.height * 100)) * 10) / 10 }
  }
  const finishDrag = (event: ReactPointerEvent, cancelled = false) => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    suppressClick.current = active.moved || cancelled
    if (!cancelled && active.moved && active.id) onMove(active.id, coordinates(event))
    if (!cancelled && !active.moved && !active.id && debug && event.target === frame.current?.querySelector('img')) {
      const point = coordinates(event)
      setMarker(point)
      console.info(`[StoryGuide] ${chapter.id}/${mapId} x: ${point.x.toFixed(1)}, y: ${point.y.toFixed(1)}`)
    }
    drag.current = null
    if (active.capture.hasPointerCapture(event.pointerId)) active.capture.releasePointerCapture(event.pointerId)
    setPosition(null)
    setPanning(false)
  }
  return <div ref={viewport} className={`sg-map-scroll${panning ? ' is-panning' : ''}`} onClickCapture={event => {
    if (suppressClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false }
  }} onPointerDown={event => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return
    suppressClick.current = false
    const container = event.currentTarget
    const bounds = container.getBoundingClientRect()
    if (event.clientX - bounds.left >= container.clientWidth || event.clientY - bounds.top >= container.clientHeight) return
    // Nodes retain their native click/focus; capture starts only after a pan threshold.
    if (!(event.target instanceof Element && event.target.closest('.sg-map-node'))) event.preventDefault()
    drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: container.scrollLeft, top: container.scrollTop, moved: false, capture: container }
  }} onPointerMove={event => {
    const active = drag.current
    if (!active || active.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - active.x, event.clientY - active.y) > 3) active.moved = true
    if (!active.moved) return
    if (active.id) setPosition({ id: active.id, ...coordinates(event) })
    else {
      if (!active.capture.hasPointerCapture(event.pointerId)) active.capture.setPointerCapture(event.pointerId)
      setPanning(true)
      event.currentTarget.scrollLeft = active.left - (event.clientX - active.x)
      event.currentTarget.scrollTop = active.top - (event.clientY - active.y)
    }
  }} onPointerUp={event => finishDrag(event)} onPointerCancel={event => finishDrag(event, true)} onLostPointerCapture={event => finishDrag(event, true)}><div className={`sg-map-frame${editing ? ' sg-coordinate-grid' : ''}`} ref={frame} style={{ width: `${zoom * 100}%` }}>
    <img className="sg-map-image" src={storyAssetUrl(map.image)} alt={map.title} draggable={false} onLoad={locateSelected} />
    <svg className="sg-route-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><marker id="sg-route-arrow" viewBox="0 0 10 10" refX="17" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#c8c8c8" /></marker></defs>{chapter.flowOrder.slice(0, -1).map((id, index) => {
      const a = nodes.find(node => node.id === id)
      const b = nodes.find(node => node.id === chapter.flowOrder[index + 1])
      if (!a || !b) return null
      const from = position?.id === a.id ? position : a
      const to = position?.id === b.id ? position : b
      return <line key={`${id}-${index}`} x1={from.x} y1={from.y} x2={to.x} y2={to.y} markerEnd="url(#sg-route-arrow)" />
    })}</svg>
    {nodes.map((node, row) => {
      const point = position?.id === node.id ? position : node
      const index = chapter.flowOrder.indexOf(node.id)
      return <button key={`${node.id}-${row}`} className={`sg-map-node ${node.id === selectedId ? 'selected' : ''} ${node.id === liveId ? 'live' : ''} ${debug ? 'debug' : ''}`} style={{ left: `${point.x}%`, top: `${point.y}%` }} title={`${storyNodeName(node, realm)}${editing ? ` · ${point.x.toFixed(1)}, ${point.y.toFixed(1)}` : ''}`} aria-label={`${storyNodeName(node, realm)}${node.id === liveId ? '，游戏当前区域' : ''}`} aria-pressed={node.id === selectedId} onClick={() => onSelect(node)} onPointerDown={event => {
        if (editing && !debug && event.button === 0 && event.isPrimary) {
          event.stopPropagation()
          event.preventDefault()
          onSelect(node)
          suppressClick.current = false
          drag.current = { id: node.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: 0, top: 0, moved: false, capture: event.currentTarget }
          setPosition({ id: node.id, x: node.x, y: node.y })
          event.currentTarget.setPointerCapture(event.pointerId)
        }
      }} onKeyDown={event => {
        if (!editing || debug || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? 1 : .1
        onMove(node.id, { x: Math.round(Math.max(0, Math.min(100, node.x + (event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0))) * 10) / 10, y: Math.round(Math.max(0, Math.min(100, node.y + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0))) * 10) / 10 })
      }}><span>{index < 0 ? '+' : index + 1}</span><em>{storyNodeName(node, realm)}</em></button>
    })}
    {marker && <i className="sg-click-marker" style={{ left: `${marker.x}%`, top: `${marker.y}%` }} />}
  </div></div>
}

function NodeEditor({ chapter, node, onChange, onChapter, onDelete }: { chapter: StoryChapter; node: StoryNode; onChange: (patch: Partial<StoryNode>) => void; onChapter: (chapter: StoryChapter) => void; onDelete: () => void }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [message, setMessage] = useState('')
  const flowIndex = chapter.flowOrder.indexOf(node.id)
  const moveFlow = (direction: number) => {
    const flow = [...chapter.flowOrder]
    const target = flowIndex + direction
    if (flowIndex < 0 || target < 0 || target >= flow.length) return
    ;[flow[flowIndex], flow[target]] = [flow[target], flow[flowIndex]]
    onChapter(setStoryFlow(chapter, flow))
  }
  const updateStep = (index: number, patch: Partial<StoryStep>) => onChange({ steps: node.steps?.map((step, i) => i === index ? { ...step, ...patch } : step) })
  return <div className="sg-node-editor">
    <header><small>{chapter.id} / {node.id}</small><h2>节点内容</h2></header>
    <label>节点标题<input value={node.title} onChange={event => onChange({ title: event.target.value })} /></label>
    <div className="sg-field-pair"><label>国服名称<input value={node.names?.chinese ?? ''} onChange={event => onChange({ names: { international: node.names?.international ?? '', chinese: event.target.value } })} /></label><label>国际服名称<input value={node.names?.international ?? ''} onChange={event => onChange({ names: { chinese: node.names?.chinese ?? '', international: event.target.value } })} /></label></div>
    <label>真实区域 ID<input list="sg-area-options" placeholder="例如 G4_1_1" value={node.areaId ?? ''} onChange={event => onChange({ areaId: event.target.value.trim() })} /><datalist id="sg-area-options">{storyAreas.map(area => <option key={area.areaId} value={area.areaId}>{area.names.chinese} / {area.names.international}</option>)}</datalist></label>
    <button disabled={!storyAreas.some(area => area.areaId === node.areaId)} onClick={() => { const area = storyAreas.find(area => area.areaId === node.areaId); if (area) onChange({ names: structuredClone(area.names) }) }}>使用快照中的双服名称</button>
    <label>所属地图<select value={node.mapId} onChange={event => onChange({ mapId: event.target.value })}>{chapter.maps.map(map => <option key={map.id} value={map.id}>{map.title} ({map.id})</option>)}</select></label>
    <div className="sg-field-pair">{(['x', 'y'] as const).map(axis => <label key={axis}>{axis.toUpperCase()} (%)<input type="number" min="0" max="100" step="0.1" value={Number.isFinite(node[axis]) ? node[axis] : ''} onChange={event => onChange({ [axis]: event.target.value === '' ? NaN : Number(event.target.value) })} /></label>)}</div>
    <fieldset><legend>路线</legend><label className="sg-checkbox"><input type="checkbox" checked={flowIndex >= 0} onChange={event => onChapter(setStoryFlow(chapter, event.target.checked ? [...chapter.flowOrder, node.id] : chapter.flowOrder.filter(id => id !== node.id)))} />加入主线路</label>{flowIndex >= 0 ? <div className="sg-flow-controls"><button disabled={flowIndex === 0} onClick={() => moveFlow(-1)}>前移</button><span>第 {flowIndex + 1} / {chapter.flowOrder.length} 站</span><button disabled={flowIndex === chapter.flowOrder.length - 1} onClick={() => moveFlow(1)}>后移</button></div> : <label>支线返回节点<select value={node.next ?? ''} onChange={event => onChange({ next: event.target.value || null })}><option value="">无</option>{chapter.nodes.filter(item => item.id !== node.id).map(item => <option key={item.id} value={item.id}>{item.title} ({item.id})</option>)}</select></label>}</fieldset>
    <label>攻略说明<textarea rows={5} value={node.description} onChange={event => onChange({ description: event.target.value })} /></label>
    <label>路线提示<textarea rows={2} value={node.hint ?? ''} onChange={event => onChange({ hint: event.target.value })} /></label>
    <label>奖励<input value={node.rewards ?? ''} onChange={event => onChange({ rewards: event.target.value })} /></label>
    <div className="sg-field-pair"><label>节点标签<input value={node.badge?.text ?? ''} onChange={event => onChange({ badge: { ...node.badge, text: event.target.value } })} /></label><label>赛季奖励<input value={node.seasonReward ?? ''} onChange={event => onChange({ seasonReward: event.target.value })} /></label></div>
    <div className="sg-editor-field"><label>封面图片</label><StoryImageField label="选择封面图片" image={node.coverImage} onChange={image => onChange({ coverImage: image || null })} onError={setMessage} /></div>
    <fieldset><legend>攻略步骤</legend>{node.steps?.map((step, index) => <div className="sg-edit-step" key={index}><label>步骤 {index + 1}<input value={step.title} onChange={event => updateStep(index, { title: event.target.value })} /></label><textarea aria-label={`步骤 ${index + 1} 说明`} rows={3} value={step.body ?? ''} onChange={event => updateStep(index, { body: event.target.value })} /><StoryImageField label="选择步骤图片" image={step.image} onChange={image => updateStep(index, { image })} onError={setMessage} /><button onClick={() => onChange({ steps: node.steps?.filter((_, i) => i !== index) })}>移除步骤</button></div>)}<button onClick={() => onChange({ steps: [...node.steps ?? [], { title: '新步骤', body: '' }] })}><Plus size={13} />添加步骤</button></fieldset>
    <fieldset><legend>攻略图片</legend>{node.images?.map((image, index) => <div className="sg-edit-step" key={index}><StoryImageField label="选择攻略图片" image={image.url} onChange={url => onChange({ images: node.images?.map((item, i) => i === index ? { ...item, url } : item) })} onError={setMessage} /><label>图片说明<input value={image.caption ?? ''} onChange={event => onChange({ images: node.images?.map((item, i) => i === index ? { ...item, caption: event.target.value } : item) })} /></label><button onClick={() => onChange({ images: node.images?.filter((_, i) => i !== index) })}>移除图片</button></div>)}<button onClick={() => onChange({ images: [...node.images ?? [], { url: '', caption: '' }] })}><Plus size={13} />添加图片</button></fieldset>
    {message && <p className="sg-editor-message" role="status">{message}</p>}
    <div className="sg-delete">{confirmDelete ? <><p>删除 {node.title}？主线和返回链接会同步修复。</p><button onClick={onDelete}>确认删除</button><button onClick={() => setConfirmDelete(false)}>取消</button></> : <button onClick={() => setConfirmDelete(true)}><Trash2 size={14} />删除节点</button>}</div>
  </div>
}
