import { useEffect, useRef, useState } from 'react'
import { defaultGameRadarOutlineOpacity } from '@/types/gameRadar'
import { gameOverlayActionFeatures, gameOverlayClickFeatures, type GameOverlayClickActions, type GameOverlayClickFeatureId, type GameOverlayToolbarVisibility } from '@/types/gameOverlays'
import { coopOverlayDocument, radarDocument, toolbarBaseWidth, toolbarDocument, toolbarGlowInset } from './gameOverlayDocuments'

const closeMessage = 'close-game-overlay-preview'
function previewToolbar(clickActions: GameOverlayClickActions, showCoop: boolean, visibility?: GameOverlayToolbarVisibility) {
  const ids = ['map-radar', 'map-timer', 'controller-coop', 'equipment-calculator', 'macros'] as const
  const entries = [
    ...ids.map(id => {
      const { label, toggleLabel } = gameOverlayClickFeatures[id]
      const active = id !== 'controller-coop' || showCoop
      return { id, kind: 'status', label, text: active ? '测试显示' : '已隐藏', tone: active ? 'active' : 'off', actionLabel: clickActions[id] === 'toggle' ? toggleLabel : `打开${label}设置` }
    }),
    { id: 'market-enhancement', kind: 'action', ...gameOverlayActionFeatures['market-enhancement'] },
    { id: 'reference-browser', kind: 'action', ...gameOverlayActionFeatures['reference-browser'] },
  ]
  const visibleEntries = entries.filter(entry => visibility?.[entry.id as keyof GameOverlayToolbarVisibility] !== false);
  const width = toolbarBaseWidth + 29 * visibleEntries.length + toolbarGlowInset * 2
  const document = toolbarDocument.replace('<style>', '<style>:root { color-scheme: dark; }').replace('<script>', `<script>
  const previewActions = ${JSON.stringify(clickActions)};
  const previewEntries = ${JSON.stringify(visibleEntries)};
  let renderPreviewEntries;
  window.pob2OverlayToolbar = {
    onChanged: callback => {
      renderPreviewEntries = callback;
      callback(previewEntries);
    },
    activateFeature: id => {
      const entry = previewEntries.find(item => item.id === id);
      if (entry?.kind === 'action') {
        window.parent.postMessage({ overlayFeature: id }, '*');
        return;
      }
      if (previewActions[id] === 'toggle') {
        const show = entry.tone === 'off';
        entry.tone = show ? 'active' : 'off';
        entry.text = show ? '测试显示' : '已隐藏';
        renderPreviewEntries(previewEntries);
      }
      window.parent.postMessage({ overlayFeature: id }, '*');
    },
    openSettings: () => window.parent.postMessage(${JSON.stringify(closeMessage)}, '*'),
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') window.pob2OverlayToolbar.openSettings();
  });
</script><script>`)
  return { width, document }
}

const previewRadar = (markerScale: number, outlineOpacity: number) => radarDocument.replace('<style>', '<style>:root { color-scheme: dark; }').replace('</html>', `<script>
  const outline = [
    [.12, .36], [.32, .26], [.44, .32], [.44, .43], [.58, .43], [.58, .25],
    [.72, .17], [.84, .23], [.86, .35], [.73, .40], [.73, .62], [.80, .69],
    [.79, .80], [.63, .84], [.57, .77], [.41, .77], [.31, .69], [.31, .56],
    [.18, .53], [.12, .45],
  ];
  window.setRadarOutline({ rings: [outline.flat()], radius: .02 });
  const renderPreview = () => {
    const width = Math.round(innerWidth * devicePixelRatio);
    const height = Math.round(innerHeight * devicePixelRatio);
    if (!width || !height) return;
    const point = (x, y) => ({ x: width * x, y: height * y });
    const exit = point(.74, .28);
    const checkpoint = point(.27, .42);
    window.drawRadar({
      width, height, markerScale: ${JSON.stringify(markerScale)}, outlineOpacity: ${JSON.stringify(outlineOpacity)},
      outline: { x: 0, y: 0, horizontal: width, vertical: height },
      markers: [
        { ...exit, label: '示例出口', kind: 'exit', selected: true, routeStyle: 0 },
        { ...checkpoint, label: '示例记录点', kind: 'checkpoint', selected: false, routeStyle: 1 },
        { ...point(.65, .73), label: '示例奖励', kind: 'reward', selected: false },
        { ...point(.21, .55), label: '首领房', kind: 'boss', selected: false },
      ],
      route: {
        origin: point(.5, .66),
        paths: [
          { style: 0, points: [point(.5, .51), point(.65, .51), point(.65, .28), exit] },
          { style: 1, points: [point(.4, .66), point(.4, .42), checkpoint] },
        ],
      },
    });
  };
  renderPreview();
  window.addEventListener('resize', renderPreview);
</script></html>`)

