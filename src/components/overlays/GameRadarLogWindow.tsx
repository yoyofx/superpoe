import { useEffect, useState } from 'react'
import { Copy, FileText } from 'lucide-react'
import type { GameRadarLog } from '@/types/gameRadar'
import './gameRadarLogWindow.css'

const messages: Record<string, string> = {
  started: '开始记录本次雷达连接',
  'overlays-enabled': '已开启游戏浮层',
  'overlays-disabled': '已关闭游戏浮层',
  'radar-enabled': '已开启地图雷达',
  'radar-disabled': '已关闭地图雷达',
  off: '已停止读取',
  'waiting-game': '等待游戏启动',
  'waiting-focus': '等待游戏切到前台',
  'focus-lost': '游戏已离开前台，暂停雷达绘制',
  'focus-restored': '游戏回到前台，继续检测',
  'process-detected': '已找到游戏进程',
  connecting: '正在连接游戏进程',
  'client-build': '已读取客户端文件信息',
  connected: '已连接游戏进程',
  'process-access': '无法访问游戏进程',
  'game-version': '无法识别当前游戏版本',
  'game-read': '无法读取游戏状态',
  overlay: '雷达覆盖层加载或绘制失败',
  'waiting-for-area': '等待进入游戏副本',
  'area-changed': '已检测到新区或新副本',
  'area-unavailable': '无法读取当前副本',
  'area-id-unavailable': '无法识别当前区域',
  'map-widget-unavailable': '无法识别游戏大地图控件',
  'map-visibility-unavailable': '无法读取地图可见状态',
  'world-map-open': '世界地图已打开，暂停雷达绘制',
  'map-closed': '大地图未显示，等待 Tab 大地图',
  'map-canvas-hidden': '大地图容器已显示，画布仍被识别为隐藏',
  'landmark-terrain-unavailable': '无法读取地标地形',
  'targets-loaded': '兴趣点目标列表已更新',
  'no-drawable-content': '当前副本没有可绘制目标，且轮廓已关闭',
  'player-unavailable': '无法读取当前玩家',
  'projection-unavailable': '无法获得有效的地图投影参数',
  'walkability-unavailable': '无法读取可通行地形',
  'frame-ready': '雷达已生成绘制数据',
  'route-ready': '绕障路线已生成',
  drawn: '雷达浮层已绘制',
}

const detailLabels: Record<string, string> = {
  appVersion: '程序版本', pid: '进程 ID', processName: '进程名称', bytes: '客户端字节数', modifiedAt: '客户端修改时间',
  areaId: '区域 ID', targets: '目标', playerPosition: '玩家位置可读', mapShift: '地图平移量可读',
  zoom: '缩放值', markers: '屏幕内标记', outline: '轮廓', paths: '路线',
}
const levelLabels = { INFO: '信息', WARN: '异常', ERROR: '失败' }
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

function formatDetails(data: unknown): string {
  if (!data || typeof data !== 'object') return ''
  return Object.entries(data).map(([key, value]) => {
    const text = typeof value === 'boolean' ? (value ? '是' : '否') : (value ?? '未知')
    return `${detailLabels[key] ?? key} ${text}`
  }).join(' · ')
}

export function GameRadarLogWindow() {
  const radar = window.pob2GameRadar
  const [log, setLog] = useState<GameRadarLog | null>(null)
  const entries = log?.entries
  const gameProcess = log?.process
  const [notice, setNotice] = useState('')
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    if (!radar) return
    let active = true
    let timer: number | undefined
    const refresh = async () => {
      try {
        if (document.visibilityState !== 'hidden') {
          const next = await radar.getDiagnostics()
          if (!active) return
          setLog(next)
          setUnavailable(false)
        }
      } catch {
        if (active) setUnavailable(true)
      } finally {
        if (active) timer = window.setTimeout(() => void refresh(), 1000)
      }
    }
    void refresh()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [radar])

  const copyLogs = async () => {
    try {
      await radar?.copyDiagnostics()
      setNotice('已复制日志')
    } catch {
      setNotice('复制失败，请重试')
    }
  }

  return <main className="game-radar-log">
    <header className="game-radar-log-header">
      <div>
        <h1><FileText size={19} aria-hidden="true" />地图雷达日志</h1>
        <p>{gameProcess ? <><strong>{gameProcess.name || '进程名称未知'}</strong> · PID {gameProcess.pid}</> : '等待连接游戏进程'}</p>
        <p>当前连接 · 最近 200 条</p>
      </div>
      <button type="button" onClick={() => void copyLogs()} disabled={!entries?.length}>
        <Copy size={15} aria-hidden="true" />复制日志
      </button>
    </header>
    {(!radar || unavailable) && <p className="game-radar-log-state" role="alert">暂时无法读取日志。</p>}
    {radar && !unavailable && !entries?.length && <p className="game-radar-log-state" role="status">
      {entries ? '暂无记录。开启地图雷达后，切回游戏并打开 Tab 大地图。' : '正在读取日志…'}
    </p>}
    {!!entries?.length && <ol className="game-radar-log-list" aria-label="日志记录，最新在前" tabIndex={0}>
      {entries.slice().reverse().map((entry, index) => {
        const date = new Date(entry.time)
        const details = formatDetails(entry.data)
        return <li key={`${entry.time}-${entry.event}-${entries.length - index}`} data-level={entry.level}>
          <time dateTime={entry.time} title={entry.time}>{Number.isNaN(date.getTime()) ? entry.time : timeFormat.format(date)}</time>
          <span className="game-radar-log-level">{levelLabels[entry.level]}</span>
          <div><strong>{messages[entry.event] ?? entry.event}</strong>{details && <p>{details}</p>}</div>
        </li>
      })}
    </ol>}
    <footer className="game-radar-log-footer">
      <span>{entries && `${entries.length} 条记录 · 最新在前`}</span>
      <span role="status">{notice}</span>
    </footer>
  </main>
}
