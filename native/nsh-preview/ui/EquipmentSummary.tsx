import { cleanup, computed, effect, host, Scroll, signal, Text, View } from 'nsh'
import { Button } from 'nsh/base'
import { aggregateEquipmentSemantics, type EquipmentSemanticView } from '@/engine/equipmentSemantics'
import { normalizeEquipmentSemantics } from '@/engine/normalizeEquipmentSemantics'
import { activeAffixSlots } from '@/engine/paperDollLayout'
import type { EquipmentAffixSummary as AffixEntry } from '@/engine/equipmentAffixes'
import type { EquipmentItemSemantics } from '@/types/equipmentSemantics'
import type { EquipmentData } from '@/types/equipment'
import type { CalcResult } from '@/types/calc'
import { Command, focusRing } from './WorkbenchShell'
import type { Translate } from './editors'

export interface EquipmentCalculation {
  result: CalcResult | null
  calculating: boolean
  calculate: () => void
}

type SummaryRow = [string, string]

const format = (value: number | undefined | null, suffix = '') =>
  typeof value !== 'number' || !Number.isFinite(value) ? '—' : Math.round(value) + suffix
const formatDps = (value: number | undefined | null) =>
  typeof value !== 'number' || !Number.isFinite(value) ? '—' : String(Math.round(value * 100) / 100)

function Section(props: { title: string; children?: JSX.Element }) {
  return <View style={{ gap: 4, paddingBottom: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 7, borderBottomWidth: 1, borderColor: '#403b31' }}>
      <View style={{ width: 3, height: 14, backgroundColor: '#b58d47' }} />
      <Text style={{ color: '#d0b879', fontSize: 13 }}>{props.title}</Text>
      <View style={{ flex: 1, height: 1, backgroundColor: '#282922' }} />
    </View>
    {props.children}
  </View>
}

function Rows(props: { rows: SummaryRow[] }) {
  return <View>
    {props.rows.map(([label, value], index) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8,
      minHeight: 30, paddingHorizontal: 7, paddingVertical: 5, borderBottomWidth: 1, borderColor: '#302f28',
      backgroundColor: index % 2 === 0 ? '#ffffff05' : '#00000000' }}>
      <Text style={{ flex: 1, minWidth: 0, color: '#aaa397', fontSize: 12 }}>{label}</Text>
      <Text style={{ flexShrink: 0, color: '#c6a765', fontSize: 12, textAlign: 'right' }}>{value}</Text>
    </View>)}
  </View>
}

function CalculateControl(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  return <Command label={props.calculating ? t('Calculating character…', '正在计算角色…', '正在計算角色…', '캐릭터 계산 중…')
    : t('Calculate character stats', '计算角色属性', '計算角色屬性', '캐릭터 능력치 계산')}
    disabled={props.locked || props.calculating} onPress={props.calculate} />
}

export function CharacterSummary(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  const attributes = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    const move = result.EffectiveMovementSpeedMod ?? result.MovementSpeedMod
    return [
      [t('Str / Dex / Int', '力量 / 敏捷 / 智慧', '力量 / 敏捷 / 智慧', '힘 / 민첩 / 지능'), [result.Str, result.Dex, result.Int].map(value => format(value)).join(' / ')],
      [t('Movement speed', '移动速度', '移動速度', '이동 속도'), format(move == null ? undefined : move * 100, '%')],
    ]
  })
  const defence = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('Life', '生命', '生命', '생명력'), format(result.Life)],
      [t('Energy Shield', '能量护盾', '能量護盾', '에너지 보호막'), format(result.EnergyShield)],
      [t('Runic Ward', '符文结界', '符文結界', '룬 수호'), format(result.Ward)],
      [t('Spirit', '精魂', '精魂', '정신력'), format(result.Spirit)],
      [t('Mana', '魔力', '魔力', '마나'), format(result.Mana)],
      [t('Armour', '护甲', '護甲', '방어도'), format(result.Armour)],
      [t('Physical damage reduction', '物理伤害减免', '物理傷害減免', '물리 피해 감소'), format(result.PhysicalDamageReduction ?? result.ArmourPhysicalDamageReduction, '%')],
      [t('Evasion', '闪避值', '閃避值', '회피'), format(result.Evasion)],
      [t('Evade chance', '闪避率', '閃避率', '회피 확률'), format(result.EvadeChance, '%')],
      [t('Deflect chance', '偏斜几率', '偏斜機率', '빗겨내기 확률'), format(result.DeflectChance, '%')],
      [t('Deflect effect', '偏斜效果', '偏斜效果', '빗겨내기 효과'), format(result.DeflectEffect, '%')],
      [t('Block chance', '格挡率', '格擋率', '막기 확률'), format(result.EffectiveBlockChance ?? result.BlockChance, '%')],
      [t('Fire / Cold / Lightning / Chaos', '火 / 冰 / 电 / 混沌抗性', '火 / 冰 / 電 / 混沌抗性', '화염 / 냉기 / 번개 / 카오스 저항'),
        [result.FireResist, result.ColdResist, result.LightningResist, result.ChaosResist].map(value => format(value, '%')).join(' / ')],
    ]
  })
  const charges = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('Max power charges', '暴击球上限', '暴擊球上限', '최대 권능 충전'), format(result.PowerChargesMax)],
      [t('Max frenzy charges', '狂怒球上限', '狂怒球上限', '최대 격분 충전'), format(result.FrenzyChargesMax)],
      [t('Max endurance charges', '耐力球上限', '耐力球上限', '최대 인내 충전'), format(result.EnduranceChargesMax)],
    ]
  })
  return <View style={{ gap: 10, padding: 10 }}>
    <If when={!props.result}>
      <Text style={{ color: '#8f897c', fontSize: 12 }}>{t('No character calculation for this build.', '当前构筑尚无人物计算结果。', '目前構築尚無角色計算結果。', '현재 빌드의 캐릭터 계산 결과가 없습니다.')}</Text>
    </If>
    <CalculateControl t={t} result={props.result} calculating={props.calculating} calculate={props.calculate} locked={props.locked} />
    <If when={props.result}>
      <Section title={t('Attributes', '属性', '屬性', '속성')}><Rows rows={attributes()} /></Section>
      <Section title={t('Defence', '防御', '防禦', '방어')}><Rows rows={defence()} /></Section>
      <Section title={t('Charges', '充能球', '充能球', '충전')}><Rows rows={charges()} /></Section>
    </If>
  </View>
}