export function GameOverlayPreview({ onClose, onError, onOpenMarketEnhancement, onOpenReferenceBrowser, onOpenMacros, onOpenControllerCoop, clickActions, toolbarVisibility, showCoop, markerScale, outlineOpacity = defaultGameRadarOutlineOpacity }: {
  onClose: () => void
  onError: (message: string) => void
  onOpenMarketEnhancement: () => void
  onOpenReferenceBrowser: () => void
  onOpenMacros: () => void
  onOpenControllerCoop: () => void
  clickActions: GameOverlayClickActions
  toolbarVisibility?: GameOverlayToolbarVisibility
  showCoop: boolean
  markerScale: number
  outlineOpacity?: number
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const toolbarRef = useRef<HTMLIFrameElement>(null)
  const [visible, setVisible] = useState<Record<GameOverlayClickFeatureId, boolean>>({ 'map-radar': true, 'map-timer': true, 'equipment-calculator': true, 'macros': true, 'controller-coop': showCoop })
  const toolbar = previewToolbar(clickActions, showCoop, toolbarVisibility)
  const [strip] = useState(() => localStorage.getItem('superpoe-timer-skin') === 'strip')
  const timerUrl = new URL(location.href)
  timerUrl.searchParams.set('surface', 'timer-preview')
  timerUrl.hash = ''

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const onPreviewMessage = (event: MessageEvent) => {
      if (!dialog.open || event.source !== toolbarRef.current?.contentWindow) return
      if (event.data === closeMessage) {
        dialog.close()
        return
      }
      const id: unknown = event.data?.overlayFeature
      if (id === 'market-enhancement') {
        dialog.close()
        onOpenMarketEnhancement()
        return
      }
      if (id === 'reference-browser') {
        dialog.close()
        onOpenReferenceBrowser()
        return
      }
      if (id !== 'map-radar' && id !== 'map-timer' && id !== 'equipment-calculator' && id !== 'macros' && id !== 'controller-coop') return
      if (clickActions[id] === 'toggle') {
        setVisible(previous => ({ ...previous, [id]: !previous[id] }))
        return
      }
      dialog.close()
      if (id === 'controller-coop') {
        onOpenControllerCoop()
        return
      }
      const openSettings = id === 'map-radar' ? window.pob2GameRadar?.openSettings : id === 'map-timer' ? window.pob2Desktop?.openTimerSettings : id === 'macros' ? () => Promise.resolve(onOpenMacros()) : undefined
      const { label } = gameOverlayClickFeatures[id]
      if (!openSettings) {
        onError(`${label}设置需要桌面版。`)
        return
      }
      onError('')
      void openSettings().catch((error: unknown) => onError(`打开${label}设置失败：${error instanceof Error ? error.message : String(error)}`))
    }
    window.addEventListener('message', onPreviewMessage)
    return () => window.removeEventListener('message', onPreviewMessage)
  }, [clickActions, onError, onOpenMarketEnhancement, onOpenMacros, onOpenControllerCoop, onOpenReferenceBrowser])

  return <dialog ref={dialogRef} className="game-overlay-preview" aria-labelledby="game-overlay-preview-title" onClose={onClose}>
    <header className="game-overlay-preview-heading">
      <div>
        <h2 id="game-overlay-preview-title">浮层显示测试</h2>
        <p>示例地图 · 轮廓、路线与计时器{visible['controller-coop'] && ' · 手柄双开状态条'}</p>
      </div>
      <form method="dialog"><button type="submit" autoFocus>结束测试</button></form>
    </header>
    <div className="game-overlay-preview-scene">
      <iframe className="game-overlay-preview-radar" title="地图雷达示例" sandbox="allow-scripts" srcDoc={previewRadar(markerScale, outlineOpacity)} hidden={!visible['map-radar']} tabIndex={-1} />
      <iframe ref={toolbarRef} className="game-overlay-preview-toolbar" title="游戏浮层工具栏示例" sandbox="allow-scripts" style={{ width: toolbar.width }} srcDoc={toolbar.document} />
      {visible['controller-coop'] && <iframe className="game-overlay-preview-coop" title="手柄双开状态条示例" sandbox="allow-scripts" tabIndex={-1}
        srcDoc={coopOverlayDocument.replace('<style>', '<style>:root { color-scheme: dark; }').replace('</html>', '<script>window.setCoopStatus("A + B")</script></html>')} />}
      <iframe className={`game-overlay-preview-timer${strip ? ' is-strip' : ''}`} title="地图计时器示例" src={timerUrl.href} hidden={!visible['map-timer']} tabIndex={-1} />
    </div>
  </dialog>
}
