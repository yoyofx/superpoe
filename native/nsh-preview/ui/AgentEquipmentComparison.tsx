import { host, signal, View } from 'nsh'
import { compareEquipmentCandidates } from '@/agent/core/skills/compareEquipment'
import { isPobItemClipboard, MAX_AGENT_ITEM_LENGTH } from '@/agent/core/pobItemInput'
import { tryOnEquipment, type EquipmentToolDependencies } from '@/agent/core/tools/tryOnEquipment'
import { parseEquipmentXml } from '@/engine/equipment'
import type { EquipmentDifferenceResult } from '@/equipmentDifference/types'
import type { AgentBuildSnapshot, AgentEquipmentResult } from '@/types/agent'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export function agentEquipmentTools(): EquipmentToolDependencies {
  const normalize: EquipmentToolDependencies['normalize'] = (raw) => host.call('build.normalizeEquipment', { raw }, { timeout: 0 }) as ReturnType<EquipmentToolDependencies['normalize']>
  return {
    normalize,
    compare: ({ context, candidate, sourceSlotName }) => host.call('build.compareEquipment', {
      xml: context.xml, raw: candidate.raw, ...(sourceSlotName ? { slotName: sourceSlotName } : {}),
    }, { timeout: 0 }) as Promise<EquipmentDifferenceResult>,
    calculate: async (request) => ({ success: true, data: await host.call('build.calculate', request, { timeout: 0 }) as CalcResult }),
  }
}

export function snapshotEquipmentComparison(xml: string, revision: number, name: string) {
  const equipment = parseEquipmentXml(xml)
  const itemSet = equipment?.itemSets.find(({ id }) => id === equipment.activeItemSetId)
  const build: AgentBuildSnapshot = {
    xml, revision, name, weaponSet: itemSet?.useSecondWeaponSet ? 2 : 1, configOverrides: {},
    slots: itemSet?.slots.map(({ name, itemId }) => {
      const item = equipment?.itemsById[itemId]
      return { name, itemId, itemSetId: itemSet.id, itemName: item?.name ?? '', raw: item?.raw ?? '' }
    }),
  }
  const dependencies = agentEquipmentTools()
  const { normalize } = dependencies
  async function compare(raw: string, signal: AbortSignal, slot?: string) {
    let canonicalRaw: string | undefined
    const observed = await tryOnEquipment(build, raw, {
      ...dependencies,
      async normalize(text) {
        const result = await normalize(text)
        canonicalRaw = result.item?.raw
        return result
      },
    }, signal, undefined, slot)
    return { observed, canonicalRaw }
  }
  return { compare, itemSet }
}

export async function compareSnapshotEquipment(xml: string, revision: number, name: string, slotName: string, candidates: string[],
  signal = new AbortController().signal) {
  const { compare } = snapshotEquipmentComparison(xml, revision, name)
  return await compareEquipmentCandidates(candidates, slotName, signal, async (candidate, slot) => {
    if (candidate.length > MAX_AGENT_ITEM_LENGTH || !isPobItemClipboard(candidate)) {
      return { status: 'equipment-error', reason: 'invalid-item' }
    }
    return (await compare(candidate, signal, slot)).observed
  }) ?? []
}

export function AgentEquipmentSlotPicker(props: { t: Translate; slots: string[]; slot: string; disabled: boolean; select: (slot: string) => void; label?: (slot: string) => string }) {
  return <View style={row}>
    {props.slots.map(name => <Action label={props.label?.(name) ?? props.t('Compare in ', '比较槽位：', '比較欄位：', '비교 슬롯: ') + name}
      selected={props.slot === name} disabled={props.disabled} onPress={() => props.select(name)} />)}
  </View>
}

