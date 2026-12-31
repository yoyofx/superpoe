import {term} from './resultText'
import { useState, type ClipboardEvent } from 'react'
import { GitCompareArrows, Shirt, X } from 'lucide-react'
import { formatUiNumber, uiText } from '@/i18n/uiLocale'
import type { Language } from '@/i18n/translationLoader'
import type { AgentEquipmentEvidence } from '@/types/agent'
import { localizeSlotLabel } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import {
  isPobBuildClipboard,
  isPobItemClipboard,
  MAX_AGENT_BUILD_CODE_LENGTH,
  MAX_AGENT_ITEM_LENGTH,
} from './core/pobItemInput'

export function usePastedEquipment() {
  type Picked = import('./LibraryChooser').PickedItem | undefined
  const [origins, setOrigins] = useState<Picked[]>([])
  const [conflict, setConflict] = useState(false)
  const [items, setItems] = useState<string[]>([])
  const [tooLong, setTooLong] = useState(false)
  const [comparisonSlot, setComparisonSlot] = useState('')
  const [comparisonCode, setComparisonCode] = useState('')
  const [invalidCodeLength, setInvalidCodeLength] = useState(false)
  return {
    origins,
    conflict,
    addPicked(rows: NonNullable<Picked>[], slot: string) {
      if (comparisonCode || items.length + rows.length > 3) return
      setOrigins([...origins, ...rows])
      setItems([...items, ...rows.map((row) => row.raw)])
      setComparisonSlot(slot)
      setConflict(false)
    },
    itemText: items[0],
    items,
    tooLong,
    comparisonSlot,
    setComparisonSlot,
    comparisonCode,
    invalidCodeLength,
    addItem(raw: string) {
      if (comparisonCode || items.length >= 3 || raw.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(raw))
        return false
      setComparisonCode('')
      setInvalidCodeLength(false)
      setTooLong(false)
      setOrigins((prev) => [...prev, undefined])
      setItems((prev) => [...prev, raw.trim()])
      return true
    },
    restore(saved?: { origins: Picked[]; items: string[]; comparisonCode: string; comparisonSlot: string }) {
      setOrigins(saved?.origins ?? [])
      setConflict(false)
      setItems(saved?.items ?? [])
      setComparisonCode(saved?.comparisonCode ?? '')
      setComparisonSlot(saved?.comparisonSlot ?? '')
      setTooLong(false)
      setInvalidCodeLength(false)
    },
    dismissConflict() {
      setConflict(false)
    },
    dismissWarning() {
      setTooLong(false)
      setInvalidCodeLength(false)
    },
    clear() {
      setOrigins([])
      setConflict(false)
      setItems([])
      setTooLong(false)
      setComparisonSlot('')
      setComparisonCode('')
      setInvalidCodeLength(false)
    },
    removeCode() {
      setComparisonCode('')
      setInvalidCodeLength(false)
    },
    remove(index: number) {
      const next = origins.filter((_, i) => i !== index)
      setOrigins(next)
      if (!next.some(Boolean)) setComparisonSlot('')
      setItems((current) => current.filter((_, position) => position !== index))
      setTooLong(false)
    },
    paste(event: ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
      const value = event.clipboardData.getData('text/plain').trim()
      if (isPobBuildClipboard(value)) {
        event.preventDefault()
        if (items.length || comparisonCode) return setConflict(true)
        setInvalidCodeLength(value.length > MAX_AGENT_BUILD_CODE_LENGTH)
        if (value.length <= MAX_AGENT_BUILD_CODE_LENGTH) {
          setComparisonCode(value)
          setItems([])
          setComparisonSlot('')
          setTooLong(false)
        }
        return
      }
      if (!isPobItemClipboard(value)) return
      event.preventDefault()
      if (comparisonCode) return setConflict(true)
      setComparisonCode('')
      setInvalidCodeLength(false)
      const invalid = value.length > MAX_AGENT_ITEM_LENGTH || items.length >= 3
      setTooLong(invalid)
      if (!invalid) setOrigins((current) => [...current, undefined])
      if (!invalid) setItems((current) => [...current, value])
    },
  }
}

