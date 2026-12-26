import type { EquipmentDiffStat, EquipmentDifferenceResult, EquipmentSlotDiff } from './types'
import { translateCalculationLabel } from '@/i18n/calculationTranslations'
import { translateGameText, type Language } from '@/i18n/translationLoader'
import { formatUiNumber, uiText } from '@/i18n/uiLocale'

const SLOT_LABELS: Record<string, readonly [string, string, string, string]> = {
  'Weapon 1': ['Main Hand', '主手', '主手', '주 무기'],
  'Weapon 2': ['Off Hand', '副手', '副手', '보조 무기'],
  'Weapon 1 Swap': ['Main Hand', '主手', '主手', '주 무기'],
  'Weapon 2 Swap': ['Off Hand', '副手', '副手', '보조 무기'],
  Helmet: ['Helmet', '头盔', '頭盔', '투구'],
  Gloves: ['Gloves', '手套', '手套', '장갑'],
  'Body Armour': ['Body Armour', '胸甲', '胸甲', '갑옷'],
  Boots: ['Boots', '鞋子', '鞋子', '장화'],
  'Ring 1': ['Ring 1', '戒指 1', '戒指 1', '반지 1'],
  'Ring 2': ['Ring 2', '戒指 2', '戒指 2', '반지 2'],
  'Ring 3': ['Ring 3', '戒指 3', '戒指 3', '반지 3'],
  Amulet: ['Amulet', '项链', '項鍊', '목걸이'],
  Belt: ['Belt', '腰带', '腰帶', '허리띠'],
  'Charm 1': ['Charm 1', '护符 1', '護符 1', '부적 1'],
  'Charm 2': ['Charm 2', '护符 2', '護符 2', '부적 2'],
  'Charm 3': ['Charm 3', '护符 3', '護符 3', '부적 3'],
  'Flask 1': ['Life Flask', '生命药剂', '生命藥劑', '생명력 플라스크'],
  'Flask 2': ['Mana Flask', '魔力药剂', '魔力藥劑', '마나 플라스크'],
}

export function localizeSlotLabel(value: string, language: Language): string {
  const normalized = value.trim()
  const direct = SLOT_LABELS[normalized]
  if (direct) return uiText(language, ...direct)
  return translateGameText(normalized, language)
}

function formatNumber(value: number, format: string | undefined, language: Language): string {
  // Match PoB2's compact comparison formatting, including units and signs.
  const normalizedFormat = (format || '.1f').replace(/^[+ -]/, '')
  const decimals = normalizedFormat.match(/\.(\d+)f/)?.[1]
  const precision = decimals ? Number(decimals) : normalizedFormat.includes('d') ? 0 : 1
  const suffix = normalizedFormat
    .replace(/d|f|\.\d+f/, '')
    .replace(/%%/g, '%')
  const normalized = Number.isFinite(value) ? value : 0
  const sign = normalized >= 0 ? '+' : '-'
  return sign + formatUiNumber(Math.abs(normalized), language, {
    minimumFractionDigits: 0,
    maximumFractionDigits: precision,
  }) + suffix
}

export function formatStat(stat: EquipmentDiffStat, language: Language, labelOverride?: string): string {
  const value = formatNumber(stat.displayDelta, stat.format, language)
  const percent = stat.percent == null ? '' : ' (' + formatNumber(stat.percent, '.1f', language) + '%)'
  return value + ' ' + (labelOverride || translateCalculationLabel(stat.label, language)) + percent
}

function createSummaryStat(key: string, label: string, baseValue: number | undefined, candidateValue: number | undefined): EquipmentDiffStat | undefined {
  if (!Number.isFinite(baseValue) || !Number.isFinite(candidateValue)) return undefined
  const base = baseValue as number
  const candidate = candidateValue as number
  const delta = candidate - base
  return {
    key,
    label,
    actor: 'player',
    baseValue: base,
    candidateValue: candidate,
    delta,
    displayDelta: delta,
    percent: base !== 0 && candidate !== 0 ? candidate / base * 100 - 100 : undefined,
    format: '.1f',
    positive: delta >= 0,
    lowerIsBetter: false,
    compPercent: true,
    color: delta >= 0 ? 'positive' : 'negative',
  }
}

export const DPS_STAT_KEYS: readonly string[] = ['FullDPS', 'CombinedDPS', 'TotalDPS', 'WithDotDPS', 'TotalDotDPS']

export function isDpsStat(stat: EquipmentDiffStat): boolean {
  return DPS_STAT_KEYS.includes(stat.key)
}

export function summaryStatsForGroup(group: EquipmentSlotDiff): EquipmentDiffStat[] {
  const totalEhp = group.changedStats.find((stat) => stat.key === 'TotalEHP')
  const dps = DPS_STAT_KEYS.map(key => group.changedStats.find(stat => stat.key === key)).find(Boolean)
    || createSummaryStat('FullDPS', 'Full DPS', group.sort.baseFullDps, group.sort.fullDps)
    || createSummaryStat('CombinedDPS', 'Combined DPS', group.sort.baseCombinedDps, group.sort.combinedDps)
  const ehp = totalEhp || createSummaryStat('TotalEHP', 'Total EHP', group.sort.baseTotalEhp, group.sort.totalEhp)
  return [dps, ehp].filter((stat): stat is EquipmentDiffStat => Boolean(stat))
}

export function localizeDifferenceError(result: EquipmentDifferenceResult, language: Language): string {
  const code = result.error?.code
  const fallback = uiText(language, 'Equipment comparison failed.', '装备差异计算失败。', '裝備差異計算失敗。', '장비 비교에 실패했습니다.')
  const messages: Record<string, string> = {
    'invalid-build': uiText(language, 'The build data is invalid or missing.', '构筑数据无效或缺失。', '構築資料無效或缺失。', '빌드 데이터가 없거나 유효하지 않습니다.'),
    'invalid-item': uiText(language, 'The candidate equipment is invalid or missing.', '候选装备无效或缺失。', '候選裝備無效或缺失。', '비교할 장비가 없거나 유효하지 않습니다.'),
    'no-valid-slot': uiText(language, 'This equipment cannot be used in any active slot.', '这件装备无法用于当前启用的装备槽位。', '這件裝備無法用於目前啟用的裝備插槽。', '이 장비를 사용할 수 있는 활성 슬롯이 없습니다.'),
    'calculation-failed': fallback,
    'runtime-unavailable': uiText(language, 'The PoB calculation engine is unavailable.', 'PoB 计算引擎不可用。', 'PoB 計算引擎無法使用。', 'PoB 계산 엔진을 사용할 수 없습니다.'),
    'stale-context': uiText(language, 'The build changed. Reopen this item to calculate the difference again.', '构筑已发生变化，请重新打开装备详情计算差异。', '構築已發生變化，請重新開啟裝備詳情計算差異。', '빌드가 변경되었습니다. 장비 상세를 다시 열어 차이를 계산하세요.'),
  }
  if (code && messages[code]) return messages[code]
  const rawMessage = result.error?.message?.trim()
  return rawMessage ? translateGameText(rawMessage, language) : fallback
}
