import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useFilterLabel } from '../i18n'
import { useLiveFilterStore } from '../store'

const MIN_WIDTH = 280
const MAX_WIDTH = 460

export function InspectorDock({ children }: { children: ReactNode }) {
  const width = useLiveFilterStore((state) => state.inspectorWidth)
  const setWidth = useLiveFilterStore((state) => state.setInspectorWidth)
  const [dragging, setDragging] = useState(false)
  const l = useFilterLabel()

  useEffect(() => {
    if (!dragging) return
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const stop = () => setDragging(false)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    return () => {
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [dragging])

  const resize = (clientX: number) => setWidth(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - clientX)))
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') setWidth(Math.min(MAX_WIDTH, width + 16))
    else if (event.key === 'ArrowRight') setWidth(Math.max(MIN_WIDTH, width - 16))
    else return
    event.preventDefault()
  }

  return <aside aria-label={l('Plan details', '方案详情', '方案詳情')} className="fl-inspector" style={{ width }}>
    <div role="separator" aria-orientation="vertical" aria-label={l('Resize plan details', '调整方案详情宽度', '調整方案詳情寬度')} tabIndex={0}
      className="fl-inspector-grip" onPointerDown={(event: PointerEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(true); resize(event.clientX) }}
      onPointerMove={(event: PointerEvent<HTMLDivElement>) => { if (dragging) resize(event.clientX) }} onKeyDown={onKeyDown} />
    <header className="fl-inspector-head">
      <h2>{l('Plan details', '方案详情', '方案詳情')}</h2>
    </header>
    <div className="fl-inspector-body">{children}</div>
  </aside>
}
