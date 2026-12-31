import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Activity, Droplets, Gamepad2, HeartPulse, Keyboard, Power, RefreshCw, Settings2, X } from 'lucide-react'
import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import type { AutoPotionResourceKey, AutoPotionResourceConfig, AutoPotionState } from '@/types/autoPotion'
import type { PotionDevice } from '@/types/autoPotion'
import { controllerCodes } from '@/types/controllerCoop'

interface AutoPotionPanelProps {
  language: Language
}

function deviceName(mode: PotionDevice, language: Language): string {
  return mode === 'keyboard'
    ? uiText(language, 'Keyboard', '键盘', '鍵盤', '키보드')
    : uiText(language, 'Controller', '手柄', '手柄', '컨트롤러')
}

function defaultBinding(resource: AutoPotionResourceKey): NonNullable<AutoPotionResourceConfig['binding']> {
  return resource === 'life'
    ? { device: 'controller', code: 'dpad:left', label: '十字键左' }
    : { device: 'controller', code: 'dpad:right', label: '十字键右' }
}

export function AutoPotionPanel({ language }: AutoPotionPanelProps) {
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(language, en, zhCN, zhTW, koKR)
  const [controller, setController] = useState<'single' | 'coop' | undefined>()
  const [state, setState] = useState<AutoPotionState | null>(null)
  const [thresholds, setThresholds] = useState({ life: 60, mana: 35 })
  const [capturing, setCapturing] = useState<AutoPotionResourceKey | null>(null)
  const capturingRef = useRef<AutoPotionResourceKey | null>(null)
  const thresholdDirty = useRef({ life: false, mana: false })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  useEffect(() => {
    let active = true
    const updateController = (next: import('@/types/controllerCoop').CoopState) => {
      if (active) setController(next.enabled && next.devices.A.status === 'connected' && next.source !== undefined ? next.mode : undefined)
    }
    const unsubscribe = window.pob2ControllerCoop?.onStateChanged(updateController)
    void window.pob2ControllerCoop?.getState().then(updateController)
    void window.pob2AutoPotion?.getState().then((next) => {
      if (!active) return
      setState(next)
      setThresholds({ life: next.config.life.thresholdPercent, mana: next.config.mana.thresholdPercent })
    }).catch((error: unknown) => {
      if (active) setNotice(error instanceof Error ? error.message : String(error))
    })
    const stop = window.pob2AutoPotion?.onStateChanged((next) => {
      setState(next)
      setThresholds((current) => ({
        life: thresholdDirty.current.life ? current.life : next.config.life.thresholdPercent,
        mana: thresholdDirty.current.mana ? current.mana : next.config.mana.thresholdPercent,
      }))
    })
    return () => {
      active = false
      stop?.()
      unsubscribe?.()
      if (capturingRef.current) {
        void window.pob2Macros?.cancelCapture()
        void window.pob2ControllerCoop?.cancelCapture()
      }
    }
  }, [])

  const saveResource = async (resource: AutoPotionResourceKey, value: AutoPotionResourceConfig) => {
    if (!window.pob2AutoPotion) return false
    try {
      setState(await window.pob2AutoPotion.updateResource(resource, value))
      return true
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
      return false
    }
  }

  const toggle = async () => {
    if (!state || !window.pob2AutoPotion || busy) return
    setBusy(true)
    setNotice(null)
    try {
      setState(await window.pob2AutoPotion.setEnabled(!state.config.enabled))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const setDevice = (resource: AutoPotionResourceKey, device: PotionDevice) => {
    if (!state) return
    const current = state.config[resource]
    const binding = device === 'controller' ? defaultBinding(resource) : null
    void saveResource(resource, { ...current, binding })
  }

  const captureBinding = async (resource: AutoPotionResourceKey) => {
    if (!state || !window.pob2Macros) return
    const mode = state.config[resource].binding?.device ?? 'keyboard'
    capturingRef.current = resource
    setCapturing(resource)
    setNotice(l('Press a key or controller button...', '请按下键盘按键或手柄按键……', '請按下鍵盤按鍵或手柄按鍵……', '키보드 또는 컨트롤러 버튼을 눌러 주세요…'))
    try {
      const key = mode === 'controller' ? await window.pob2ControllerCoop?.captureTrigger('single') : undefined
      const binding = mode === 'keyboard' ? await window.pob2Macros.captureTrigger(mode)
        : key ? { device: 'controller' as const, code: controllerCodes[key], label: key } : null
      if (binding && binding.device !== 'mouse') {
        const latest = await window.pob2AutoPotion?.getState()
        if (!latest) return
        await saveResource(resource, { ...latest.config[resource], binding: { ...binding, device: binding.device } })
        setNotice(l('Binding saved', '按键已保存', '按鍵已儲存', '입력 키를 저장했습니다'))
      } else {
        setNotice(l('No input detected', '没有检测到输入', '沒有偵測到輸入', '입력이 감지되지 않았습니다'))
      }
    } catch (error) {
      setNotice(String(error))
    } finally {
      capturingRef.current = null
      setCapturing(null)
    }
  }

  const updateThresholdDraft = (resource: AutoPotionResourceKey, value: number) => {
    thresholdDirty.current[resource] = true
    setThresholds((current) => ({ ...current, [resource]: Math.max(1, Math.min(100, value)) }))
  }

  const commitThreshold = async (resource: AutoPotionResourceKey) => {
    if (!state) return
    const saved = await saveResource(resource, { ...state.config[resource], thresholdPercent: thresholds[resource] })
    if (saved) thresholdDirty.current[resource] = false
  }

  const renderResource = (resource: AutoPotionResourceKey) => {
    if (!state) return null
    const isLife = resource === 'life'
    const config = state.config[resource]
    const value = state.snapshot?.[resource]
    const Icon = isLife ? HeartPulse : Droplets
    const title = isLife ? l('Life', '生命', '生命', '생명력') : l('Mana', '魔力', '魔力', '마나')
    const inputMode = config.binding?.device ?? 'keyboard'
    return <article className={'auto-potion-resource ' + resource} key={resource}>
      <header className="auto-potion-resource-head">
        <span className="auto-potion-resource-icon"><Icon aria-hidden="true" /></span>
        <div><h3>{title}</h3><small>{value ? value.current.toLocaleString() + ' / ' + value.maximum.toLocaleString() : l('Waiting for game data', '等待游戏数据', '等待遊戲資料', '게임 데이터 대기 중')}</small></div>
        <strong className="auto-potion-resource-percent">{value ? value.percent + '%' : '—'}</strong>
      </header>
      <div className="auto-potion-resource-controls">
        <label className="auto-potion-threshold"><span>{l('Use below', '低于阈值时使用', '低於閾值時使用', '기준치 아래에서 사용')}</span><span className="auto-potion-number"><input type="number" min={1} max={100} value={thresholds[resource]} onChange={(event) => updateThresholdDraft(resource, Number(event.target.value) || 1)} onBlur={() => commitThreshold(resource)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} /><b>%</b></span></label>
        <label className="auto-potion-device"><span>{l('Input', '输入设备', '輸入裝置', '입력 장치')}</span><select value={inputMode} onChange={(event) => setDevice(resource, event.target.value as PotionDevice)}><option value="keyboard">{l('Keyboard', '键盘', '鍵盤', '키보드')}</option><option value="controller">{l('Controller', '手柄', '手柄', '컨트롤러')}</option></select></label>
        <button type="button" className="secondary-command auto-potion-binding" onClick={() => void captureBinding(resource)} disabled={capturing !== null}>
          {inputMode === 'keyboard' ? <Keyboard aria-hidden="true" /> : <Gamepad2 aria-hidden="true" />}
          <span>{capturing === resource ? l('Listening…', '正在监听……', '正在監聽……', '입력 대기 중…') : config.binding ? deviceName(inputMode, language) + ' · ' + config.binding.label : l('Set key', '设置按键', '設定按鍵', '키 설정')}</span>
          {capturing === resource && <RefreshCw className="auto-potion-spin" aria-hidden="true" />}
        </button>
      </div>
      {inputMode === 'controller' && controller !== 'single' && <div className="auto-potion-inline-hint"><Gamepad2 aria-hidden="true" />{controller === 'coop' ? l('Controller bindings pause during co-op.', '双开期间暂停手柄绑定。', '雙開期間暫停手柄綁定。', '협동 모드에서 컨트롤러 입력이 일시 중지됩니다.') : l('Connect the virtual controller to send this input to the game.', '开启单手柄后才能把此输入发送到游戏。', '連線虛擬手柄後才能將此輸入傳送到遊戲。', '가상 컨트롤러를 연결해야 게임으로 입력을 보낼 수 있습니다.')}</div>}
    </article>
  }

  const statusTone = state?.status === 'connected' ? 'ready' : state?.config.enabled ? 'waiting' : 'off'
  const statusLabel = state?.status === 'connected'
    ? l('Reading resources', '读取正常', '讀取正常', '정상적으로 읽는 중')
    : state?.config.enabled
      ? l('Waiting for game', '等待游戏', '等待遊戲', '게임 대기 중')
      : l('Disabled', '已关闭', '已關閉', '꺼짐')

  return <div className="macro-controller-toolbar-group macro-controller-toolbar-contained auto-potion-toolbar-group">
    <button type="button" className={'macro-toolbar-toggle macro-controller-toolbar-toggle auto-potion-toolbar-toggle ' + (state?.config.enabled ? 'on' : '')} onClick={() => void toggle()} disabled={!state || busy} aria-pressed={state?.config.enabled === true} aria-label={state?.config.enabled ? l('Disable auto potion', '关闭自动喝药', '關閉自動喝藥', '자동 물약 끄기') : l('Enable auto potion', '开启自动喝药', '開啟自動喝藥', '자동 물약 켜기')} title={state?.message}>
      <span className="macro-controller-toolbar-mark auto-potion-toolbar-mark"><Activity aria-hidden="true" /></span>
      <span><strong>{state?.config.enabled ? l('Auto potion enabled', '自动喝药已开启', '自動喝藥已開啟', '자동 물약 켜짐') : l('Auto potion disabled', '自动喝药已关闭', '自動喝藥已關閉', '자동 물약 꺼짐')}</strong><small>{statusLabel}</small></span>
      <span className="macro-control-switch" aria-hidden="true"><i /></span>
    </button>
    <button type="button" className="icon-command compact macro-controller-settings-button" onClick={() => setDialogOpen(true)} aria-haspopup="dialog" aria-expanded={dialogOpen} aria-label={l('Open auto potion settings', '打开自动喝药设置', '開啟自動喝藥設定', '자동 물약 설정 열기')} title={l('Auto potion settings', '自动喝药设置', '自動喝藥設定', '자동 물약 설정')}><Settings2 /></button>
    {dialogOpen && createPortal(<div className="modal-backdrop auto-potion-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDialogOpen(false) }}>
      <section className="auto-potion-dialog" role="dialog" aria-modal="true" aria-labelledby="auto-potion-dialog-title">
        <div className="auto-potion-panel">
          <header className="auto-potion-panel-head">
            <div className="auto-potion-panel-title"><span className="auto-potion-panel-icon"><Activity aria-hidden="true" /></span><div><span className="auto-potion-eyebrow">{l('RESOURCE ASSIST', '资源辅助', '資源輔助', '자원 보조')}</span><h2 id="auto-potion-dialog-title">{l('Auto potion', '自动喝药', '自動喝藥', '자동 물약')}</h2><p>{l('Read life and mana, then send the configured input below each threshold.', '读取生命和魔力，低于各自阈值时发送对应按键。', '讀取生命和魔力，低於各自閾值時傳送對應按鍵。', '생명력과 마나가 각 기준치 아래로 내려가면 설정한 입력을 보냅니다.')}</p></div></div>
            <div className="auto-potion-dialog-actions">
              <button type="button" className={'macro-controller-toggle auto-potion-dialog-toggle ' + (state?.config.enabled ? 'on' : '')} onClick={() => void toggle()} disabled={!state || busy} aria-pressed={state?.config.enabled === true}><Power aria-hidden="true" />{busy ? l('Starting…', '正在启动……', '正在啟動……', '시작 중…') : state?.config.enabled ? l('Enabled', '已开启', '已開啟', '켜짐') : l('Disabled', '已关闭', '已關閉', '꺼짐')}<span className="macro-control-switch" aria-hidden="true"><i /></span></button>
              <button type="button" className="icon-command compact" onClick={() => setDialogOpen(false)} aria-label={l('Close auto potion settings', '关闭自动喝药设置', '關閉自動喝藥設定', '자동 물약 설정 닫기')}><X /></button>
            </div>
          </header>
          <div className="auto-potion-resources">{renderResource('life')}{renderResource('mana')}</div>
          <footer className={'auto-potion-status ' + statusTone}><span className="auto-potion-status-dot" /><strong>{state ? state.message : l('Loading settings', '正在加载设置', '正在載入設定', '설정 불러오는 중')}</strong><span>{state?.snapshot ? l('Updated', '更新于', '更新於', '업데이트') + ' ' + new Date(state.snapshot.updatedAt).toLocaleTimeString() : ''}</span></footer>
          {(notice || state?.status === 'process-access' || state?.status === 'game-version') && <div className="auto-potion-notice">{notice || state?.message}</div>}
        </div>
      </section>
    </div>, document.body)}
  </div>
}
