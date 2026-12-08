import { useEffect, useRef, useState } from 'react'
import { radarDocument, toolbarDocument } from './gameOverlayDocuments'

const closeMessage = 'close-game-overlay-preview'
const previewToolbar = toolbarDocument.replace('<style>', '<style>:root { color-scheme: dark; }').replace('<script>', `<script>
  window.pob2OverlayToolbar = {
    onChanged: callback => callback([
      { id: 'map-radar', label: '地图雷达', text: '测试显示', tone: 'active' },
      { id: 'map-timer', label: '地图计时器', text: '测试显示', tone: 'active' },
    ]),
    openSettings: () => window.parent.postMessage(${JSON.stringify(closeMessage)}, '*'),
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') window.pob2OverlayToolbar.openSettings();
  });
</script><script>`)

const previewRadar = radarDocument.replace('<style>', '<style>:root { color-scheme: dark; }').replace('</html>', `<script>
  const renderPreview = () => {
    const width = Math.round(innerWidth * devicePixelRatio);
    const height = Math.round(innerHeight * devicePixelRatio);
    if (!width || !height) return;
    const point = (x, y) => ({ x: width * x, y: height * y });
    const exit = point(.74, .28);
    const checkpoint = point(.27, .42);
    window.drawRadar({
      width, height,
      markers: [
        { ...exit, label: '示例出口', kind: 'exit', selected: true, routeStyle: 0 },
        { ...checkpoint, label: '示例记录点', kind: 'checkpoint', selected: false, routeStyle: 1 },
        { ...point(.65, .73), label: '示例奖励', kind: 'reward', selected: false },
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

export function GameOverlayPreview({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const toolbarRef = useRef<HTMLIFrameElement>(null)
  const [strip] = useState(() => localStorage.getItem('superpoe-timer-skin') === 'strip')
  const timerUrl = new URL(location.href)
  timerUrl.searchParams.set('surface', 'timer-preview')
  timerUrl.hash = ''

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!dialog.open) dialog.showModal()
    const onPreviewMessage = (event: MessageEvent) => {
      if (event.source === toolbarRef.current?.contentWindow && event.data === closeMessage) dialog.close()
    }
    window.addEventListener('message', onPreviewMessage)
    return () => window.removeEventListener('message', onPreviewMessage)
  }, [])

  return <dialog ref={dialogRef} className="game-overlay-preview" aria-labelledby="game-overlay-preview-title" onClose={onClose}>
    <header className="game-overlay-preview-heading">
      <div>
        <h2 id="game-overlay-preview-title">浮层显示测试</h2>
        <p>示例地图 · 雷达路线与计时器预览</p>
      </div>
      <form method="dialog"><button type="submit" autoFocus>结束测试</button></form>
    </header>
    <div className="game-overlay-preview-scene">
      <iframe className="game-overlay-preview-radar" title="地图雷达示例" sandbox="allow-scripts" srcDoc={previewRadar} tabIndex={-1} />
      <iframe ref={toolbarRef} className="game-overlay-preview-toolbar" title="游戏浮层工具栏示例" sandbox="allow-scripts" srcDoc={previewToolbar} />
      <iframe className={`game-overlay-preview-timer${strip ? ' is-strip' : ''}`} title="地图计时器示例" src={timerUrl.href} tabIndex={-1} />
    </div>
  </dialog>
}
