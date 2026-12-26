import { useEffect, useState } from 'react'
import { Activity, Info, LoaderCircle, Minus, Plus, TriangleAlert } from 'lucide-react'
import { requestEquipmentDifference } from '@/equipmentDifference'
import type {
  BuildContextSnapshot,
  EquipmentDiffStat,
  EquipmentDifferenceResult,
  EquipmentDifferenceCandidateSource,
  EquipmentDifferenceRequest,
  EquipmentSlotDiff,
} from '@/equipmentDifference'
import type { EquipmentItem } from '@/types/equipment'
import { translateEquipmentItemName } from '@/components/equipment/EquipmentItemInspector'
import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import { formatStat, localizeDifferenceError, localizeSlotLabel, summaryStatsForGroup } from '../display'
export { localizeSlotLabel } from '../display'

interface EquipmentDifferenceTooltipProps {
  context: BuildContextSnapshot | null
  item?: EquipmentItem
  candidate?: {
    raw: string
    buildItemId?: string
    source?: EquipmentDifferenceCandidateSource
    runeBehavior?: 'copy-current' | 'keep' | 'remove'
    anointBehavior?: 'copy-current' | 'keep' | 'remove'
  }
  language: Language
  sourceSlotName?: string
  slotOnlyTooltips?: boolean
  layout?: 'default' | 'summary-details'
}

function operationLabel(group: EquipmentSlotDiff, language: Language): string {
  const slot = localizeSlotLabel(group.slotLabel || group.slotName, language)
  if (group.operation === 'remove') {
    return uiText(language, 'Removing this item from ' + slot + ' will give you:', '从' + slot + '移除该装备后会获得：', '從' + slot + '移除該裝備後會獲得：', '이 아이템을 ' + slot + '에서 제거하면:')
  }
  if (group.operation === 'toggle-on') {
    return uiText(language, 'Activating this item will give you:', '启用该装备后会获得：', '啟用該裝備後會獲得：', '이 아이템을 활성화하면:')
  }
  if (group.operation === 'toggle-off') {
    return uiText(language, 'Deactivating this item will give you:', '停用该装备后会获得：', '停用該裝備後會獲得：', '이 아이템을 비활성화하면:')
  }
  const replacedItem = group.replacedItemName ? translateEquipmentItemName(group.replacedItemName, 'RARE', language) : ''
  const replaced = replacedItem ? ' (replacing ' + replacedItem + ')' : ''
  const replacedZh = replacedItem ? '（替换 ' + replacedItem + '）' : ''
  const replacedTw = replacedItem ? '（替換 ' + replacedItem + '）' : ''
  return uiText(language, 'Equipping this item in ' + slot + ' will give you:' + replaced, '装备到' + slot + '后会获得：' + replacedZh, '裝備到' + slot + '後會獲得：' + replacedTw, slot + '에 장착하면:' + replaced)
}

function DifferenceStatRow({ stat, index, language, summary = false, labelOverride }: { stat: EquipmentDiffStat; index: number; language: Language; summary?: boolean; labelOverride?: string }) {
  const summaryLabel = labelOverride || (stat.key === 'TotalEHP'
    ? uiText(language, 'Total EHP', '最终总和EHP', '最終總和EHP', '최종 EHP')
    : undefined)
  return <p key={stat.actor + '-' + stat.key + '-' + index} className={'equipment-difference-stat' + (summary ? ' summary' : '') + ' ' + stat.color}>
    {stat.positive ? <Plus aria-hidden="true" /> : <Minus aria-hidden="true" />}
    <span>{formatStat(stat, language, summaryLabel)}</span>
  </p>
}

function DifferenceGroup({ group, language, showSummary = true }: { group: EquipmentSlotDiff; language: Language; showSummary?: boolean }) {
  const summaryStats = group.changedStats.filter((stat) => stat.key === 'FullDPS' || stat.key === 'TotalEHP')
  const detailStats = group.changedStats.filter((stat) => stat.key !== 'FullDPS' && stat.key !== 'TotalEHP')
  return (
    <section className="equipment-difference-group">
      <h4>{operationLabel(group, language)}</h4>
      {detailStats.length > 0 && <div className="equipment-difference-stats">{detailStats.map((stat, index) => <DifferenceStatRow key={stat.actor + '-' + stat.key + '-' + index} stat={stat} index={index} language={language} />)}</div>}
      {showSummary && summaryStats.length > 0 && <div className="equipment-difference-summary">{summaryStats.map((stat, index) => <DifferenceStatRow key={stat.actor + '-' + stat.key + '-' + index} stat={stat} index={index} language={language} summary />)}</div>}
    </section>
  )
}