export function StatsPage(props: EquipmentCalculation & { t: Translate; locked: boolean }) {
  const { t } = props
  const width = signal(800)
  const attributes = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('Strength', '力量', '力量', '힘'), format(result.Str)],
      [t('Dexterity', '敏捷', '敏捷', '민첩'), format(result.Dex)],
      [t('Intelligence', '智慧', '智慧', '지능'), format(result.Int)],
    ]
  })
  const resources = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('Life', '生命', '生命', '생명력'), format(result.Life)],
      [t('Mana', '魔力', '魔力', '마나'), format(result.Mana)],
      [t('Energy Shield', '能量护盾', '能量護盾', '에너지 보호막'), format(result.EnergyShield)],
      [t('Runic Ward', '符文结界', '符文結界', '룬 수호'), format(result.Ward)],
    ]
  })
  const damage = computed((): SummaryRow[] => {
    const result = props.result
    if (!result) return []
    return [
      [t('Main skill DPS', '主技能 DPS', '主技能 DPS', '주 스킬 DPS'), formatDps(result.TotalDPS)],
      [t('Full DPS', '总 DPS', '總 DPS', '전체 DPS'), formatDps(result.FullDPS)],
      [t('All enabled skills DPS', '启用技能合计 DPS', '啟用技能合計 DPS', '활성 스킬 합계 DPS'), formatDps(result.AllDPS)],
    ]
  })
  return <Scroll style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}
    contentStyle={{ padding: 18, gap: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <Text style={{ flex: 1, color: '#e5d5b2', fontSize: 18 }}>{t('Stats', '属性', '屬性', '능력치')}</Text>
      <CalculateControl t={t} result={props.result} calculating={props.calculating} calculate={props.calculate} locked={props.locked} />
    </View>
    <If when={!props.result}>
      <Text style={{ color: '#a49e90', fontSize: 13 }}>{t('No result for the current build revision.', '当前构筑版本暂无计算结果。', '目前構築版本暫無計算結果。', '현재 빌드 버전의 결과가 없습니다.')}</Text>
    </If>
    <If when={props.result}>
      <View style={{ flexDirection: width() >= 620 ? 'row' : 'column', gap: 14 }}>
        <View style={{ flex: 1, minWidth: 0, padding: 12, borderWidth: 1, borderColor: '#403b31', backgroundColor: '#101210' }}>
          <Section title={t('Attributes', '属性', '屬性', '속성')}><Rows rows={attributes()} /></Section>
          <Section title={t('Resources', '资源', '資源', '자원')}><Rows rows={resources()} /></Section>
        </View>
        <View style={{ flex: 1, minWidth: 0, padding: 12, borderWidth: 1, borderColor: '#403b31', backgroundColor: '#101210' }}>
          <Section title={t('Damage', '伤害', '傷害', '피해')}><Rows rows={damage()} /></Section>
        </View>
      </View>
    </If>
  </Scroll>
}

function groupName(key: string, t: Translate) {
  const labels: Record<string, string> = {
    flatDamage: t('Added damage', '附加伤害', '附加傷害', '추가 피해'),
    increased: t('Increased damage', '提高伤害', '提高傷害', '피해 증가'),
    gain: t('Damage gained', '额外获得伤害', '額外獲得傷害', '추가 획득 피해'),
    moreLess: t('More / less damage', '更多 / 更少伤害', '更多 / 更少傷害', '피해 증폭 / 감폭'),
    skillLevels: t('Skill levels', '技能等级', '技能等級', '스킬 레벨'),
    grantedSkills: t('Granted skills', '赋予技能', '賦予技能', '부여 스킬'),
    speed: t('Speed', '速度', '速度', '속도'),
    critical: t('Critical strikes', '暴击', '暴擊', '치명타'),
    accuracyPenetration: t('Accuracy / penetration', '命中 / 穿透', '命中 / 穿透', '명중 / 관통'),
    ailments: t('Ailments', '异常状态', '異常狀態', '상태 이상'),
    offenceOther: t('Other offence', '其他进攻', '其他進攻', '기타 공격'),
    attributes: t('Attributes', '属性', '屬性', '속성'),
    resources: t('Resources', '资源', '資源', '자원'),
    resistances: t('Resistances', '抗性', '抗性', '저항'),
    defences: t('Defences', '防御', '防禦', '방어'),
    addedDamage: t('Added damage', '附加伤害', '附加傷害', '추가 피해'),
    offence: t('Offence', '进攻', '進攻', '공격'),
    utility: t('Utility', '辅助', '輔助', '유틸리티'),
    special: t('Special', '特殊', '特殊', '특수'),
  }
  return labels[key] || key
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
      for (let offset = 0; offset < ids.length && active; offset += 32) {
        const batch = ids.slice(offset, offset + 32).filter(id => data?.itemsById[id]?.raw)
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
  const groups = computed(() => {
    const result = new Map<string, AffixEntry[]>()
    for (const entry of totals()) {
      const key = props.view === 'offence' ? entry.semanticGroup || entry.category : entry.category
      const group = result.get(key)
      if (group) group.push(entry)
      else result.set(key, [entry])
    }
    return [...result].map(([key, entries]) => ({ key, entries }))
  })
  return <View style={{ gap: 8, padding: 10 }}>
    <If when={failed()}>
      <Text style={{ color: '#d69b86', fontSize: 12 }}>{t('Could not inspect equipment affixes.', '无法解析装备词缀。', '無法解析裝備詞綴。', '장비 속성을 분석할 수 없습니다.')}</Text>
      <Command label={t('Retry affix inspection', '重新解析词缀', '重新解析詞綴', '속성 분석 재시도')} onPress={() => retry.set(retry() + 1)} />
    </If>
    <If when={!failed() && !parsed()}><Text style={{ color: '#a49e90', fontSize: 12 }}>{t('Reading affixes…', '正在解析词缀…', '正在解析詞綴…', '속성 분석 중…')}</Text></If>
    <If when={missing()}><Text style={{ color: '#d8b781', fontSize: 12 }}>{t('Unparsed items: ', '未解析的装备：', '未解析的裝備：', '분석하지 못한 장비: ') + missing()}</Text></If>
    <If when={parsed()}>
      <Text style={{ color: '#968d79', fontSize: 12 }}>{t('Affix totals · select a row for sources: ', '词缀汇总 · 点击查看来源：', '詞綴彙總 · 點選查看來源：', '속성 합계 · 선택하여 출처 확인: ') + totals().length}</Text>
      <If when={!totals().length}><Text style={{ color: '#8f897c', fontSize: 12 }}>{t('No matching equipped affixes.', '没有符合条件的装备词缀。', '沒有符合條件的裝備詞綴。', '일치하는 장착 속성이 없습니다.')}</Text></If>
      {groups().map(group => <Section title={groupName(group.key, t)}>
        {group.entries.map(entry => <View>
          <Button accessibilityLabel={entry.text + ' · ' + entry.sources.length} selected={expanded() === entry.key}
            onPress={() => expanded.set(expanded() === entry.key ? '' : entry.key)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 7, paddingVertical: 6,
              borderBottomWidth: 1, borderColor: '#302f28' }}
            hoverStyle={{ backgroundColor: '#302819' }} selectedStyle={{ backgroundColor: '#29251a' }} focusVisibleStyle={focusRing}>
            <Text style={{ flex: 1, minWidth: 0, fontSize: 12, color: '#c9c1b0' }}>{entry.text}</Text>
            <Text style={{ color: '#bda469', fontSize: 11 }}>{String(entry.sources.length)}</Text>
            <Text style={{ color: '#998969', fontSize: 12 }}>{expanded() === entry.key ? '−' : '+'}</Text>
          </Button>
          <If when={expanded() === entry.key}>
            <View style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 8, backgroundColor: '#151610' }}>
              {entry.sources.map(source => <Text style={{ color: '#9f9788', fontSize: 11 }}>{source.slotName + ' · ' + source.itemName + ': ' + source.line}</Text>)}
            </View>
          </If>
        </View>)}
      </Section>)}
    </If>
  </View>
}
