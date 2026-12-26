import { useEffect, useState } from 'react'
import { Calculator, GripHorizontal, Pin, X } from 'lucide-react'

import { EquipmentDifferenceTooltip } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import { uiText } from '@/i18n/uiLocale'
import type { EquipmentCalculatorPayload } from '@/types/equipmentCalculator'
import '../referenceBrowser.css'
import './equipmentCalculator.css'

export function EquipmentCalculatorWindow() {
  const [payload, setPayload] = useState<EquipmentCalculatorPayload | null>(null)
  const [error, setError] = useState('')
  const [listening, setListening] = useState(false)
  const [opacity, setOpacity] = useState(1)
  const [changingListening, setChangingListening] = useState(false)

  useEffect(() => {
    const bridge = window.pob2EquipmentCalculator
    if (!bridge) {
      setError('装备计算器通信不可用，请重启程序。')
      return
    }

    const applyPayload = (next: EquipmentCalculatorPayload) => {
      setError('')
      setPayload(next)
    }
    const unsubscribePayload = bridge.onPayload(applyPayload)
    const unsubscribeListening = bridge.onListeningChanged(setListening)

    void Promise.allSettled([bridge.getPayload(), bridge.getListening(), bridge.getOpacity()]).then(([payloadResult, listeningResult, opacityResult]) => {
      if (payloadResult.status === 'fulfilled' && payloadResult.value) applyPayload(payloadResult.value)
      if (listeningResult.status === 'fulfilled') setListening(listeningResult.value)
      if (opacityResult.status === 'fulfilled') setOpacity(opacityResult.value)

      const failure = [payloadResult, listeningResult, opacityResult].find(result => result.status === 'rejected')
      if (failure?.status === 'rejected') {
        setError(failure.reason instanceof Error ? failure.reason.message : String(failure.reason))
      }
    })

    return () => {
      unsubscribePayload()
      unsubscribeListening()
    }
  }, [])

  const language = payload?.language || 'zh-rCN'
  const noBuild = uiText(language, 'Open a build first to calculate equipment differences.', '请先打开一个构筑，才能计算装备差异。', '請先開啟一個構築，才能計算裝備差異。', '장비 차이를 계산하려면 먼저 빌드를 여세요.')
  const close = () => void window.pob2EquipmentCalculator?.close()

  const toggleListening = async () => {
    const bridge = window.pob2EquipmentCalculator
    if (!bridge || changingListening) return

    setChangingListening(true)
    try {
      const next = await bridge.setListening(!listening)
      setListening(next)
      setError('')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setChangingListening(false)
    }
  }

  const changeOpacity = (value: number) => {
    setOpacity(value)
    void window.pob2EquipmentCalculator?.setOpacity(value).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason))
    })
  }

  return <main className="equipment-calculator-overlay-surface">
    <header className="reference-overlay-titlebar">
      <div className="reference-overlay-title">
        <GripHorizontal className="reference-overlay-grip" aria-hidden="true" />
        <span className="reference-overlay-mark" aria-hidden="true"><Calculator /></span>
        <strong>装备计算器</strong>
        <span className={`equipment-calculator-listening-status${listening ? ' active' : ''}`}>
          <i aria-hidden="true" />
          {listening ? '监听中' : '监听已关闭'}
        </span>
      </div>
      <div className="equipment-calculator-overlay-actions">
        <button
          type="button"
          className={`equipment-calculator-listen-toggle${listening ? ' active' : ''}`}
          onClick={() => void toggleListening()}
          disabled={changingListening || Boolean(error && !window.pob2EquipmentCalculator)}
          title={listening ? '关闭剪贴板监听' : '开启剪贴板监听'}
        >
          {listening ? '关闭监听' : '开启监听'}
        </button>
        <span className="reference-overlay-pinned"><Pin aria-hidden="true" />置顶</span>
        <label className="reference-overlay-opacity-control">
          <span>透明度</span>
          <input
            type="range"
            min="0.45"
            max="1"
            step="0.01"
            value={opacity}
            onChange={event => changeOpacity(Number(event.target.value))}
            aria-label="调整装备计算器透明度"
          />
          <output>{Math.round(opacity * 100)}%</output>
        </label>
        <button type="button" className="reference-overlay-close" onClick={close} title="关闭装备计算器" aria-label="关闭装备计算器"><X /></button>
      </div>
    </header>

    <section className="equipment-calculator-content">
      {error && <div className="equipment-calculator-message error" role="alert">{error}</div>}
      {!error && !payload && <div className="equipment-calculator-empty" role="status">
        <Calculator aria-hidden="true" />
        <strong>{listening ? '等待复制装备' : '装备计算器已暂停'}</strong>
        <span>{listening ? '请在游戏中悬停装备并手动按 Ctrl+C，复制成功后这里会自动更新计算。' : '点击上方“开启监听”，然后在游戏中悬停装备并手动按 Ctrl+C。'}</span>
      </div>}
      {!error && payload && (payload.context
        ? <EquipmentDifferenceTooltip
            context={payload.context}
            candidate={{ raw: payload.raw, source: 'custom' }}
            language={payload.language}
            slotOnlyTooltips={false}
            layout="summary-details"
          />
        : <div className="equipment-calculator-message">{noBuild}</div>)}
    </section>

    <footer className="equipment-calculator-overlay-footer">
      <span>{listening ? '请在游戏中手动按 Ctrl+C。检测到新的装备文本后会自动更新。' : '监听已关闭，剪贴板内容不会触发新的计算。'}</span>
    </footer>
  </main>
}