export function PastedEquipment({
  item,
  lang,
  slots = [],
}: {
  item: ReturnType<typeof usePastedEquipment>
  lang: Language
  slots?: string[]
}) {
  const remove = uiText(lang, 'Remove item', '移除装备', '移除裝備', '장비 제거')
  return (
    <>
      {item.conflict && (
        <button type="button" onClick={item.dismissConflict}>
          参考 BD 和试穿装备请分开发送。已保留原附件，点击关闭提示。
        </button>
      )}
      {item.items.map((raw, index) => (
        <div key={`${index}:${raw.slice(0, 80)}`} className="poe-agent-item-chip">
          <Shirt aria-hidden="true" />
          <details>
            <summary>
              {'ABC'[index]} · {raw.split(/\r?\n/)[1]}
              {item.origins[index] ? ' · ' + localizeSlotLabel(item.origins[index]!.slot,lang) : ''}
            </summary>
            <pre style={{ maxHeight: '18vh', overflow: 'auto', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{raw}</pre>
          </details>
          <button
            type="button"
            className="icon-command"
            onClick={() => item.remove(index)}
            aria-label={remove}
            title={remove}
          >
            <X />
          </button>
        </div>
      ))}
      {item.comparisonCode && (
        <div className="poe-agent-item-chip">
          <GitCompareArrows aria-hidden="true" />
          <span>
            {uiText(lang, 'PoB2 build to compare', '待对比的 PoB2 构筑', '待比較的 PoB2 構築', '비교할 PoB2 빌드')}
          </span>
          <button
            type="button"
            className="icon-command"
            onClick={item.removeCode}
            aria-label={uiText(lang, 'Remove build code', '移除分享码', '移除分享碼', '빌드 코드 제거')}
          >
            <X />
          </button>
        </div>
      )}
      {item.invalidCodeLength && (
        <small className="poe-agent-item-warning" role="alert">
          {uiText(
            lang,
            'This build code is too large.',
            '这份构筑分享码过长。',
            '這份構築分享碼過長。',
            '빌드 코드가 너무 깁니다.',
          )}{' '}
          <button type="button" className="secondary-command" onClick={item.dismissWarning}>
            {uiText(lang, 'Dismiss', '知道了', '知道了', '닫기')}
          </button>
        </small>
      )}
      {item.items.length > 1 && !item.origins.some(Boolean) && (
        <label className="poe-agent-comparison-slot">
          <span>{uiText(lang, 'Compare in slot', '对比槽位', '比較欄位', '비교 슬롯')}</span>
          <select
            disabled={item.origins.some(Boolean)}
            value={item.comparisonSlot}
            onChange={(event) => item.setComparisonSlot(event.target.value)}
          >
            <option value="">
              {uiText(lang, 'Select a slot', '请选择共同槽位', '請選擇共用欄位', '슬롯을 선택하세요')}
            </option>
            {slots.map((slot) => (
              <option key={slot} value={slot}>
                {localizeSlotLabel(slot, lang)}
              </option>
            ))}
          </select>
        </label>
      )}
      {item.tooLong && (
        <small className="poe-agent-item-warning" role="alert">
          {uiText(
            lang,
            'Paste up to three items, one PoB2 item at a time.',
            '最多比较三件装备，请逐件粘贴完整的 PoB2 装备文本。',
            '最多比較三件裝備，請逐件貼上完整的 PoB2 裝備文字。',
            'PoB2 장비를 한 개씩, 최대 3개까지 붙여넣으세요.',
          )}{' '}
          <button type="button" className="secondary-command" onClick={item.dismissWarning}>
            {uiText(lang, 'Dismiss', '知道了', '知道了', '닫기')}
          </button>
        </small>
      )}
    </>
  )
}

export function EquipmentEvidence({ evidence, lang }: { evidence: AgentEquipmentEvidence; lang: Language }) {
  const l = (en: string, cn: string, tw: string, ko: string) => uiText(lang, en, cn, tw, ko)
  const number = (value: number) => formatUiNumber(value, lang, { maximumFractionDigits: 1 })
  const signed = (value: number) => formatUiNumber(value, lang, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })
  const labels: Record<string, string> = {
    SkillDPS:l('Selected skill DPS','所选技能 DPS','選定技能 DPS','선택 스킬 DPS'),
    FullDPS: l('Full DPS', '完整 DPS', '完整 DPS', '전체 DPS'),
    CombinedDPS: l('Combined DPS', '综合 DPS', '綜合 DPS', '종합 DPS'),
    TotalDPS: l('Hit DPS', '击中 DPS', '擊中 DPS', '명중 DPS'),
    AverageDamage: l('Average hit', '平均击中', '平均擊中', '평균 명중'),
    TotalEHP: 'EHP',
  }
  return (
    <section className="poe-agent-result poe-agent-try-on">
      <header>
        <Shirt aria-hidden="true" />
        <strong>{evidence.itemName}</strong>
      </header>
      {evidence.slots.map((slot) => (
        <section key={slot.id} className="poe-agent-try-on-slot">
          <h3>{localizeSlotLabel(slot.id || slot.label, lang)}</h3>
          {slot.replacedItem && (
            <small>
              {l('Replaces', '替换', '替換', '교체')} {slot.replacedItem}
            </small>
          )}
          {slot.metrics.map((metric) => (
            <div key={metric.key} className="poe-agent-try-on-stat">
              <span>{labels[metric.key] ?? term(metric.key,lang)}</span>
              <strong data-change={Math.sign(metric.delta)}>
                {signed(metric.delta)}
                {metric.percent !== undefined && <> ({signed(metric.percent)}%)</>}
              </strong>
              <small>
                {number(metric.before)} → {number(metric.after)}
              </small>
            </div>
          ))}
          {!slot.metrics.some(({ key }) => key !== 'TotalEHP') && (
            <small>
              {l(
                'No comparable DPS metric.',
                '当前没有可比较的 DPS 数值。',
                '目前沒有可比較的 DPS 數值。',
                '비교 가능한 DPS 수치가 없습니다.',
              )}
            </small>
          )}
        </section>
      ))}
      {evidence.unsupportedModifiers > 0 && (
        <p className="poe-agent-item-warning">
          {l(
            `${evidence.unsupportedModifiers} modifiers were not recognized by PoB2.`,
            `有 ${evidence.unsupportedModifiers} 条词缀未被 PoB2 识别。`,
            `有 ${evidence.unsupportedModifiers} 條詞綴未被 PoB2 識別。`,
            `PoB2가 속성 ${evidence.unsupportedModifiers}개를 인식하지 못했습니다.`,
          )}
        </p>
      )}
    </section>
  )
}