export function AgentEquipmentForm(props: { t: Translate; slots: string[]; disabled: boolean; submit: (slot: string, candidates: string[]) => void }) {
  const { t } = props
  const slot = signal('')
  const first = signal('')
  const second = signal('')
  const third = signal('')
  return <View style={{ gap: 5 }}>
    <Caption value={t('Choose one slot and paste two or three English PoB item texts.', '选择一个槽位，粘贴两到三件英文 PoB 装备文本。', '選擇一個欄位，貼上兩到三件英文 PoB 裝備文字。', '슬롯을 고르고 영문 PoB 장비 텍스트를 2~3개 붙여 넣으세요.')} />
    <AgentEquipmentSlotPicker t={t} slots={props.slots} slot={slot()} disabled={props.disabled} select={slot.set} />
    <View style={row}>
      <Field label={t('Candidate 1', '候选 1', '候選 1', '후보 1')} multiline value={first()} onChange={first.set} disabled={props.disabled} />
      <Field label={t('Candidate 2', '候选 2', '候選 2', '후보 2')} multiline value={second()} onChange={second.set} disabled={props.disabled} />
      <Field label={t('Candidate 3 (optional)', '候选 3（可选）', '候選 3（選填）', '후보 3 (선택)')} multiline value={third()} onChange={third.set} disabled={props.disabled} />
    </View>
    <Action label={t('Run equipment comparison', '运行装备比较', '執行裝備比較', '장비 비교 실행')}
      disabled={props.disabled || !props.slots.includes(slot()) || !first().trim() || !second().trim()}
      onPress={() => props.submit(slot(), [first(), second(), third()].map((value) => value.trim()).filter(Boolean))} />
  </View>
}

export interface AgentCandidateOrigin { name: string; source: string }

export function AgentEquipmentReport(props: { t: Translate; slot: string; candidates: AgentEquipmentResult[]; single?: boolean; origins?: AgentCandidateOrigin[] }) {
  const { t } = props
  const reasons = {
    'invalid-item': t('Invalid PoB item text', 'PoB 装备文本无效', 'PoB 裝備文字無效', '유효하지 않은 PoB 장비 텍스트'),
    'no-valid-slot': t('Cannot equip in this slot', '无法装备到该槽位', '無法裝備到此欄位', '이 슬롯에 장착할 수 없음'),
    'unsupported-slot': t('No replacement could be calculated', '无法计算替换', '無法計算替換', '교체 계산 불가'),
    'calculation-failed': t('PoB2 calculation failed', 'PoB2 计算失败', 'PoB2 計算失敗', 'PoB2 계산 실패'),
  }
  const labels: Record<string, string> = {
    FullDPS: 'Full DPS', TotalDPS: t('Skill DPS', '技能 DPS', '技能 DPS', '스킬 DPS'),
    CombinedDPS: t('Combined DPS', '合计 DPS', '合計 DPS', '합산 DPS'),
    AverageDamage: t('Average damage', '平均伤害', '平均傷害', '평균 피해'),
    TotalEHP: 'EHP',
  }
  const sourceLabel = t('Candidate source: ', '候选来源：', '候選來源：', '후보 출처: ')
  return <View style={{ gap: 5 }}>
    <Caption value={t('Comparison slot: ', '已比较槽位：', '已比較欄位：', '비교한 슬롯: ') + props.slot} />
    {props.candidates.map((result, index) => {
      const label = props.single ? '' : t('Candidate ', '候选 ', '候選 ', '후보 ') + (index + 1) + ': '
      const origin = props.origins?.[index]
      if (result.status === 'equipment-error') return <View style={{ gap: 3 }}>
        <Caption value={label + (origin ? origin.name + ' · ' : '') + reasons[result.reason]} />
        {origin && <Caption value={sourceLabel + origin.source} />}
      </View>
      const { itemName, unsupportedModifiers, slots: [slot] } = result.evidence
      return <View style={{ gap: 3 }}>
        <Caption value={label + itemName} />
        {origin && <Caption value={sourceLabel + origin.source} />}
        <If when={slot.replacedItem}><Caption value={t('Replaces: ', '原装备：', '原裝備：', '교체 대상: ') + slot.replacedItem} /></If>
        <If when={unsupportedModifiers > 0}><Caption value={t('Unsupported modifiers: ', '未识别词缀：', '未識別詞綴：', '미지원 속성: ') + unsupportedModifiers} /></If>
        <If when={!slot.metrics.length}><Caption value={t('PoB2 returned no comparable metrics.', 'PoB2 未返回可比较的指标。', 'PoB2 未傳回可比較的指標。', 'PoB2 비교 지표가 없습니다.')} /></If>
        <View style={row}>
          {slot.metrics.map(({ key, before, after, delta }) => <Caption value={
            (labels[key] ?? key) + ': ' + before.toFixed(2) + ' → ' + after.toFixed(2) + ' (' + (delta > 0 ? '+' : '') + delta.toFixed(2) + ')'
          } />)}
        </View>
      </View>
    })}
  </View>
}
