import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Activity, Droplets, Gamepad2, HeartPulse, Keyboard, Power, RefreshCw, Settings2, X } from 'lucide-react'
import type { Language } from '@/i18n/translationLoader'
import { createUiTranslator } from '@/i18n/uiLocale'
import { desktopMessages } from '@/i18n/desktop'
import { defaultPotionBinding, inputLabel, potionStatusText } from '@/i18n/inputLabels'
import type { AutoPotionResourceKey, AutoPotionResourceConfig, AutoPotionState } from '@/types/autoPotion'
import type { MacroInputMode } from '@/types/macro'

interface AutoPotionPanelProps {
  language: Language
  gamepadConnected: boolean
}

export function AutoPotionPanel({ language, gamepadConnected }: AutoPotionPanelProps) {
  const l = createUiTranslator(desktopMessages, () => language)
  const [state, setState] = useState<AutoPotionState | null>(null)
  const [thresholds, setThresholds] = useState({ life: 60, mana: 35 })
  const [capturing, setCapturing] = useState<AutoPotionResourceKey | null>(null)
  const capturingRef = useRef<object | null>(null)
  const thresholdDirty = useRef({ life: false, mana: false })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  useEffect(() => {
    let active = true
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
      if (capturingRef.current) void window.pob2Macros?.cancelCapture()
      capturingRef.current = null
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

  const setDevice = (resource: AutoPotionResourceKey, device: MacroInputMode) => {
    if (!state) return
    const current = state.config[resource]
    const binding = device === 'controller' ? defaultPotionBinding(resource) : null
    void saveResource(resource, { ...current, thresholdPercent: thresholds[resource], binding })
  }

  const closeDialog = () => {
    if (capturingRef.current) void window.pob2Macros?.cancelCapture()
    capturingRef.current = null
    setCapturing(null)
    setNotice(null)
    setDialogOpen(false)
  }

  const captureBinding = async (resource: AutoPotionResourceKey) => {
    if (!state || !window.pob2Macros) return
    const mode = state.config[resource].binding?.device ?? 'keyboard'
    const request = {}
    capturingRef.current = request
    setCapturing(resource)
    setNotice(l('input.capturePrompt'))
    try {
      const binding = await window.pob2Macros.captureTrigger(mode)
      if (capturingRef.current !== request) return
      if (binding) {
        const latest = await window.pob2AutoPotion?.getState()
        if (!latest || capturingRef.current !== request) return
        if (!await saveResource(resource, { ...latest.config[resource], binding }) || capturingRef.current !== request) return
        setNotice(l('input.bindingSaved'))
      } else {
        setNotice(l('input.noInputDetected'))
      }
    } catch (error) {
      if (capturingRef.current === request) setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      if (capturingRef.current === request) {
        capturingRef.current = null
        setCapturing(null)
      }
    }
  }

  const updateThresholdDraft = (resource: AutoPotionResourceKey, value: number) => {
    thresholdDirty.current[resource] = true
    setThresholds((current) => ({ ...current, [resource]: Math.max(1, Math.min(100, value)) }))
  }

  const commitThreshold = async (resource: AutoPotionResourceKey) => {
    if (!state || !thresholdDirty.current[resource]) return
    const saved = await saveResource(resource, { ...state.config[resource], thresholdPercent: thresholds[resource] })
    if (saved) thresholdDirty.current[resource] = false
  }

  const renderResource = (resource: AutoPotionResourceKey) => {
    if (!state) return null
    const isLife = resource === 'life'
    const config = state.config[resource]
    const value = state.snapshot?.[resource]
    const Icon = isLife ? HeartPulse : Droplets
    const title = isLife ? l('stats.life') : l('stats.mana')
    const inputMode = config.binding?.device ?? 'keyboard'
    return <article className={'auto-potion-resource ' + resource} key={resource}>
      <header className="auto-potion-resource-head">
        <span className="auto-potion-resource-icon"><Icon aria-hidden="true" /></span>
        <div><h3>{title}</h3><small>{value ? value.current.toLocaleString() + ' / ' + value.maximum.toLocaleString() : l('input.waitingForGameData')}</small></div>
        <strong className="auto-potion-resource-percent">{value ? value.percent + '%' : '—'}</strong>
      </header>
      <div className="auto-potion-resource-controls">
        <label className="auto-potion-threshold"><span>{l('input.useBelow')}</span><span className="auto-potion-number"><input type="number" min={1} max={100} value={thresholds[resource]} onChange={(event) => updateThresholdDraft(resource, Number(event.target.value) || 1)} onBlur={() => commitThreshold(resource)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} /><b>%</b></span></label>
        <label className="auto-potion-device"><span>{l('input.input')}</span><select disabled={capturing !== null} value={inputMode} onChange={(event) => setDevice(resource, event.target.value as MacroInputMode)}><option value="keyboard">{l('input.keyboard')}</option><option value="controller">{l('input.controller')}</option></select></label>
        <button type="button" className="secondary-command auto-potion-binding" onClick={() => void captureBinding(resource)} disabled={capturing !== null}>
          {inputMode === 'keyboard' ? <Keyboard aria-hidden="true" /> : <Gamepad2 aria-hidden="true" />}
          <span>{capturing === resource ? l('input.listeningProgress') : config.binding ? l(inputMode === 'keyboard' ? 'input.keyboard' : 'input.controller') + ' · ' + inputLabel(l, config.binding) : l('input.setKey')}</span>
          {capturing === resource && <RefreshCw className="auto-potion-spin" aria-hidden="true" />}
        </button>
      </div>
      {inputMode === 'controller' && !gamepadConnected && <div className="auto-potion-inline-hint"><Gamepad2 aria-hidden="true" />{l('input.connectTheVirtualControllerToSendThisInputTo')}</div>}
    </article>
  }

  const statusMessage = state ? potionStatusText(l, state) : undefined
  const statusTone = state?.status === 'connected' ? 'ready' : state?.config.enabled ? 'waiting' : 'off'
  const statusLabel = state?.status === 'connected'
    ? l('input.readingResources')
    : state?.config.enabled
      ? l('input.waitingForGame')
      : l('input.disabled')

  return <div className="macro-controller-toolbar-group macro-controller-toolbar-contained auto-potion-toolbar-group">
    <button type="button" className={'macro-toolbar-toggle macro-controller-toolbar-toggle auto-potion-toolbar-toggle ' + (state?.config.enabled ? 'on' : '')} onClick={() => void toggle()} disabled={!state || busy} aria-pressed={state?.config.enabled === true} aria-label={state?.config.enabled ? l('input.disableAutoPotion') : l('input.enableAutoPotion')} title={statusMessage}>
      <span className="macro-controller-toolbar-mark auto-potion-toolbar-mark"><Activity aria-hidden="true" /></span>
      <span><strong>{state?.config.enabled ? l('input.autoPotionEnabled') : l('input.autoPotionDisabled')}</strong><small>{statusLabel}</small></span>
      <span className="macro-control-switch" aria-hidden="true"><i /></span>
    </button>
    <button type="button" className="icon-command compact macro-controller-settings-button" onClick={() => setDialogOpen(true)} aria-haspopup="dialog" aria-expanded={dialogOpen} aria-label={l('input.openAutoPotionSettings')} title={l('input.autoPotionSettings')}><Settings2 /></button>
    {dialogOpen && createPortal(<div className="modal-backdrop auto-potion-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDialog() }}>
      <section className="auto-potion-dialog" role="dialog" aria-modal="true" aria-labelledby="auto-potion-dialog-title">
        <div className="auto-potion-panel">
          <header className="auto-potion-panel-head">
            <div className="auto-potion-panel-title"><span className="auto-potion-panel-icon"><Activity aria-hidden="true" /></span><div><span className="auto-potion-eyebrow">{l('input.resourceAssist')}</span><h2 id="auto-potion-dialog-title">{l('input.autoPotion')}</h2><p>{l('input.readLifeAndManaThenSendTheConfiguredInput')}</p></div></div>
            <div className="auto-potion-dialog-actions">
              <button type="button" className={'macro-controller-toggle auto-potion-dialog-toggle ' + (state?.config.enabled ? 'on' : '')} onClick={() => void toggle()} disabled={!state || busy} aria-pressed={state?.config.enabled === true}><Power aria-hidden="true" />{busy ? l('input.startingProgress') : state?.config.enabled ? l('input.enabled') : l('input.disabled')}<span className="macro-control-switch" aria-hidden="true"><i /></span></button>
              <button type="button" className="icon-command compact" onClick={closeDialog} aria-label={l('input.closeAutoPotionSettings')}><X /></button>
            </div>
          </header>
          <div className="auto-potion-resources">{renderResource('life')}{renderResource('mana')}</div>
          <footer className={'auto-potion-status ' + statusTone}><span className="auto-potion-status-dot" /><strong>{statusMessage ?? l('input.loadingSettings')}</strong><span>{state?.snapshot ? l('input.updated') + ' ' + new Date(state.snapshot.updatedAt).toLocaleTimeString() : ''}</span></footer>
          {(notice || state?.status === 'process-access' || state?.status === 'game-version') && <div className="auto-potion-notice">{notice || statusMessage}</div>}
        </div>
      </section>
    </div>, document.body)}
  </div>
}