function DifferenceSummaryCard({ group, language }: { group: EquipmentSlotDiff; language: Language }) {
  const summaryStats = summaryStatsForGroup(group)
  if (summaryStats.length === 0) return null
  const slot = localizeSlotLabel(group.slotLabel || group.slotName, language)
  return <article className="equipment-difference-summary-card">
    <header>
      <strong>{slot}</strong>
    </header>
    <div className="equipment-difference-summary-values">
      {summaryStats.map((stat, index) => <DifferenceStatRow
        key={stat.actor + '-' + stat.key + '-' + index}
        stat={stat}
        index={index}
        language={language}
        summary
        labelOverride={stat.key === 'FullDPS' || stat.key === 'CombinedDPS' ? 'DPS' : stat.key === 'TotalEHP' ? 'EHP' : undefined}
      />)}
    </div>
  </article>
}

export function EquipmentDifferenceTooltip({
  context,
  item,
  candidate,
  language,
  sourceSlotName,
  slotOnlyTooltips = true,
  layout = 'default',
}: EquipmentDifferenceTooltipProps) {
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle')
  const [result, setResult] = useState<EquipmentDifferenceResult | null>(null)
  const candidateRaw = candidate?.raw || item?.raw || ''
  const candidateBuildItemId = candidate?.buildItemId || item?.id
  const candidateSource = candidate?.source || 'equipment-slot'
  const candidateRuneBehavior = candidate?.runeBehavior
  const candidateAnointBehavior = candidate?.anointBehavior
  // Find Better ranks a market listing for the requested source slot. Keep
  // its detail panel on that same slot even if the caller uses the generic
  // multi-slot default, otherwise another valid weapon slot can show a
  // different DPS/EHP result from the card metrics.
  const effectiveSlotOnlyTooltips = candidateSource === 'market-listing' && Boolean(sourceSlotName)
    ? true
    : slotOnlyTooltips

  useEffect(() => {
    let disposed = false
    if (!context || !candidateRaw) {
      setState('idle')
      setResult(null)
      return
    }
    setState('loading')
    setResult(null)
    const timer = window.setTimeout(() => {
      const request: EquipmentDifferenceRequest = {
        context,
        candidate: {
          raw: candidateRaw,
          ...(candidateBuildItemId ? { buildItemId: candidateBuildItemId } : {}),
          source: candidateSource,
          ...(candidateRuneBehavior ? { runeBehavior: candidateRuneBehavior } : {}),
          ...(candidateAnointBehavior ? { anointBehavior: candidateAnointBehavior } : {}),
        },
        sourceSlotName,
        slotOnlyTooltips: effectiveSlotOnlyTooltips,
      }
      void requestEquipmentDifference(request).then((nextResult) => {
        if (disposed) return
        setResult(nextResult)
        const hasDisplayedStats = nextResult.groups?.some((group) => group.changedStats.length > 0) === true
        setState(nextResult.success && hasDisplayedStats ? 'ready' : nextResult.success ? 'empty' : 'error')
      }).catch((error: unknown) => {
        if (disposed) return
        setResult({
          success: false,
          error: {
            code: 'calculation-failed',
            message: error instanceof Error ? error.message : String(error),
          },
        })
        setState('error')
      })
    }, 180)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [candidateAnointBehavior, candidateBuildItemId, candidateRaw, candidateRuneBehavior, candidateSource, context, effectiveSlotOnlyTooltips, sourceSlotName])

  if (state === 'idle') return null
  const title = uiText(language, 'Equipment Difference', '装备差异', '裝備差異', '장비 차이')
  const dpsHint = uiText(
    language,
    'DPS differences use the current main skill group. To compare another skill, set its group as the main skill on the Skills page, then reopen this item.',
    'DPS 差异按当前主技能组计算。要比较其他技能，请先在“技能”页面将对应技能组设为主技能，再重新打开装备详情。',
    'DPS 差異按目前主技能組計算。要比較其他技能，請先在「技能」頁面將對應技能組設為主技能，再重新開啟裝備詳情。',
    'DPS 차이는 현재 주 스킬 그룹을 기준으로 계산됩니다. 다른 스킬을 비교하려면 스킬 페이지에서 해당 그룹을 주 스킬로 설정한 뒤 장비 상세를 다시 여세요.',
  )
  const hasDpsDifference = result?.groups?.some((group) => group.changedStats.some((stat) => stat.key === 'FullDPS')) === true
  const groups = result?.groups || []
  const summaryGroups = groups.filter((group) => summaryStatsForGroup(group).length > 0)
  const detailGroups = groups.filter((group) => group.changedStats.some((stat) => stat.key !== 'FullDPS' && stat.key !== 'TotalEHP'))
  return (
    <section className={'equipment-difference-panel' + (layout === 'summary-details' ? ' equipment-difference-panel-summary-details' : '')} aria-label={title}>
      <div className="equipment-difference-title">
        <Activity aria-hidden="true" />
        <span>{title}</span>
        <span className="equipment-difference-help" tabIndex={0} title={dpsHint} aria-label={dpsHint}>
          <Info aria-hidden="true" />
        </span>
      </div>
      {state === 'loading' && <div className="equipment-difference-state"><LoaderCircle className="spin" aria-hidden="true" />{uiText(language, 'Calculating...', '正在计算...', '正在計算...', '계산 중...')}</div>}
      {state === 'error' && <div className="equipment-difference-state error"><TriangleAlert aria-hidden="true" />{result ? localizeDifferenceError(result, language) : uiText(language, 'Comparison failed', '差异计算失败', '差異計算失敗', '비교 실패')}</div>}
      {state === 'empty' && <div className="equipment-difference-state">{uiText(language, 'No displayed differences', '没有可显示的差异', '沒有可顯示的差異', '표시할 차이가 없습니다')}</div>}
      {state === 'ready' && layout === 'summary-details' && <>
        <section className="equipment-difference-summary-section" aria-label={uiText(language, 'Summary', '汇总', '彙總', '요약')}>
          <div className="equipment-difference-section-heading">
            <strong>{uiText(language, 'Summary', '汇总', '彙總', '요약')}</strong>
          </div>
          {summaryGroups.length > 0
            ? <div className="equipment-difference-summary-grid">{summaryGroups.map((group) => <DifferenceSummaryCard key={group.slotName + '-' + group.operation} group={group} language={language} />)}</div>
            : <div className="equipment-difference-section-empty">{uiText(language, 'No summary values are available.', '暂无可显示的汇总数据。', '暫無可顯示的彙總資料。', '표시할 요약 값이 없습니다.')}</div>}
        </section>
        <section className="equipment-difference-details-section" aria-label={uiText(language, 'Details', '明细', '明細', '세부 정보')}>
          <div className="equipment-difference-section-heading">
            <strong>{uiText(language, 'Details', '明细', '明細', '세부 정보')}</strong>
          </div>
          {detailGroups.length > 0
            ? detailGroups.map((group) => <DifferenceGroup key={group.slotName + '-' + group.operation} group={group} language={language} showSummary={false} />)
            : <div className="equipment-difference-section-empty">{uiText(language, 'No detailed changes are available.', '暂无可显示的明细变化。', '暫無可顯示的明細變化。', '표시할 세부 변경 사항이 없습니다.')}</div>}
        </section>
      </>}
      {state === 'ready' && layout !== 'summary-details' && result?.groups?.map((group) => <DifferenceGroup key={group.slotName + '-' + group.operation} group={group} language={language} />)}
      {state === 'ready' && !hasDpsDifference && <div className="equipment-difference-hint"><Info aria-hidden="true" /><span>{dpsHint}</span></div>}
      {state === 'empty' && <div className="equipment-difference-hint"><Info aria-hidden="true" /><span>{dpsHint}</span></div>}
    </section>
  )
}
