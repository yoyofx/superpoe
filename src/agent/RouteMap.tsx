import { useMemo, useRef, useState, useEffect } from 'react'
import {getTreeAssetSprite,loadTreeAssetIndex} from '@/engine/treeAssetIndex'
import { TreeAssetImage } from '@/components/TreeAssetImage'
import { route, readTree, type PlanChange } from './core/lab'
import type { TreeData } from '@/types/tree'
import {useTranslation} from '@/i18n/useTranslation'
import {uiText} from '@/i18n/uiLocale'
import {getLocalizedNodeDisplay} from '@/i18n/translationLoader'
type Intent = 'targets' | 'refunds' | 'locked'
type Point = { x: number; y: number }
const modes: Record<Intent, string> = { targets: '设为目标', refunds: '退点', locked: '锁定 / 排除' }
export function RouteMap({
  preview=false,
  xml,
  tree,
  change,
  added,
  labels,
  quote,
  update,
  disabled,
}: {
  preview?:boolean
  quote?:(s:string)=>void
  xml: string
  tree: TreeData
  change: PlanChange
  added: string[]
  labels: Map<string, string>
  update: (k: Intent, ids: string[]) => void
  disabled: boolean
}) {
  const {lang}=useTranslation()
  const l=(...v:[string,string,string,string])=>uiText(lang,...v)
  const drag=useRef<{id:number;origin:Point;last:Point;moved:boolean}>()
  const state = useMemo(() => readTree(xml), [xml])
  const active = useMemo(
    () => new Set([...state.nodes, ...(state.weaponSet1Nodes || []), ...(state.weaponSet2Nodes || [])]),
    [state],
  )
  const key = JSON.stringify(change)
  const trial = useMemo(() => {
    try {
      return { result: route(state, tree, change) }
    } catch (e) {
      return { error: e instanceof Error ? e.message : '无法规划' }
    }
  }, [state, tree, key])
  const nodes = useMemo(
    () =>
      Object.values(tree.nodes).filter(
        (n) => Number.isFinite(n.x) && Number.isFinite(n.y) && n.type !== 'OnlyImage' && !n.ascendancyName,
      ),
    [tree],
  )
  const [mode, setMode] = useState<Intent>('targets')
  const [inspect, selectNode] = useState('')
  const inspected = tree.nodes[inspect]
  const [hover, show] = useState('')
  const [view, move] = useState<{ x: number; y: number; scale: number }>()
  const [atlas,setAtlas]=useState<Awaited<ReturnType<typeof loadTreeAssetIndex>>>()
  const pictures=useRef(new Map<string,HTMLImageElement>())
  const [redraw,tick]=useState(0)
  useEffect(()=>{let alive=true;if(preview)void loadTreeAssetIndex(tree.version.version).then(a=>{if(alive)setAtlas(a)}).catch(()=>{});return()=>{alive=false}},[tree,preview])
  const ref = useRef<HTMLCanvasElement>(null)
  const [box, frame] = useState<Point>()
  const start = useRef<Point>()
  const refunds = trial.result?.refundOrder ?? [...new Set(change.refunds)]
  useEffect(()=>{if(preview){move(undefined);selectNode('');show('')}},[preview,key])
  const path = preview ? added : trial.result?.path || []
  const area = useMemo(() => {
    const selected = nodes.filter((n) => [...(change.targets || []), ...(change.refunds||[]), ...added].includes(String(n.id)))
    const basis = selected.length ? selected : nodes.filter((n) => active.has(String(n.id)))
    const region = basis.length ? basis : nodes
    const xs = region.map((n) => n.x),
      ys = region.map((n) => n.y)
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys)
    return { x: (l + r) / 2, y: (t + b) / 2, scale: Math.min(720 / Math.max(1800, r - l), 390 / Math.max(1350, b - t)) }
  }, [nodes, active, key, added])
  useEffect(()=>{
    const canvas=ref.current
    if(!canvas || !preview)return
    const wheel=(e:WheelEvent)=>{
      e.preventDefault()
      const r=canvas.getBoundingClientRect()
      if(!r.width||!r.height)return
      const dx=(e.clientX-r.left)*800/r.width-400,dy=(e.clientY-r.top)*450/r.height-225
      const f=Math.exp(Math.max(-.5,Math.min(.5,-.002*e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?r.height:1))))
      move(prev=>{
        const c=prev||area,scale=Math.max(.003,Math.min(1,c.scale*f))
        const offset=1/c.scale-1/scale
        return {x:c.x+dx*offset,y:c.y+dy*offset,scale}
      })
    }
    canvas.addEventListener('wheel',wheel,{passive:false})
    return ()=>canvas.removeEventListener('wheel',wheel)
  },[area,preview])
  const camera = view || area
  const project = (n: Point) => ({ x: 400 + (n.x - camera.x) * camera.scale, y: 225 + (n.y - camera.y) * camera.scale })
  const position = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return { x: ((e.clientX - rect.left) * 800) / rect.width, y: ((e.clientY - rect.top) * 450) / rect.height }
  }
  const hit = (p: Point) => {
    let best = 14,
      id = ''
    for (const n of nodes) {
      const q = project(n),
        d = Math.hypot(p.x - q.x, p.y - q.y)
      if (d < best) {
        best = d
        id = String(n.id)
      }
    }
    return id
  }
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(2, 0, 0, 2, 0, 0)
    ctx.clearRect(0, 0, 800, 450)
    const routeIds = new Set([...path, ...added])
    const color = (id: string) =>
      change.locked?.includes(id)
        ? '#bb9bff'
        : change.refunds?.includes(id)
          ? '#ff826e'
          : routeIds.has(id)
            ? '#ffce75'
            : active.has(id)
              ? '#79dec0'
              : '#5c5c5c'
    for (const n of nodes) {
      const a = project(n)
      for (const other of [...(n.out || []), ...(n.in || [])]) {
        const b = tree.nodes[other]
        if (!b || b.ascendancyName) continue
        const end = project(b),
          on = (active.has(n.id) || routeIds.has(n.id)) && (active.has(other) || routeIds.has(other))
        const planned = routeIds.has(n.id) || routeIds.has(other)
        const weapon1 = state.weaponSet1Nodes?.includes(n.id) || state.weaponSet1Nodes?.includes(other)
        const weapon2 = state.weaponSet2Nodes?.includes(n.id) || state.weaponSet2Nodes?.includes(other)
        ctx.setLineDash(on && planned ? [7, 5] : [])
        ctx.strokeStyle = !on ? '#303030' : planned ? '#ffce75' : weapon1 ? '#dd856b' : weapon2 ? '#76bced' : '#ba9e65'
        ctx.lineWidth = on ? 3 : 1
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(end.x, end.y)
        ctx.stroke()
      }
    }
    ctx.setLineDash([])
    for (const n of nodes) {
      const p = project(n),
        id = String(n.id)
      if (p.x < 0 || p.y < 0 || p.x > 800 || p.y > 450) continue
      const radius = Math.max(2, Math.min(12, camera.scale * (n.type === 'Normal' ? 32 : 55)))
      ctx.beginPath()
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2)
      ctx.fillStyle = color(id)
      ctx.fill()
      if(atlas&&preview&&radius>=4){
        const sprite=getTreeAssetSprite(atlas,n.icon)
        if(sprite?.src.startsWith('/assets/')){
          let img=pictures.current.get(sprite.src)
          if(!img){
            img=new Image();pictures.current.set(sprite.src,img);img.onload=()=>tick(x=>x+1);img.src=sprite.src
          }
          if(img.naturalWidth){
            const r=routeIds.has(id)?(path.length>14?Math.min(19,radius*1.6):19):radius+2
            ctx.save();ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2)
            ctx.strokeStyle=color(id);ctx.lineWidth=3;ctx.stroke();ctx.clip()
            ctx.drawImage(img,sprite.x,sprite.y,sprite.width,sprite.height,p.x-r,p.y-r,2*r,2*r)
            ctx.restore()
          }
        }
      }
      if (hover === id || inspect === id || change.targets?.includes(id)) {
        ctx.strokeStyle = 'white'
        ctx.lineWidth = 2
        ctx.stroke()
      }
    }
    if(preview){
      ;[...refunds,...path].forEach((id,i)=>{
        const n=tree.nodes[id]; if(!n)return
        if(path.length+refunds.length>14 && camera.scale<0.23 && id!==inspect && id!==hover && !change.targets?.includes(id))return
        const p=project(n)
        ctx.beginPath();ctx.arc(p.x+18,p.y-16,11,0,Math.PI*2);ctx.fillStyle=i<refunds.length?'#ff826e':'#f4ca81';ctx.fill()
        ctx.fillStyle='#130f09';ctx.font='bold 15px sans-serif';ctx.textAlign='center';ctx.fillText(String(i+1),p.x+18,p.y-11)
      })
    }
    if (box && start.current && mode !== 'targets') {
      const a = start.current
      ctx.fillStyle = '#e8bb6729'
      ctx.strokeStyle = '#e8bb67'
      ctx.lineWidth = 1
      ctx.fillRect(a.x, a.y, box.x - a.x, box.y - a.y)
      ctx.strokeRect(a.x, a.y, box.x - a.x, box.y - a.y)
    }
  }, [tree, nodes, active, key, added, hover, view, box, mode, inspect,atlas,redraw,preview])
  const zoom = (factor: number) => move({ ...camera, scale: Math.max(0.003, Math.min(1, camera.scale * factor)) })
  const node = tree.nodes[hover]
  const focusNode = (id: string) => {
    const n = tree.nodes[id]
    if (n) {
      selectNode(id)
      move({ x: n.x, y: n.y, scale: Math.max(0.25, camera.scale) })
    }
  }
  const steps = trial.result ? [...refunds, ...path] : []
  const similar = inspected
    ? nodes
        .filter(
          (n) =>
            n.id !== inspect &&
            n.type === inspected.type &&
            n.stats?.some((stat) =>
              inspected.stats?.some((line) => line.replace(/[0-9.]+/g, '#') === stat.replace(/[0-9.]+/g, '#')),
            ),
        )
        .slice(0, 6)
    : []
  return (
    <details open className="route-map">
      <summary>
        {l('Route','路线预览','路線預覽','경로')} · {preview ? l('Added ','新增 ','新增 ','추가 ')+added.length+l(' · Refunded ',' 点 · 退回 ',' 點 · 退回 ',' · 반환 ')+refunds.length+l(' · Remaining ',' 点 · 剩余 ',' 點 · 剩餘 ',' · 잔여 ')+((change.budget??0)+refunds.length-added.length)+l('',' 点',' 點','점') : trial.error || '新增 ' + path.length + ' 点 · 剩余 ' + trial.result?.remaining + ' 点'}
      </summary>
      <div>
        {!preview&&(Object.keys(modes) as Intent[]).map((k) => (
          <button key={k} disabled={disabled} aria-pressed={k === mode} onClick={() => setMode(k)}>
            {modes[k]}
          </button>
        ))}
      </div>
      {preview&&!!steps.length&&<div className="route-sequence" aria-label="按顺序定位节点">
        {steps.map((id,i)=>{
          const n=tree.nodes[id]
          const label=labels.get(id)||n?.name||id
          return <button key={id} type="button" data-refund={i<refunds.length} aria-pressed={inspect===id}
            title={label+' · '+(n?getLocalizedNodeDisplay(n,lang).stats:[]).join(' · ')} onClick={()=>focusNode(id)}>
            <span><TreeAssetImage sprite={atlas?getTreeAssetSprite(atlas,n?.icon):null} alt="" fallback={i+1}/></span>
            <small>{i+1} · {i<refunds.length?'退 ':''}{label}</small>
          </button>
        })}
      </div>}
      <canvas
        width={1600}
        height={900}
        ref={ref}
        aria-label={l('Passive route','天赋路线图','天賦路線圖','패시브 경로')}
        data-interactive={preview}
        onDoubleClick={()=>{if(preview){move(undefined);selectNode('')}}}
        onLostPointerCapture={()=>{drag.current=undefined;start.current=undefined;frame(undefined)}}
        onContextMenu={(e) => {
          e.preventDefault()
          selectNode(hit(position(e)))
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          selectNode('')
          const origin=position(e)
          if(preview)drag.current={id:e.pointerId,origin,last:origin,moved:false}
          start.current = origin
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          const d=drag.current
          if(preview&&d&&d.id===e.pointerId){
            const p=position(e)
            if(!d.moved&&Math.hypot(p.x-d.origin.x,p.y-d.origin.y)<5)return
            const dx=p.x-d.last.x,dy=p.y-d.last.y
            d.last=p;d.moved=true;show('')
            move(prev=>{const c=prev||area;return {...c,x:c.x-dx/c.scale,y:c.y-dy/c.scale}})
            return
          }
          show(hit(position(e)))
          if (start.current) frame(position(e))
        }}
        onPointerCancel={() => {
          start.current = undefined
          frame(undefined)
        }}
        onPointerUp={(e) => {
          const a = start.current
          start.current = undefined
          frame(undefined)
          const moved=drag.current?.moved
          drag.current=undefined
          if (!a || disabled || moved) return
          const p = position(e),
            dx = p.x - a.x,
            dy = p.y - a.y
          if (Math.hypot(dx, dy) > 6) {
            if (mode === 'targets')
              move({ ...camera, x: camera.x - dx / camera.scale, y: camera.y - dy / camera.scale })
            else {
              const selected = nodes.filter((n) => {
                const pt = project(n)
                return (
                  (mode === 'locked' || active.has(String(n.id))) &&
                  (pt.x - a.x) * (pt.x - p.x) <= 0 &&
                  (pt.y - a.y) * (pt.y - p.y) <= 0
                )
              })
              update(mode, [...new Set([...(change[mode] || []), ...selected.map((n) => String(n.id))])])
            }
            return
          }
          const id = hit(p)
          if (!id) return
          if(preview){selectNode(id);return}
          const current = change[mode] || []
          update(mode, current.includes(id) ? current.filter((v) => v !== id) : [...current, id])
        }}
      />
      {preview&&<div className="route-hint"><small>{l('Drag to pan · Scroll to zoom · Double-click to reset','左键拖动 · 滚轮缩放 · 双击复位','左鍵拖曳 · 滾輪縮放 · 連按兩下重設','드래그로 이동 · 휠로 확대 · 두 번 클릭하여 초기화')}</small><output>{Math.round(camera.scale/area.scale*100)}%</output></div>}
      {inspected && (
        <section className="route-inspect">
          <strong>
            {getLocalizedNodeDisplay(inspected,lang).name || inspected.name} · {inspect}
          </strong>
          <p>{getLocalizedNodeDisplay(inspected,lang).stats.join(' · ')}</p>
          {!preview&&(['targets', 'refunds', 'locked'] as const).map((k) => {
            if ((k === 'refunds' && !active.has(inspect)) || (k === 'targets' && active.has(inspect))) return null
            const list = change[k] || []
            const label = k === 'targets' ? '必取' : k === 'refunds' ? '退点' : active.has(inspect) ? '锁定' : '排除'
            return (
              <button
                disabled={disabled}
                key={k}
                onClick={() =>
                  update(k, list.includes(inspect) ? list.filter((id) => id !== inspect) : [...list, inspect])
                }
              >
                {list.includes(inspect) ? '取消' : ''}
                {label}
              </button>
            )
          })}
          {preview&&quote&&<button onClick={()=>quote('天赋节点「'+(labels.get(inspect)||inspected.name)+'」#'+inspect+'，'+(inspected.stats||[]).join('、')+'。')}>{l('Quote in chat','引用到对话','引用到對話','대화에 인용')}</button>}
          <button onClick={() => selectNode('')}>{l('Collapse','收起','收合','접기')}</button>
          {!!similar.length && (
            <details>
              <summary>同类节点 · 相同属性模板</summary>
              {similar.map((n) => (
                <button key={n.id} onClick={() => focusNode(n.id)}>
                  {labels.get(n.id) || n.name} · {n.id}
                </button>
              ))}
            </details>
          )}
        </section>
      )}
      {!!steps.length && (
        <details>
          <summary>
            {l('Refund','点数明细 · 退','點數明細 · 退','반환')} {refunds.length} / {l('Add','加','加','추가')} {path.length} · {l('Locate','点击定位','點擊定位','위치 보기')}
          </summary>
          {steps.map((id, i) => (
            <button key={id} onClick={() => focusNode(id)}>
              {i + 1} · {i < refunds.length ? l('Refund','退','退','반환') : l('Add','加','加','추가')} {labels.get(id) || tree.nodes[id]?.name || id} · {l('Left','余','餘','잔여')}{' '}
              {(change.budget || 0) + (i < refunds.length ? i + 1 : refunds.length * 2 - i - 1)}
            </button>
          ))}
        </details>
      )}
      <div>
        <button onClick={() => zoom(1.5)}>{l('Zoom in','放大','放大','확대')}</button>
        <button onClick={() => zoom(1 / 1.5)}>{l('Zoom out','缩小','縮小','축소')}</button>
        <button onClick={() => move(undefined)}>{l('Fit route','定位路线','定位路線','경로 보기')}</button>
        {preview&&<button onClick={()=>{
          const xs=nodes.map(n=>n.x),ys=nodes.map(n=>n.y)
          const left=Math.min(...xs),top=Math.min(...ys),right=Math.max(...xs),bottom=Math.max(...ys)
          if(nodes.length)move({x:(left+right)/2,y:(top+bottom)/2,scale:Math.min(760/(right-left),410/(bottom-top))})
        }}>{l('Full tree','全树','全樹','전체 트리')}</button>}
        {!preview&&<button disabled={disabled} onClick={() => update(mode, [])}>
          清空选择
        </button>}
      </div>
      <p>
        {node
          ? getLocalizedNodeDisplay(node,lang).name + ' · ' + hover + ' ' + getLocalizedNodeDisplay(node,lang).stats.join(' · ')
          : preview?l('Click for details · Green allocated · Gold new','点击查看属性 · 绿色已点 · 金色新增','點擊查看屬性 · 綠色已點 · 金色新增','클릭하여 상세 보기 · 초록색 할당 · 금색 추가'):'右键节点查看操作。绿色已点，金色虚线为路线，红色退点，紫色保护。目标模式拖动平移，退点和锁定模式拖动框选。'}
      </p>
    </details>
  )
}
