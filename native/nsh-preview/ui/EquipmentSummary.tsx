import { cleanup, computed, effect, host, signal, View } from 'nsh'
import { aggregateEquipmentSemantics, type EquipmentSemanticView } from '@/engine/equipmentSemantics'
import { normalizeEquipmentSemantics } from '@/engine/normalizeEquipmentSemantics'
import { activeAffixSlots } from '@/engine/paperDollLayout'
import type { EquipmentItemSemantics } from '@/types/equipmentSemantics'
import type { EquipmentData } from '@/types/equipment'
import type { CalcResult } from '@/types/calc'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

export interface EquipmentCalculation {
  result: CalcResult | null
  calculating: boolean
  calculate: () => void
}

export function CharacterSummary(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  const format = (value?: number, suffix = '') => value == null ? '—' : Math.round(value) + suffix
  const rows = computed(() => {
    const r = props.result
    if (!r) return []
    const move = r.EffectiveMovementSpeedMod ?? r.MovementSpeedMod
    return [
      [t('Str / Dex / Int', '力量 / 敏捷 / 智慧', '力量 / 敏捷 / 智慧', '힘 / 민첩 / 지능'), [r.Str, r.Dex, r.Int].map(v => format(v)).join(' / ')],
      [t('Movement speed', '移动速度', '移動速度', '이동 속도'), format(move == null ? undefined : move * 100, '%')],
      [t('Life', '生命', '生命', '생명력'), format(r.Life)],
      [t('Energy Shield', '能量护盾', '能量護盾', '에너지 보호막'), format(r.EnergyShield)],
      [t('Spirit', '精魂', '精魂', '정신력'), format(r.Spirit)],
      [t('Mana', '魔力', '魔力', '마나'), format(r.Mana)],
      [t('Armour', '护甲', '護甲', '방어도'), format(r.Armour)],
      [t('Physical damage reduction', '物理伤害减免', '物理傷害減免', '물리 피해 감소'), format(r.PhysicalDamageReduction ?? r.ArmourPhysicalDamageReduction, '%')],
      [t('Evasion', '闪避值', '閃避值', '회피'), format(r.Evasion)],
      [t('Evade chance', '闪避率', '閃避率', '회피 확률'), format(r.EvadeChance, '%')],
      [t('Deflect chance', '偏斜几率', '偏斜機率', '빗겨내기 확률'), format(r.DeflectChance, '%')],
      [t('Deflect effect', '偏斜效果', '偏斜效果', '빗겨내기 효과'), format(r.DeflectEffect, '%')],
      [t('Block chance', '格挡率', '格擋率', '막기 확률'), format(r.EffectiveBlockChance ?? r.BlockChance, '%')],
      [t('Fire / Cold / Lightning / Chaos', '火焰 / 冰霜 / 闪电 / 混沌抗性', '火焰 / 冰冷 / 閃電 / 混沌抗性', '화염 / 냉기 / 번개 / 카오스 저항'),
        [r.FireResist, r.ColdResist, r.LightningResist, r.ChaosResist].map(v => format(v, '%')).join(' / ')],
      [t('Max power / frenzy / endurance charges', '暴击球 / 狂怒球 / 耐力球上限', '暴擊球 / 狂怒球 / 耐力球上限', '최대 권능 / 격분 / 인내 충전'),
        [r.PowerChargesMax, r.FrenzyChargesMax, r.EnduranceChargesMax].map(v => format(v)).join(' / ')],
    ]
  })
  return <View style={{ gap: 7 }}>
    <View style={row}>
      <Action label={props.calculating ? t('Calculating character…', '正在计算角色…', '正在計算角色…', '캐릭터 계산 중…')
        : t('Calculate character stats', '计算角色属性', '計算角色屬性', '캐릭터 능력치 계산')}
        disabled={props.locked || props.calculating} onPress={props.calculate} />
    </View>
    {rows().map(([name, value]) => <Caption value={name + ': ' + value} />)}
  </View>
}

export function EquipmentAffixSummary(props: { t: Translate; equipment: EquipmentData | null; view: EquipmentSemanticView }) {
  const { t } = props
  const parsed = signal<Record<string, EquipmentItemSemantics> | null>(null)
  const missing = signal(0)
  const failed = signal(false)
  const retry = signal(0)
  const expanded = signal('')
  const slots = computed(() => {
    const data = props.equipment
    const set = data?.itemSets.find(entry => entry.id === data.activeItemSetId) ?? data?.itemSets[0]
    return set ? activeAffixSlots(set, set.useSecondWeaponSet ? 2 : 1) : []
  })
  effect(() => {
    retry()
    const data = props.equipment
    const ids = [...new Set<string>(slots().map(slot => slot.itemId))]
    let active = true
    cleanup(() => { active = false })
    parsed.set(null)
    failed.set(false)
    missing.set(0)
    expanded.set('')
    async function inspect() {
      const items: Record<string, EquipmentItemSemantics> = Object.create(null)
      for (let i = 0; i < ids.length && active; i += 32) {
        const batch = ids.slice(i, i + 32).filter(id => data?.itemsById[id]?.raw)
        if (!batch.length) continue
        const results = await host.call<unknown[]>('build.inspectEquipment', {
          items: batch.map(id => ({ raw: data!.itemsById[id].raw })),
        }, { timeout: 0 })
        if (!active) return
        batch.forEach((id, index) => {
          const item = normalizeEquipmentSemantics(results[index])
          if (item) items[id] = item
        })
      }
      if (active) {
        missing.set(ids.length - Object.keys(items).length)
        parsed.set(items)
      }
    }
    void inspect().catch(() => { if (active) failed.set(true) })
  })
  const totals = computed(() => {
    const semantics = parsed()
    return semantics ? aggregateEquipmentSemantics(slots(), props.equipment?.itemsById ?? {}, semantics, props.view) : []
  })
  return <View style={{ gap: 6 }}>
    <If when={failed()}>
      <Action label={t('Retry affix inspection', '重新解析词缀', '重新解析詞綴', '속성 분석 재시도')} onPress={() => retry.set(retry() + 1)} />
    </If>
    <If when={!failed() && !parsed()}><Caption value={t('Reading affixes…', '正在解析词缀…', '正在解析詞綴…', '속성 분석 중…')} /></If>
    <If when={missing()}><Caption color="#fed394" value={t('Unparsed items: ', '未解析的装备：', '未解析的裝備：', '분석하지 못한 장비: ') + missing()} /></If>
    <If when={parsed()}>
      <Caption value={t('Affix totals · select a row for sources: ', '词缀汇总 · 点击查看来源：', '詞綴彙總 · 點選查看來源：', '속성 합계 · 선택하여 출처 확인: ') + totals().length} />
      {totals().map(entry => <View style={{ gap: 4 }}>
        <Action label={entry.text + ' · ' + entry.sources.length} selected={expanded() === entry.key}
          onPress={() => expanded.set(expanded() === entry.key ? '' : entry.key)} />
        <If when={expanded() === entry.key}>
          {entry.sources.map(source => <Caption value={source.slotName + ' · ' + source.itemName + ': ' + source.line} />)}
        </If>
      </View>)}
    </If>
  </View>
}
