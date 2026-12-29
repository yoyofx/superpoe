import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleStop, Gamepad2, Keyboard, ListChecks, MoreHorizontal, PauseCircle, Plus, Power, RefreshCw, Save, Settings2, ShieldCheck, Trash2, X } from 'lucide-react'
import { WorkbenchPageHeader } from '@/components/WorkbenchPageHeader'
import { MacroControllerSetup } from '@/components/MacroControllerSetup'
import { AutoPotionPanel } from '@/components/AutoPotionPanel'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import type { Language } from '@/i18n/translationLoader'
import type { MacroDefinition, MacroInputMode, MacroState, MacroStep } from '@/types/macro'

interface MacroPageProps {
  onBack: () => void
  onSettings: () => void
  onCommunity?: () => void
}

type MacroEditPanel = 'device' | 'trigger'

function newMacro(index: number): MacroDefinition {
  return {
    id: crypto.randomUUID(),
    name: '快捷操作 ' + index,
    enabled: true,
    inputMode: 'keyboard',
    trigger: null,
    execution: { mode: 'continuous', count: 1 },
    steps: [],
  }
}

function formatWait(milliseconds: number): string {
  const seconds = milliseconds / 1_000
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

function deviceLabel(mode: MacroInputMode, language: Language): string {
  return mode === 'keyboard'
    ? uiText(language, 'Keyboard', '键盘', '鍵盤', '키보드')
    : uiText(language, 'Controller', '手柄', '手柄', '컨트롤러')
}

function gameControllerTarget(status: MacroState['virtualGamepad'], language: Language): string | null {
  if (!status.connected || status.xInputIndex == null) return null
  const number = status.xInputIndex + 1
  return uiText(language, 'Select Xbox Controller #' + number + ' in game', '游戏里选择 Xbox Controller #' + number, '遊戲裡選擇 Xbox Controller #' + number, '게임에서 Xbox Controller #' + number + ' 선택')
}

export function MacroPage({ onBack, onSettings, onCommunity }: MacroPageProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const [state, setState] = useState<MacroState | null>(null)
  const [draft, setDraft] = useState<MacroDefinition | null>(null)
  const [editingPanel, setEditingPanel] = useState<MacroEditPanel | null>(null)
  const [actionMenuId, setActionMenuId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const captureRequest = useRef(0)
  const [backConfirmOpen, setBackConfirmOpen] = useState(false)
  const [controllerSetupOpen, setControllerSetupOpen] = useState(false)
  const [controllerAutoStart, setControllerAutoStart] = useState(false)

  const refresh = useCallback(async () => {
    if (!window.pob2Macros) return
    try {
      setState(await window.pob2Macros.getState())
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }, [])

  const toggleVirtualGamepad = useCallback(async (enabled: boolean): Promise<MacroState | null> => {
    if (!window.pob2Macros) return null
    const next = await window.pob2Macros.setVirtualGamepadEnabled(enabled)
    setState(next)
    return next
  }, [])

  const openControllerSetup = () => {
    setControllerSetupOpen(true)
    setControllerAutoStart(true)
  }

  const handleControllerToolbarToggle = async () => {
    if (!state) return
    if (state.virtualGamepad.enabled) {
      await toggleVirtualGamepad(false)
      return
    }
    openControllerSetup()
  }

  useEffect(() => {
    void refresh()
    const stop = window.pob2Macros?.onStateChanged((next) => {
      setState(next)
      if (next.recording?.macroId === draft?.id) {
        setDraft((current) => current && current.id === next.recording?.macroId ? { ...current, steps: next.recording.steps.map((step) => structuredClone(step)) } : current)
      }
    })
    return stop
  }, [draft?.id, refresh])

  useEffect(() => {
    const stop = window.pob2Macros?.onInputFeedback((event) => {
      setState((current) => current ? { ...current, lastInput: event } : current)
    })
    return stop
  }, [])

  useEffect(() => {
    setEditingPanel(null)
    return () => {
      captureRequest.current += 1
      void window.pob2Macros?.cancelCapture()
      void window.pob2Macros?.stopRecording()
    }
  }, [draft?.id])

  const runningIds = useMemo(() => new Set(state?.runningMacroIds || []), [state?.runningMacroIds])
  const pausedIds = useMemo(() => new Set(state?.pausedMacroIds || []), [state?.pausedMacroIds])
  const waiting = l('Waiting for the game window', '等待游戏窗口', '等待遊戲視窗', '게임 창 대기 중')
  useEffect(() => {
    if (!actionMenuId) return
    const closeMenu = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.macro-row-menu')) return
      setActionMenuId(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActionMenuId(null)
    }
    document.addEventListener('pointerdown', closeMenu)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeMenu)
      document.removeEventListener('keydown', escape)
    }
  }, [actionMenuId])
  const updateDraft = (patch: Partial<MacroDefinition>) => setDraft((current) => current ? { ...current, ...patch } : current)
  const focusNameInput = () => {
    nameInputRef.current?.focus()
  }

  const handleSave = async () => {
    if (!draft || !window.pob2Macros) return
    setBusy(true)
    try {
      setState(await window.pob2Macros.save(draft))
      setBackConfirmOpen(false)
      setDraft(null)
      setNotice(l('Saved', '已保存', '已儲存', '저장됨'))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const handleCapture = async () => {
    if (!draft || !window.pob2Macros) return
    const request = ++captureRequest.current
    setNotice(l('Listening for an input...', '正在监听输入……', '正在監聽輸入……', '입력을 기다리는 중…'))
    const trigger = await window.pob2Macros.captureTrigger(draft.inputMode)
    if (request !== captureRequest.current) return
    if (trigger) {
      setDraft((current) => current && current.id === draft.id ? { ...current, trigger } : current)
      setNotice(l('Trigger detected', '已检测到触发键', '已偵測到觸發鍵', '트리거를 감지했습니다'))
    } else {
      setNotice(l('Trigger detection timed out', '触发键检测超时', '觸發鍵偵測逾時', '트리거 감지 시간이 초과되었습니다'))
    }
  }

  const closeEditingPanel = () => {
    captureRequest.current += 1
    void window.pob2Macros?.cancelCapture()
    setEditingPanel(null)
  }

  const changeInputMode = (mode: MacroInputMode) => {
    captureRequest.current += 1
    void window.pob2Macros?.cancelCapture()
    void window.pob2Macros?.stopRecording()
    updateDraft({ inputMode: mode, trigger: null })
  }

  const handleStartRecording = async () => {
    if (!draft || !window.pob2Macros) return
    const request = ++captureRequest.current
    await window.pob2Macros.startRecording({ mode: draft.inputMode, macroId: draft.id, triggerCode: draft.trigger?.code })
    if (request !== captureRequest.current) return
    setNotice(l('Recording input steps...', '正在录制操作步骤……', '正在錄製操作步驟……', '입력 단계를 녹화하는 중…'))
  }

  const handleStopRecording = async () => {
    if (!window.pob2Macros) return
    const request = ++captureRequest.current
    const result = await window.pob2Macros.stopRecording()
    if (request !== captureRequest.current) return
    if (draft) setDraft((current) => current && current.id === draft.id ? { ...current, steps: result.steps } : current)
    setState(result.state)
    setNotice(l('Recording stopped', '录制已停止', '錄製已停止', '녹화를 중지했습니다'))
  }

  const toggleMacro = async (macro: MacroDefinition) => {
    if (!window.pob2Macros) return
    try {
      setState(await window.pob2Macros.save({ ...macro, enabled: !macro.enabled }))
      setActionMenuId(null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const startMacro = async (macro: MacroDefinition) => {
    if (!window.pob2Macros) return
    try {
      setState(await window.pob2Macros.start(macro.id))
      setActionMenuId(null)
      setNotice(null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const stopMacro = async (macro: MacroDefinition) => {
    if (!window.pob2Macros) return
    try {
      setState(await window.pob2Macros.stop(macro.id))
      setActionMenuId(null)
      setNotice(null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const deleteMacro = async (macro: MacroDefinition) => {
    if (!window.pob2Macros || !window.confirm(l('Delete this key sprite?', '删除这个按键精灵？', '刪除這個按鍵精靈？', '이 키 스프라이트를 삭제할까요?'))) return
    try {
      setState(await window.pob2Macros.delete(macro.id))
      setActionMenuId(null)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  const updateStep = (id: string, patch: Partial<MacroStep>) => setDraft((current) => current ? { ...current, steps: current.steps.map((step) => step.id === id ? { ...step, ...patch } : step) } : current)
  const duplicateStep = (step: MacroStep) => setDraft((current) => current && current.steps.length < 500 ? { ...current, steps: [...current.steps, { ...structuredClone(step), id: crypto.randomUUID() }] } : current)
  const removeStep = (id: string) => setDraft((current) => current ? { ...current, steps: current.steps.filter((step) => step.id !== id) } : current)
  const draftIsDirty = draft ? !(state?.macros ?? []).some((macro) => macro.id === draft.id && JSON.stringify(macro) === JSON.stringify(draft)) : false
  const requestBack = () => {
    if (draftIsDirty) {
      setBackConfirmOpen(true)
      return
    }
    setNotice(null)
    setDraft(null)
  }
  const discardDraftAndBack = () => {
    setBackConfirmOpen(false)
    setNotice(null)
    setDraft(null)
  }

  if (!state) {
    return <div className="macro-page"><WorkbenchPageHeader title={l('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트')} onBack={onBack} onSettings={onSettings} onCommunity={onCommunity} /><main className="macro-page-body"><div className="macro-empty-state">{l('Loading key sprites...', '正在加载按键精灵……', '正在載入按鍵精靈……', '키 스프라이트를 불러오는 중…')}</div></main></div>
  }

  if (draft) {
    const recording = state.recording?.macroId === draft.id
    const lastInput = state.lastInput
    const controllerTarget = gameControllerTarget(state.virtualGamepad, lang)
    const currentStep: 'name' | 'sequence' | null = !draft.name.trim() ? 'name' : !draft.steps.length ? 'sequence' : null
    return <div className="macro-page">
      <WorkbenchPageHeader title={l('Edit Key Sprite', '编辑按键精灵', '編輯按鍵精靈', '키 스프라이트 편집')} subtitle={draft.name} onBack={requestBack} onSettings={onSettings} onCommunity={onCommunity} />
      <main className="macro-page-body macro-editor-body macro-guided-editor">
        <div className="macro-flow-top-row">
        <section className={'macro-flow-step macro-summary-card macro-flow-name' + (currentStep === 'name' ? ' is-current' : '')} tabIndex={0} onClick={focusNameInput} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); focusNameInput() } }} aria-label={l('Edit sprite name', '编辑精灵名称', '編輯精靈名稱', '스프라이트 이름 편집')}>
          <header className="macro-flow-step-head"><div className="macro-flow-step-title"><span className="macro-flow-step-no">01</span><div><strong>{l('Sprite name', '精灵名称', '精靈名稱', '스프라이트 이름')}</strong><small>{l('Enter the name directly.', '直接填写名称。', '直接填寫名稱。', '이름을 바로 입력합니다.')}</small></div></div><span className={'macro-flow-step-state ' + (currentStep === 'name' ? 'current' : draft.name.trim() ? 'ready' : 'pending')}>{currentStep === 'name' ? l('Current', '当前步骤', '目前步驟', '현재 단계') : draft.name.trim() ? l('Ready', '已填写', '已填寫', '입력됨') : l('Required', '待填写', '待填寫', '필수')}</span></header>
          <div className="macro-inline-name-field"><input ref={nameInputRef} aria-label={l('Sprite name', '精灵名称', '精靈名稱', '스프라이트 이름')} value={draft.name} maxLength={128} onChange={(event) => updateDraft({ name: event.target.value })} /></div>
        </section>
        <span className="macro-flow-arrow" aria-hidden="true"><ArrowRight /></span>
        <section className="macro-flow-step macro-summary-card" role="button" tabIndex={0} onClick={() => setEditingPanel('device')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditingPanel('device') } }} aria-label={l('Edit input device', '编辑输入设备', '編輯輸入裝置', '입력 장치 편집')}>
          <header className="macro-flow-step-head"><div className="macro-flow-step-title"><span className="macro-flow-step-no">02</span><div><strong>{l('Input device', '输入设备', '輸入裝置', '입력 장치')}</strong><small>{l('Click the card to edit.', '点击卡片编辑。', '點擊卡片編輯。', '카드를 눌러 편집합니다.')}</small></div></div><span className="macro-flow-step-state ready">{deviceLabel(draft.inputMode, lang)}</span></header>
          <div className="macro-summary-content macro-summary-device"><span className="macro-summary-icon">{draft.inputMode === 'keyboard' ? <Keyboard /> : <Gamepad2 />}</span><div><strong>{deviceLabel(draft.inputMode, lang)}</strong><small>{draft.inputMode === 'keyboard' ? l('Keyboard input', '键盘输入', '鍵盤輸入', '키보드 입력') : l('Controller input', '手柄输入', '手柄輸入', '컨트롤러 입력')}</small></div></div>
        </section>
        <span className="macro-flow-arrow" aria-hidden="true"><ArrowRight /></span>
        <section className="macro-flow-step macro-summary-card" role="button" tabIndex={0} onClick={() => setEditingPanel('trigger')} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditingPanel('trigger') } }} aria-label={l('Edit trigger key', '编辑触发键', '編輯觸發鍵', '트리거 키 편집')}>
          <header className="macro-flow-step-head"><div className="macro-flow-step-title"><span className="macro-flow-step-no">03</span><div><strong>{l('Trigger key', '触发键', '觸發鍵', '트리거 키')}</strong><small>{l('Optional for manual starts.', '手动启动时可不设置。', '手動啟動時可不設定。', '수동 시작 시 선택 사항입니다.')}</small></div></div><span className={'macro-flow-step-state ' + (draft.trigger ? 'ready' : 'pending')}>{draft.trigger ? l('Configured', '已设置', '已設定', '설정됨') : l('Optional', '可选', '選填', '선택 사항')}</span></header>
          <div className="macro-summary-content"><strong>{draft.trigger ? deviceLabel(draft.trigger.device, lang) + ' · ' + draft.trigger.label : l('Not set', '未设置', '未設定', '설정 안 됨')}</strong><small>{draft.inputMode === 'controller' ? l('Controller trigger', '手柄触发', '手柄觸發', '컨트롤러 트리거') : l('Keyboard trigger', '键盘触发', '鍵盤觸發', '키보드 트리거')}</small></div>
        </section>
        </div>
        <span className="macro-flow-arrow macro-flow-arrow-down" aria-hidden="true"><ArrowRight /></span>
        {runningIds.has(draft.id) && <div className="macro-editor-status-row">
          <span>{pausedIds.has(draft.id) ? waiting : l('Running', '运行中', '執行中', '실행 중')}</span>
          <button type="button" className="danger-command" onClick={() => void stopMacro(draft)}><CircleStop />{l('Stop execution', '停止执行', '停止執行', '실행 중지')}</button>
        </div>}
        <section className={'macro-flow-step macro-flow-sequence' + (currentStep === 'sequence' ? ' is-current' : '')}>
          <header className="macro-flow-step-head macro-flow-sequence-head"><div className="macro-flow-step-title"><span className="macro-flow-step-no">04</span><div><strong>{l('Action sequence and execution', '操作序列与执行方式', '操作序列與執行方式', '동작 순서 및 실행 방식')}</strong><small>{draft.steps.length} {l('steps', '个步骤', '個步驟', '단계')}</small></div></div><div className="macro-sequence-header-tools"><div className="macro-execution-tabs" role="tablist" aria-label={l('Execution mode', '执行方式', '執行方式', '실행 방식')}><div role="tab" tabIndex={0} aria-selected={draft.execution.mode === 'count'} className={'macro-execution-choice ' + (draft.execution.mode === 'count' ? 'active' : '')} onClick={() => updateDraft({ execution: { ...draft.execution, mode: 'count' } })} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); updateDraft({ execution: { ...draft.execution, mode: 'count' } }) } }}><span className="macro-execution-choice-copy"><strong>{l('Run count', '按次执行', '按次執行', '횟수 실행')}</strong><small>{l('Fixed runs', '按设定次数完成', '按設定次數完成', '설정한 횟수만큼 실행')}</small></span>{draft.execution.mode === 'count' && <label className="macro-execution-count" onClick={(event) => event.stopPropagation()}><input aria-label={l('Run count', '执行次数', '執行次數', '실행 횟수')} type="number" min={1} max={10_000} value={draft.execution.count} onChange={(event) => updateDraft({ execution: { mode: 'count', count: Math.max(1, Math.min(10_000, Number(event.target.value) || 1)) } })} /><span>{l('times', '次', '次', '회')}</span></label>}</div><div role="tab" tabIndex={0} aria-selected={draft.execution.mode === 'continuous'} className={'macro-execution-choice ' + (draft.execution.mode === 'continuous' ? 'active' : '')} onClick={() => updateDraft({ execution: { ...draft.execution, mode: 'continuous' } })} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); updateDraft({ execution: { ...draft.execution, mode: 'continuous' } }) } }}><span className="macro-execution-choice-copy"><strong>{l('Continuous', '持续执行', '持續執行', '지속 실행')}</strong><small>{l('Repeat until stopped', '持续循环，直到停止', '持續循環，直到停止', '중지할 때까지 반복')}</small></span></div></div><span className={'macro-flow-step-state ' + (currentStep === 'sequence' ? 'current' : draft.steps.length ? 'ready' : 'pending')}>{currentStep === 'sequence' ? l('Current', '当前步骤', '目前步驟', '현재 단계') : draft.steps.length ? l('Ready', '已配置', '已配置', '준비됨') : l('Next', '下一步', '下一步', '다음')}</span><div className="macro-section-actions"><button type="button" className={recording ? 'danger-command' : 'secondary-command macro-guided-action'} onClick={() => void (recording ? handleStopRecording() : handleStartRecording())}>{recording ? <CircleStop /> : <RefreshCw />}<span>{recording ? l('Stop recording', '停止录制', '停止錄製', '녹화 중지') : l('Record steps', '录制步骤', '錄製步驟', '단계 녹화')}</span></button><button type="button" className="primary-command" onClick={() => void handleSave()} disabled={busy}><Save /><span>{l('Save', '保存', '儲存', '저장')}</span></button></div></div></header>
          <div className="macro-flow-step-body macro-sequence-body"><div className="macro-steps-table-wrap"><table className="macro-steps-table"><thead><tr><th>{l('No.', '序号', '序號', '번호')}</th><th>{l('Action', '操作', '操作', '동작')}</th><th>{l('Wait after action', '操作后等待', '操作後等待', '동작 후 대기')}</th><th>{l('Mode', '模式', '模式', '모드')}</th><th /></tr></thead><tbody>{draft.steps.map((step, index) => <tr key={step.id}><td><span className="macro-step-number">{String(index + 1).padStart(2, '0')}</span></td><td><span className="macro-action-device">{step.action.device === 'keyboard' ? <Keyboard /> : <Gamepad2 />}</span><strong>{deviceLabel(step.action.device, lang)} · {step.action.label}</strong></td><td><div className="macro-wait-input"><input type="number" min={0} max={60} step={0.05} value={formatWait(step.waitAfterMs)} onChange={(event) => updateStep(step.id, { waitAfterMs: Math.max(0, Math.min(60_000, Math.round((Number(event.target.value) || 0) * 1_000))) })} /><span>{l('sec', '秒', '秒', '초')}</span></div></td><td><span className="macro-click-pill">{l('Click', '点击', '點擊', '클릭')}</span></td><td><div className="macro-step-actions"><button type="button" className="icon-command compact" onClick={() => duplicateStep(step)} title={l('Duplicate step', '复制步骤', '複製步驟', '단계 복제')}><Plus /></button><button type="button" className="icon-command compact" onClick={() => removeStep(step.id)} title={l('Remove step', '删除步骤', '刪除步驟', '단계 삭제')}><Trash2 /></button></div></td></tr>)}{!draft.steps.length && <tr><td colSpan={5}><div className="macro-steps-empty"><ListChecks /><strong>{l('No actions recorded', '还没有录制操作', '還沒有錄製操作', '녹화된 동작이 없습니다')}</strong><span>{l('Start recording, then press the keyboard or controller actions you want to replay.', '开始录制，再按下希望重复执行的键盘或手柄操作。', '開始錄製，再按下希望重複執行的鍵盤或手柄操作。', '녹화를 시작한 뒤 반복할 키보드 또는 컨트롤러 동작을 입력하세요.')}</span></div></td></tr>}</tbody></table></div></div>
        </section>
      </main>
      {editingPanel && <div className="macro-edit-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditingPanel() }}>
        <section className="macro-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="macro-edit-panel-title">
          <header className="macro-edit-dialog-head"><div><span>{l('Edit step', '编辑步骤', '編輯步驟', '단계 편집')}</span><h2 id="macro-edit-panel-title">{editingPanel === 'device' ? l('Input device', '输入设备', '輸入裝置', '입력 장치') : l('Trigger key', '触发键', '觸發鍵', '트리거 키')}</h2></div><button type="button" className="icon-command" onClick={closeEditingPanel} aria-label={l('Close', '关闭', '關閉', '닫기')}><X /></button></header>
          {editingPanel === 'device' && <div className="macro-edit-dialog-body"><div className="macro-device-choice-grid">{(['keyboard', 'controller'] as const).map((mode) => <button key={mode} type="button" className={'macro-device-choice ' + (draft.inputMode === mode ? 'active' : '')} onClick={() => changeInputMode(mode)} aria-pressed={draft.inputMode === mode}>{mode === 'keyboard' ? <Keyboard /> : <Gamepad2 />}<span><strong>{deviceLabel(mode, lang)}</strong><small>{mode === 'keyboard' ? l('Keyboard input', '键盘输入', '鍵盤輸入', '키보드 입력') : l('Controller input', '手柄输入', '手柄輸入', '컨트롤러 입력')}</small></span><i>{draft.inputMode === mode ? l('Selected', '已选择', '已選擇', '선택됨') : l('Select', '选择', '選擇', '선택')}</i></button>)}</div><small className="macro-edit-dialog-hint">{l('Changing the device clears the current trigger so it can be detected again.', '更换设备后会清除当前触发键，需要重新检测。', '更換裝置後會清除目前觸發鍵，需要重新偵測。', '장치를 바꾸면 현재 트리거가 지워지고 다시 감지해야 합니다.')}</small></div>}
          {editingPanel === 'trigger' && <div className="macro-edit-dialog-body"><div className="macro-trigger-panel"><button type="button" className="secondary-command macro-trigger-command" onClick={() => void handleCapture()}>{draft.inputMode === 'keyboard' ? <Keyboard /> : <Gamepad2 />}<span>{draft.trigger ? deviceLabel(draft.trigger.device, lang) + ' · ' + draft.trigger.label : l('Press to set trigger', '点击后按下触发键', '點擊後按下觸發鍵', '눌러서 트리거 키 설정')}</span></button><div className="macro-trigger-help">{state.capture ? <small className="macro-listening-state">{l('Press a key...', '请按下按键……', '請按下按鍵……', '키를 눌러 주세요…')}</small> : <small>{draft.trigger ? l('Click to replace this trigger.', '点击可以重新设置触发键。', '點擊可以重新設定觸發鍵。', '눌러서 트리거 키를 다시 설정할 수 있습니다.') : l('Click the button, then press a keyboard key or controller button.', '点击按钮后，再按下键盘按键或手柄按钮。', '點擊按鈕後，再按下鍵盤按鍵或手柄按鈕。', '버튼을 누른 뒤 키보드 키 또는 컨트롤러 버튼을 입력합니다.')}</small>}</div></div>{draft.inputMode === 'controller' && <div className="macro-controller-guide"><Gamepad2 /><span>{l('Use the virtual controller in the game. Select the controller number shown below.', '游戏内使用虚拟手柄，并选择下面显示的控制器编号。', '遊戲內使用虛擬手柄，並選擇下面顯示的控制器編號。', '게임에서는 가상 컨트롤러를 사용하고 아래 번호를 선택합니다.')}</span></div>}<div className="macro-editor-status-row">{draft.inputMode === 'controller' && <><span className={'macro-status-pill ' + (state.virtualGamepad.connected ? 'success' : state.virtualGamepad.available ? 'pending' : 'error')}><i />{state.virtualGamepad.message}</span>{controllerTarget && <span className="macro-controller-target">{controllerTarget}</span>}</>}{lastInput && lastInput.device === draft.inputMode && <span className="macro-input-feedback"><i />{l('Detected', '已检测', '已偵測', '감지됨')} {deviceLabel(lastInput.device, lang)} · {lastInput.label}</span>}{notice && <span className="macro-notice">{notice}</span>}</div></div>}
          <footer className="macro-edit-dialog-foot"><button type="button" className="secondary-command" onClick={closeEditingPanel}>{l('Done', '完成', '完成', '완료')}</button></footer>
        </section>
      </div>}
      {backConfirmOpen && <div className="modal-backdrop macro-unsaved-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setBackConfirmOpen(false) }}>
        <section className="workflow-dialog macro-unsaved-dialog" role="dialog" aria-modal="true" aria-labelledby="macro-unsaved-title">
          <header className="dialog-header"><div><span>{l('Unsaved changes', '未保存修改', '未儲存修改', '저장되지 않은 변경')}</span><h2 id="macro-unsaved-title">{l('Save before leaving?', '离开前要保存吗？', '離開前要儲存嗎？', '나가기 전에 저장할까요?')}</h2></div><button type="button" className="icon-command" onClick={() => setBackConfirmOpen(false)} aria-label={l('Cancel', '取消', '取消', '취소')}><X /></button></header>
          <p>{l('This key sprite has changes that have not been saved yet.', '这个按键精灵还有未保存的修改。', '這個按鍵精靈還有未儲存的修改。', '이 키 스프라이트에 저장되지 않은 변경 사항이 있습니다.')}</p>
          <footer className="dialog-footer macro-unsaved-dialog-actions"><button type="button" className="secondary-command" onClick={discardDraftAndBack}>{l('Leave without saving', '直接后退', '直接後退', '저장하지 않고 나가기')}</button><button type="button" className="secondary-command" onClick={() => setBackConfirmOpen(false)}>{l('Cancel', '取消', '取消', '취소')}</button><button type="button" className="primary-command" onClick={() => void handleSave()} disabled={busy}><Save />{l('Save and leave', '保存并后退', '儲存並後退', '저장하고 나가기')}</button></footer>
        </section>
      </div>}
    </div>
  }


  const enabledCount = state.macros.filter((macro) => macro.enabled).length
  const configuredCount = state.macros.filter((macro) => macro.steps.length).length
  const controllerTarget = gameControllerTarget(state.virtualGamepad, lang)
  return <div className="macro-page">
    <WorkbenchPageHeader title={l('Key Sprites', '按键精灵', '按鍵精靈', '키 스프라이트')} subtitle={l('Input workspace', '输入工作台', '輸入工作台', '입력 작업 공간')} onBack={onBack} onSettings={onSettings} onCommunity={onCommunity} />
    <main className="macro-page-body macro-list-body">
      <section className="macro-overview macro-overview-compact">
        <div className="macro-overview-command">
          <div className="macro-overview-title"><span className="macro-overview-mark"><Keyboard aria-hidden="true" /></span><div><span className="macro-eyebrow">{l('INPUT WORKSPACE', '输入工作台', '輸入工作台', '입력 작업 공간')}</span><h1>{l('Key sprites', '按键精灵', '按鍵精靈', '키 스프라이트')}</h1><p>{l('Manage keyboard and controller actions from one workspace.', '在一个工作台中管理键盘和手柄操作。', '在一個工作台中管理鍵盤和手柄操作。', '하나의 작업 공간에서 키보드와 컨트롤러 동작을 관리합니다.')}</p></div></div>
          <button type="button" className="secondary-command macro-create-command macro-guided-action" onClick={() => setDraft(newMacro(state.macros.length + 1))}><Plus /><span>{l('New sprite', '新建精灵', '新增精靈', '새 스프라이트')}</span></button>
        </div>
        <div className="macro-overview-toolbar">
          <button type="button" className={'macro-toolbar-toggle macro-guided-control ' + (state.globalEnabled ? 'on' : '')} onClick={() => void window.pob2Macros?.setGlobalEnabled(!state.globalEnabled)} aria-pressed={state.globalEnabled}><span className="macro-control-switch" aria-hidden="true"><i /></span><span><strong>{state.globalEnabled ? l('Key sprites enabled', '按键精灵已开启', '按鍵精靈已開啟', '키 스프라이트 켜짐') : l('Key sprites disabled', '按键精灵已关闭', '按鍵精靈已關閉', '키 스프라이트 꺼짐')}</strong><small>{state.globalEnabled ? l('Global switch', '总开关', '總開關', '전체 스위치') : l('Step 1 · Enable to start', '第 1 步 · 开启后才能触发', '第 1 步 · 開啟後才能觸發', '1단계 · 켜야 실행됩니다')}</small></span><b>{state.globalEnabled ? 'ON' : 'OFF'}</b></button>
          <button type="button" className={'macro-toolbar-toggle macro-toolbar-scope ' + (state.gameOnly ? 'on' : '')} onClick={() => void window.pob2Macros?.setGameOnly(!state.gameOnly)} aria-pressed={state.gameOnly}><ShieldCheck /><span><strong>{state.gameOnly ? l('Only in game', '仅在游戏内运行', '僅在遊戲內執行', '게임에서만 실행') : l('All windows', '所有窗口运行', '所有視窗執行', '모든 창에서 실행')}</strong><small>{l('Execution scope', '运行范围', '執行範圍', '실행 범위')}</small></span><span className="macro-control-switch" aria-hidden="true"><i /></span></button>
          <span className="macro-toolbar-divider" aria-hidden="true" />
          <AutoPotionPanel language={lang} gamepadConnected={state.virtualGamepad.connected} />
          <div className="macro-controller-toolbar-group macro-controller-toolbar-contained">
            <button type="button" className={'macro-toolbar-toggle macro-controller-toolbar-toggle ' + (state.virtualGamepad.enabled ? 'on' : '')} onClick={() => void handleControllerToolbarToggle()} disabled={!state.virtualGamepad.available && state.virtualGamepad.enabled !== true} aria-pressed={state.virtualGamepad.enabled === true} aria-label={state.virtualGamepad.enabled ? l('Disable virtual controller', '关闭虚拟手柄', '關閉虛擬手柄', '가상 컨트롤러 끄기') : l('Enable virtual controller', '开启虚拟手柄', '開啟虛擬手柄', '가상 컨트롤러 켜기')}><span className="macro-controller-toolbar-mark"><Gamepad2 /></span><span><strong>{state.virtualGamepad.enabled ? l('Virtual controller enabled', '虚拟手柄已开启', '虛擬手柄已開啟', '가상 컨트롤러 켜짐') : l('Virtual controller disabled', '虚拟手柄未开启', '虛擬手柄未開啟', '가상 컨트롤러 꺼짐')}</strong><small>{controllerTarget || l('Controller connection', '手柄连接', '手柄連線', '컨트롤러 연결')}</small></span><span className="macro-control-switch" aria-hidden="true"><i /></span></button>
            <button type="button" className="icon-command compact macro-controller-settings-button" onClick={openControllerSetup} aria-haspopup="dialog" aria-expanded={controllerSetupOpen} aria-label={l('Open controller setup', '打开手柄设置', '開啟手柄設定', '컨트롤러 설정 열기')} title={l('Controller setup', '手柄设置', '手柄設定', '컨트롤러 설정')}><Settings2 /></button>
          </div>
        </div>
      </section>
      {notice && <span className="macro-notice" role="status">{notice}</span>}
      <section className="macro-list-panel">
        <header className="center-section-title macro-list-heading">
          <div className="macro-list-heading-main"><h2>{l('My key sprites', '我的按键精灵', '我的按鍵精靈', '내 키 스프라이트')}</h2><span>{state.macros.length}</span><small>{l('Click a row to edit the sprite.', '点击整行编辑按键精灵。', '點擊整行編輯按鍵精靈。', '행을 클릭해 스프라이트를 편집합니다.')}</small></div>
          <div className="macro-list-heading-actions">
            <div className="macro-toolbar-stats"><span><b>{state.macros.length}</b>{l('Sprites', '精灵', '精靈', '스프라이트')}</span><span><b>{configuredCount}</b>{l('Ready', '已配置', '已設定', '준비됨')}</span><span><b>{enabledCount}</b>{l('Enabled', '已启用', '已啟用', '활성화')}</span></div>
          </div>
        </header>
        <div className="build-table-wrap macro-table-wrap"><div className="build-table-viewport"><table className="build-table macro-build-table"><thead><tr><th>{l('Sprite', '精灵', '精靈', '스프라이트')}</th><th>{l('Trigger', '触发键', '觸發鍵', '트리거')}</th><th>{l('Device', '设备', '裝置', '장치')}</th><th>{l('Steps', '步骤', '步驟', '단계')}</th><th>{l('Execution', '执行方式', '執行方式', '실행 방식')}</th><th>{l('Status', '状态', '狀態', '상태')}</th><th>{l('Execution', '执行', '執行', '실행')}</th><th aria-label={l('Actions', '操作', '操作', '동작')} /></tr></thead><tbody>{state.macros.length === 0 ? <tr><td colSpan={8}><div className="macro-table-empty"><Keyboard /><strong>{l('No key sprites yet', '还没有按键精灵', '尚未有按鍵精靈', '키 스프라이트가 없습니다')}</strong><span>{l('Create one to record a keyboard or controller sequence.', '创建一个精灵来录制键盘或手柄操作。', '建立一個精靈來錄製鍵盤或手柄操作。', '스프라이트를 만들어 키보드 또는 컨트롤러 동작을 녹화하세요.')}</span><button type="button" className="secondary-command macro-guided-action" onClick={() => setDraft(newMacro(1))}><Plus />{l('Create sprite', '创建精灵', '建立精靈', '스프라이트 만들기')}</button></div></td></tr> : state.macros.map((macro, index) => {
          const open = () => { setActionMenuId(null); setDraft(structuredClone(macro)) }
          const needsPad = !state.virtualGamepad.connected && (macro.inputMode === 'controller' || macro.trigger?.device === 'controller' || macro.steps.some(step => step.action.device === 'controller'))
          const active = runningIds.has(macro.id)
          return <tr key={macro.id} className={'macro-table-row' + (active ? ' running' : '')} onClick={open} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open() } }} tabIndex={0} role="button" aria-label={l('Open ' + macro.name, '打开' + macro.name, '開啟' + macro.name, macro.name + ' 열기')}>
            <td className="macro-table-name"><span className={'macro-table-device-icon ' + macro.inputMode}>{macro.inputMode === 'keyboard' ? <Keyboard /> : <Gamepad2 />}</span><span><strong>{macro.name}</strong><small>{String(index + 1).padStart(2, '0')} · {macro.enabled ? l('Enabled', '已启用', '已啟用', '활성화') : l('Disabled', '已关闭', '已關閉', '비활성화')}</small></span></td>
            <td><strong className="macro-table-trigger">{macro.trigger?.label || '—'}</strong><small>{macro.trigger ? deviceLabel(macro.trigger.device, lang) : l('Not set', '未设置', '未設定', '설정 안 됨')}</small></td>
            <td><span className="macro-device-label">{macro.inputMode === 'keyboard' ? <Keyboard /> : <Gamepad2 />}{deviceLabel(macro.inputMode, lang)}</span></td>
            <td><strong>{macro.steps.length}</strong><small>{l('steps', '个步骤', '個步驟', '단계')}</small></td>
            <td><span className="macro-execution-label">{macro.execution.mode === 'continuous' ? l('Continuous', '持续执行', '持續執行', '지속 실행') : macro.execution.count + ' ' + l('runs', '次执行', '次執行', '회 실행')}</span></td>
            <td>{(() => {
              const closed = !state.globalEnabled || !macro.enabled
              const paused = !closed && pausedIds.has(macro.id)
              const running = !closed && runningIds.has(macro.id) && !paused
              const configured = macro.steps.length > 0
              const statusClass = closed ? 'closed' : paused ? 'paused' : running ? 'running' : configured ? 'ready' : 'warning'
              const statusLabel = closed
                ? l('Disabled', '已关闭', '已關閉', '꺼짐')
                : paused
                  ? l('Paused', '暂停中', '暫停中', '일시정지')
                  : running
                    ? l('Triggered', '触发中', '觸發中', '실행 중')
                    : configured
                      ? macro.trigger ? l('Ready', '已配置', '已配置', '준비됨') : l('Manual', '手动启动', '手動啟動', '수동 시작')
                      : l('Setup needed', '待配置', '待配置', '설정 필요')
              const icon = closed ? <Power aria-hidden="true" /> : paused ? <PauseCircle aria-hidden="true" /> : running ? <CircleStop aria-hidden="true" /> : configured ? <CheckCircle2 aria-hidden="true" /> : <Settings2 aria-hidden="true" />
              const statusHint = paused ? waiting : ''
              const statusTitle = paused ? l('Paused because the game is not focused. It will continue when you return to the game window.', '游戏窗口失去焦点，当前执行已暂停。回到游戏窗口后会自动继续。', '遊戲視窗失去焦點，目前執行已暫停。回到遊戲視窗後會自動繼續。', '게임 창이 포커스를 잃어 실행이 일시정지되었습니다. 게임 창으로 돌아가면 계속 실행됩니다.') : statusLabel
              return <span className={'macro-table-status ' + statusClass} title={statusTitle}>{icon}<span><strong>{statusLabel}</strong>{statusHint && <small>{statusHint}</small>}</span></span>
            })()}</td>
            <td className="macro-table-run-actions" title={!active && needsPad ? l('Connect the virtual controller first.', '请先连接虚拟手柄。', '請先連線虛擬手柄。', '먼저 가상 컨트롤러를 연결하세요.') : undefined}>
              <button type="button" className={'macro-run-button ' + (active ? 'stop' : 'start')}
                disabled={!active && (!state.globalEnabled || !macro.enabled || !macro.steps.length || needsPad || !!state.capture || !!state.recording)}
                onClick={(event) => { event.stopPropagation(); void (active ? stopMacro(macro) : startMacro(macro)) }}>
                <span className="macro-run-button-icon">{active ? <CircleStop /> : <Power />}</span>{active ? l('Stop', '停止', '停止', '중지') : l('Start', '开始', '開始', '시작')}
              </button>
            </td>
            <td className="macro-table-actions"><div className={'macro-row-menu' + (actionMenuId === macro.id ? ' open' : '')}><button type="button" className="icon-command compact macro-row-menu-trigger" onClick={(event) => { event.stopPropagation(); setActionMenuId(current => current === macro.id ? null : macro.id) }} aria-label={l('More actions', '更多操作', '更多操作', '추가 작업')} aria-expanded={actionMenuId === macro.id} title={l('More actions', '更多操作', '更多操作', '추가 작업')}><MoreHorizontal /></button>{actionMenuId === macro.id && <div className="macro-row-menu-popover" role="menu" onClick={(event) => event.stopPropagation()}>{runningIds.has(macro.id) && <button type="button" role="menuitem" className="macro-row-menu-item danger" onClick={() => void stopMacro(macro)}><CircleStop />{l('Stop execution', '停止执行', '停止執行', '실행 중지')}</button>}<button type="button" role="menuitem" className="macro-row-menu-item" onClick={() => void toggleMacro(macro)}><span className={'macro-row-menu-state ' + (macro.enabled ? 'on' : '')}><i /></span>{macro.enabled ? l('Disable sprite', '禁用精灵', '禁用精靈', '스프라이트 비활성화') : l('Enable sprite', '启用精灵', '啟用精靈', '스프라이트 켜기')}</button><button type="button" role="menuitem" className="macro-row-menu-item danger" onClick={() => void deleteMacro(macro)}><Trash2 />{l('Delete sprite', '删除精灵', '刪除精靈', '스프라이트 삭제')}</button></div>}</div></td>
          </tr>
        })}</tbody></table></div></div>
      </section>
      {controllerSetupOpen && <div className="modal-backdrop macro-controller-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setControllerSetupOpen(false); setControllerAutoStart(false) } }}>
        <section className="macro-controller-dialog" role="dialog" aria-modal="true" aria-labelledby="macro-controller-dialog-title">
          <MacroControllerSetup language={lang} status={state.virtualGamepad} onToggle={toggleVirtualGamepad} onInstallDriver={() => window.pob2Macros?.installVirtualGamepadDriver() ?? Promise.resolve()} autoStart={controllerAutoStart} onClose={() => { setControllerSetupOpen(false); setControllerAutoStart(false) }} />
        </section>
      </div>}
    </main>
  </div>
}
