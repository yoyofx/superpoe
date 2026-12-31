import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CircleStop, Copy, Gamepad2, Plus, Radio, Save, Trash2, X } from 'lucide-react'
import { controls, maxCoopSteps, type ControllerMode, type Control, type CoopMacro, type CoopRecording, type Target } from '@/types/controllerCoop'
import { ControllerCoopConfirmDialog } from './ControllerCoopConfirmDialog'

export const targetNames: Record<Target, string> = { A: '手柄 A', B: '手柄 B', current: '当前目标', both: 'A + B' }

export type CoopMacroDraft = Omit<CoopMacro, 'trigger'> & { trigger?: Control }

interface Props {
  macro: CoopMacroDraft
  mode: ControllerMode
  switchKey?: Control
  recording?: CoopRecording
  error?: string
  onSave: (macro: CoopMacro) => Promise<boolean>
  onClose: () => void
}

export function ControllerCoopMacroEditor({ macro, mode, switchKey, recording, error, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(macro)
  const [saving, setSaving] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [listening, setListening] = useState<'trigger' | 'steps'>()
  const [captureError, setCaptureError] = useState<string>()
  const recordingSteps = listening === 'steps'
  const steps = recordingSteps && recording?.steps.length ? recording.steps : draft.steps
  const table = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (!listening) return
    const cancel = () => void window.pob2ControllerCoop?.cancelCapture().catch(console.warn)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      cancel()
    }
  }, [listening])

  useEffect(() => {
    if (recordingSteps && table.current) table.current.scrollTop = table.current.scrollHeight
  }, [recordingSteps, steps.length])

  async function record(kind: 'trigger' | 'steps') {
    const bridge = window.pob2ControllerCoop!
    if (listening) {
      await bridge.cancelCapture().catch(console.warn)
      return
    }
    setCaptureError(undefined)
    setListening(kind)
    try {
      if (kind === 'trigger') {
        const trigger = await bridge.captureTrigger(mode)
        if (trigger) setDraft(current => ({ ...current, trigger }))
      } else {
        const result = await bridge.recordSteps(mode, draft.trigger)
        if (result.steps.length) setDraft(current => ({ ...current, steps: result.steps }))
        setCaptureError(result.message)
      }
    } catch (reason) {
      setCaptureError(String(reason).replace(/^.*Error: /, ''))
    } finally {
      setListening(undefined)
    }
  }

  function close() {
    if (saving) return
    if (listening) {
      void record(listening)
      return
    }
    if (draft !== macro) setConfirmDiscard(true)
    else onClose()
  }

  function updateStep(index: number, patch: Partial<CoopMacro['steps'][number]>) {
    setDraft({ ...draft, steps: steps.map((step, i) => i === index ? { ...step, ...patch } : step) })
  }

  function addStep(index: number, step: CoopMacro['steps'][number]) {
    const next = [...steps]
    next.splice(index, 0, { ...step })
    setDraft({ ...draft, steps: next })
  }

  return <dialog ref={dialog} className="coop-macro-dialog" aria-labelledby="coop-macro-title" onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <form className="coop-macro-editor" onSubmit={async event => {
      event.preventDefault()
      if (saving || listening || !draft.name.trim() || !draft.trigger || !steps.length) return
      setSaving(true)
      if (await onSave({ ...draft, trigger: draft.trigger })) onClose()
      else setSaving(false)
    }}>
      <header className="coop-section-head">
        <Gamepad2 size={18} /><h2 id="coop-macro-title">{macro.name ? '编辑手柄宏' : '新建手柄宏'}</h2>
        <span className="coop-spacer" />
        <button type="button" aria-label="关闭宏编辑" disabled={saving} onClick={close}><X size={16} /></button>
      </header>
      <div className="coop-macro-body">
        <div className="macro-flow-top-row">
          <label className="macro-flow-step">
            <span className="macro-flow-step-head"><span className="macro-flow-step-title"><span className="macro-flow-step-no">01</span><strong>宏名称</strong></span></span>
            <input autoFocus required maxLength={128} placeholder="输入宏名称" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
          </label>
          <span className="macro-flow-arrow" aria-hidden="true"><ArrowRight /></span>
          <label className="macro-flow-step">
            <span className="macro-flow-step-head"><span className="macro-flow-step-title"><span className="macro-flow-step-no">02</span><strong>输出目标</strong></span></span>
            {mode === 'single' ? <span>当前虚拟手柄</span> : <select value={draft.target} onChange={event => setDraft({ ...draft, target: event.target.value as Target })}>
              {Object.entries(targetNames).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>}
          </label>
          <span className="macro-flow-arrow" aria-hidden="true"><ArrowRight /></span>
          <div className="macro-flow-step">
            <span className="macro-flow-step-head"><span className="macro-flow-step-title"><span className="macro-flow-step-no">03</span><strong>触发键</strong></span></span>
            <button type="button" className="coop-trigger" aria-pressed={listening === 'trigger'} disabled={saving || recordingSteps} onClick={() => void record('trigger')}>
              <Gamepad2 size={16} />
              {listening === 'trigger' ? '请按下手柄按键 · 点击取消' : draft.trigger ? draft.trigger + ' · 重新录制' : '录制触发键'}
            </button>
          </div>
        </div>
        {mode === 'single' && <div className="coop-control-group coop-execution">
          <label>执行方式 <select value={draft.execution?.mode ?? 'count'} onChange={event => setDraft({
            ...draft, execution: { mode: event.target.value as 'count' | 'continuous', count: draft.execution?.count ?? 1 },
          })}>
            <option value="count">按次执行</option><option value="continuous">持续执行</option>
          </select></label>
          {draft.execution?.mode === 'continuous' ? <span>再次按下触发键停止</span> : <label>
            <input type="number" min={1} max={10000} required aria-label="执行次数" value={draft.execution?.count ?? 1}
              onChange={event => setDraft({ ...draft, execution: { mode: 'count', count: Number(event.target.value) } })} /> 次
          </label>}
        </div>}
        {captureError && <p role="alert" className="coop-macro-warning">{captureError}</p>}
        {switchKey && draft.trigger === switchKey && <p className="coop-macro-warning">{switchKey} 已用于切换目标。请改用其他触发键，或在列表中手动开始。</p>}
        <section className="macro-flow-step" aria-labelledby="coop-sequence-title">
          <header className="macro-flow-step-head coop-sequence-head">
            <div className="macro-flow-step-title"><span className="macro-flow-step-no">04</span>
              <strong id="coop-sequence-title">操作序列</strong><small>{steps.length} 步</small>
            </div>
            <div className="coop-sequence-actions">
              <button type="button" className="coop-trigger" aria-pressed={recordingSteps} disabled={saving || listening === 'trigger'} onClick={() => void record('steps')}>
                {recordingSteps ? <CircleStop size={15} /> : <Radio size={15} />}
                {recordingSteps ? '停止录制' : steps.length ? '重新录制' : '录制步骤'}
              </button>
              <button type="button" disabled={saving || !!listening || steps.length >= maxCoopSteps} onClick={() => addStep(steps.length, { key: 'A', waitMs: 120 })}>
                <Plus size={14} />添加动作
              </button>
            </div>
          </header>
          {recordingSteps && <p className="coop-recording-status" role="status">
            {recording?.steps.length ? '已录制 ' + steps.length + ' 步 · 最近按键 ' + steps[steps.length - 1].key
              : draft.steps.length ? '请按下手柄按键，首个动作会替换原序列' : '请依次按下手柄按键'}
            <span>跳过触发键{switchKey && '和切换键'} · 每步默认等待 0.5 秒</span>
          </p>}
          {!steps.length && !recordingSteps && <p className="coop-sequence-empty">点击「录制步骤」，依次按下手柄按键。</p>}
          {steps.length > 0 && <div className="coop-steps-scroll" ref={table}>
            <table className="coop-table coop-steps-table">
              <thead><tr><th scope="col">序号</th><th scope="col">手柄按键</th><th scope="col">操作后等待</th><th scope="col">操作</th></tr></thead>
              <tbody>{steps.map((step, index) => <tr key={index}>
                <td className="macro-step-number">{String(index + 1).padStart(2, '0')}</td>
                <td><select disabled={!!listening || saving} aria-label={`第 ${index + 1} 步按键`} value={step.key} onChange={event => updateStep(index, { key: event.target.value as Control })}>
                  {controls.map(key => <option key={key} value={key}>{key}</option>)}
                </select></td>
                <td><label className="coop-wait"><input type="number" disabled={!!listening || saving} required min={0} max={60} step={0.001}
                  aria-label={`第 ${index + 1} 步操作后等待秒数`} value={Number.isNaN(step.waitMs) ? '' : step.waitMs / 1000}
                  onChange={event => updateStep(index, { waitMs: Math.round(event.target.valueAsNumber * 1000) })} />秒</label></td>
                <td><div className="coop-table-actions">
                  <button type="button" aria-label={`复制第 ${index + 1} 步`} title="复制步骤" disabled={!!listening || saving || steps.length >= maxCoopSteps} onClick={() => addStep(index + 1, step)}><Copy size={15} /></button>
                  <button type="button" aria-label={`删除第 ${index + 1} 步`} title="删除步骤" disabled={!!listening || saving} onClick={() => setDraft({ ...draft, steps: steps.filter((_, i) => i !== index) })}><Trash2 size={15} /></button>
                </div></td>
              </tr>)}</tbody>
            </table>
          </div>}
        </section>
      </div>
      <footer className="coop-actions">
        {error && <span role="alert" className="coop-macro-warning">{error}</span>}
        <button type="button" disabled={saving} onClick={close}>{listening ? '结束录制' : '取消'}</button>
        <button type="submit" className="coop-primary" disabled={saving || !!listening || !draft.trigger || !draft.name.trim() || !steps.length}><Save size={14} />保存宏</button>
      </footer>
    </form>
    {confirmDiscard && <ControllerCoopConfirmDialog title="放弃修改？" description="关闭编辑器后，未保存的手柄宏修改将丢失。"
      cancelLabel="继续编辑" confirmLabel="放弃修改" onCancel={() => setConfirmDiscard(false)} onConfirm={onClose} />}
  </dialog>
}
