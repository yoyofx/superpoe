import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Circle, CircleAlert, CircleCheck, LoaderCircle, X } from 'lucide-react'
import type { PageProgress } from './research'

export interface Step {
  label: string
  detail?: string
  warning?: string
  page?: PageProgress
}

export function updateSteps(steps: Step[], event: {
  stage: string; pages?: PageProgress[]; files?: number; records?: number; warning?: string
}): Step[] {
  if (event.pages) {
    const next = steps.filter(step => !step.page)
    for (const page of event.pages) next.push({
      label: page.label, page, detail: page.done + page.skipped + ' / ' + page.total + ' 页',
      warning: page.skipped ? page.skipped + ' 页待重试' : undefined,
    })
    if (event.pages.every(p => p.done + p.skipped === p.total)) next.push({ label: event.stage })
    return next
  }
  const step = { label: event.stage, warning: event.warning,
    detail: event.files ? '已读取 ' + event.files + ' 个文件' :
      event.records ? event.records.toLocaleString('zh-CN') + ' 条记录' : undefined }
  return [...(steps[steps.length - 1]?.label === event.stage ? steps.slice(0, -1) : steps), step]
}

export function TaskProgress({ title, steps, busy, error, cancelled, close, retry, inlineActions }: {
  inlineActions?: boolean
  title: string; steps: Step[]; busy: boolean; error: string; cancelled: boolean
  close: () => void; retry: () => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(false)
  const pages = steps.flatMap(s => s.page ? [s.page] : [])
  const total = pages.reduce((n, p) => n + p.total, 0)
  const done = pages.reduce((n, p) => n + p.done + p.skipped, 0)
  const skipped = pages.reduce((n, p) => n + p.skipped, 0)
  const current = done < total ? steps.findIndex(s => s.page && s.page.done + s.page.skipped < s.page.total) : steps.length - 1
  useEffect(() => {
    const box = list.current
    const row = box?.children[current] as HTMLElement | undefined
    if (box && row && row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight
  }, [current, expanded])
  const status = busy ? '进行中' : error ? '失败' : cancelled ? '已取消' : skipped ? '部分完成' : steps.some(s => s.warning) ? '完成，有提示' : '已完成'
  const step = steps[current]
  return <section className="kw-task" aria-label={title}>
    <header><strong>{title}</strong><span role="status">{busy && <LoaderCircle className="kw-spin" />}{status}</span>
      <small className="kw-current">{busy || error ? [step.label, step.page?.page || step.detail].filter(Boolean).join(' · ') : ''}</small>
      {!!total && <small>已处理 {done} / {total} 页{skipped > 0 && ' · ' + skipped + ' 页待重试'}</small>}
      <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? '收起' : '详情'}<ChevronDown /></button>
      {!inlineActions && (error || cancelled) && <button onClick={retry}>重新执行</button>}
      {(!inlineActions || !busy) && <button onClick={close}>{busy ? '取消任务' : <X aria-label="关闭任务列表" />}</button>}
    </header>
    {total ? <progress aria-label="已处理页面" max={total} value={done} /> : busy && <progress aria-label="正在处理" />}
    <div className="kw-steps" hidden={!expanded} ref={list}>
      {steps.map(({ label, detail, page, warning }, i) => {
        const active = i === current
        const state = i > current ? 'waiting' : active && busy ? 'running' : active && error ? 'failed'
          : active && cancelled ? 'cancelled' : warning ? 'warning' : 'done'
        const Icon = { waiting: Circle, running: LoaderCircle, done: CircleCheck, failed: CircleAlert, cancelled: X, warning: CircleAlert }[state]
        return <div key={i} data-state={state}>
          <Icon className={state === 'running' ? 'kw-spin' : ''} />
          <b>{label}</b>
          <small title={page?.failures.join('\n')}>{active && page ? page.page : page?.failures.join('、')}</small>
          <small>{warning}</small><span>{detail}</span>
          <span>{{ waiting: '等待中', running: '进行中', done: '已完成', failed: '失败', cancelled: '已取消', warning: '有提示' }[state]}</span>
        </div>
      })}
    </div>
    {error && <p>{error}</p>}
  </section>
}
