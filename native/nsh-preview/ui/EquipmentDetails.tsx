import { cleanup, computed, effect, host, Image, signal, Text, View } from 'nsh'
import type { EquipmentItem, EquipmentSet } from '@/types/equipment'
import type { EquipmentSlotDiff, EquipmentDifferenceResult } from '@/equipmentDifference/types'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import { equipmentSlotNamesEqual } from '@/engine/equipmentSlot'
import { translateCalculationLabel } from '@/i18n/calculationTranslations'
import { type Language } from '@/i18n/translationLoader'
import { editorIcons, socketIconId } from './editorIcons'
import { equipmentProperties, equipmentSocketContents, formatEquipmentDifference } from './equipmentDetailData'
import type { Translate } from './editors'

export function EquipmentDetails(props: {
  item: EquipmentItem; set: EquipmentSet; items: Record<string, EquipmentItem>; slotName: string
  object: PobBuildObject; revision: number; t: Translate
}) {
  const { t } = props
  const properties = computed(() => equipmentProperties(props.item))
  const sockets = computed(() => equipmentSocketContents(props.item, props.set, props.items, props.slotName))
  const images = editorIcons(() => sockets().map(socketIconId))
  const difference = signal<EquipmentSlotDiff | null>(null)
  const differenceStatus = signal<'loading' | 'ready' | 'error'>('loading')
  effect(() => {
    const object = props.object, revision = props.revision, slotName = props.slotName, item = props.item
    difference.set(null)
    differenceStatus.set('loading')
    let alive = true
    const timer = setTimeout(async () => {
      try {
        const result = await host.call('build.compareEquipment', {
          xml: object.snapshot().xml, raw: item.raw, slotName, buildItemId: item.id,
        }, { timeout: 0 }) as EquipmentDifferenceResult & { comparedItemId?: string }
        if (!alive || object !== props.object || revision !== props.revision || slotName !== props.slotName || item.id !== props.item.id) return
        const group = result.success && result.groups?.length === 1 ? result.groups[0] : undefined
        if (result.comparedItemId !== item.id || !group || !['remove', 'toggle-on', 'toggle-off'].includes(group.operation)
          || !equipmentSlotNamesEqual(group.slotName, slotName)) {
          differenceStatus.set('error')
          return
        }
        difference.set(group)
        differenceStatus.set('ready')
      } catch {
        if (alive) differenceStatus.set('error')
      }
    }, 250)
    cleanup(() => { alive = false; clearTimeout(timer) })
  })
  const labels = (): Record<string, string> => ({
    quality: t('Quality', '品质', '品質', '퀄리티'),
    physicalDamage: t('Physical damage', '物理伤害', '物理傷害', '물리 피해'),
    elementalDamage: t('Elemental damage', '元素伤害', '元素傷害', '원소 피해'),
    chaosDamage: t('Chaos damage', '混沌伤害', '混沌傷害', '카오스 피해'),
    criticalHitChance: t('Critical hit chance', '暴击率', '暴擊率', '치명타 확률'),
    attacksPerSecond: t('Attacks per second', '每秒攻击次数', '每秒攻擊次數', '초당 공격 횟수'),
    reloadTime: t('Reload time', '装填时间', '裝填時間', '재장전 시간'),
    blockChance: t('Chance to block', '格挡几率', '格擋機率', '막기 확률'),
    armour: t('Armour', '护甲', '護甲', '방어도'),
    evasion: t('Evasion rating', '闪避值', '閃避值', '회피'),
    energyShield: t('Energy shield', '能量护盾', '能量護盾', '에너지 보호막'),
    runicWard: t('Runic ward', '符文结界', '符文結界', '룬 수호'),
    lifeRecovery: t('Life recovery', '生命恢复', '生命恢復', '생명력 회복'),
    manaRecovery: t('Mana recovery', '魔力恢复', '魔力恢復', '마나 회복'),
    duration: t('Duration', '持续时间', '持續時間', '지속시간'),
    charges: t('Charges used / maximum', '消耗充能 / 最大充能', '消耗充能 / 最大充能', '충전 소모 / 최대'),
  })
  const operation = () => difference()?.operation === 'toggle-on'
    ? t('After activating', '启用后', '啟用後', '활성화 후')
    : difference()?.operation === 'toggle-off'
      ? t('After deactivating', '停用后', '停用後', '비활성화 후')
      : t('After removing', '卸下后', '卸下後', '해제 후')
  return <View style={{ gap: 8, padding: 11, backgroundColor: '#171712', borderWidth: 1, borderColor: '#494231' }}>
    <Text style={{ color: '#edcd87', fontSize: 17 }}>{props.item.name}</Text>
    <Text style={{ color: '#c2b59a', fontSize: 12 }}>{[props.item.rarity, props.item.baseType,
      props.item.itemLevel && 'iLv. ' + props.item.itemLevel].filter(Boolean).join(' · ')}</Text>
    <If when={properties().stats.length}>
      <View style={{ gap: 3 }}>
        {properties().stats.map(stat => <Text style={{ fontSize: 13, color: stat.augmented ? '#a7afe0' : '#d8cbb1' }}>
          {(labels()[stat.key] ?? stat.key) + ': ' + stat.value}
        </Text>)}
      </View>
    </If>
    <If when={props.item.levelReq || Object.keys(properties().requirements).length || properties().noRequirements || props.item.sockets}>
      <View style={{ gap: 3, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
        <If when={props.item.levelReq}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('Level requirement: ', '需求等级：', '需求等級：', '요구 레벨: ') + props.item.levelReq}</Text></If>
        <If when={properties().noRequirements}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('No attribute requirements', '无属性需求', '無屬性需求', '능력치 요구사항 없음')}</Text></If>
        {(['str', 'dex', 'int'] as const).map(field => properties().requirements[field] ? <Text style={{ color: '#c2b59a', fontSize: 12 }}>{
          ({ str: t('Strength: ', '力量：', '力量：', '힘: '), dex: t('Dexterity: ', '敏捷：', '敏捷：', '민첩: '), int: t('Intelligence: ', '智慧：', '智慧：', '지능: ') })[field]
          + properties().requirements[field]
        }</Text> : null)}
        <If when={props.item.sockets}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('Sockets: ', '插槽：', '插槽：', '홈: ') + props.item.sockets}</Text></If>
      </View>
    </If>
    <View style={{ gap: 3, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
      {(props.item.modifiers ?? []).map(mod => <Text style={{ fontSize: 13, color: mod.group === 'implicit' ? '#9fc4be' : '#a7afe0' }}>{mod.text}</Text>)}
    </View>
    <If when={sockets().length}>
      <View style={{ gap: 5, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
        <Text style={{ color: '#d7c18d', fontSize: 13 }}>{t('Socketed items', '孔位镶嵌物', '插槽鑲嵌物', '홈에 장착된 아이템') + ' · ' + sockets().length}</Text>
        {sockets().map(content => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <If when={images(socketIconId(content))}><Image src={images(socketIconId(content))!} style={{ width: 24, height: 24, objectFit: 'contain' }} /></If>
          <Text style={{ color: '#c2b59a', fontSize: 12 }}>{content.name || t('Empty socket', '空插槽', '空插槽', '빈 홈')}</Text>
        </View>)}
      </View>
    </If>
    <View style={{ gap: 4, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
      <Text style={{ color: '#d7c18d', fontSize: 13 }}>{t('Equipment difference', '装备差异', '裝備差異', '장비 차이')}</Text>
      <If when={differenceStatus() === 'loading'}><Text style={{ color: '#a99e89', fontSize: 12 }}>{t('Calculating with PoB2…', '正在用 PoB2 计算…', '正在用 PoB2 計算…', 'PoB2에서 계산 중…')}</Text></If>
      <If when={differenceStatus() === 'error'}><Text style={{ color: '#e6a493', fontSize: 12 }}>{t('Equipment comparison is unavailable.', '装备差异计算不可用。', '裝備差異計算不可用。', '장비 차이 계산을 사용할 수 없습니다.')}</Text></If>
      <If when={differenceStatus() === 'ready'}>
        <Text style={{ color: '#c2b59a', fontSize: 12 }}>{operation()}</Text>
        <EquipmentChanges stats={difference()?.changedStats ?? []} t={t} />
      </If>
    </View>
  </View>
}

export function EquipmentChanges(props: { stats: EquipmentSlotDiff['changedStats']; t: Translate }) {
  const { t } = props
  const language = () => t('en', 'zh-rCN', 'zh-rTW', 'ko-KR') as Language
  return <View style={{ gap: 4 }}>
    <If when={!props.stats.length}><Text style={{ color: '#a99e89', fontSize: 12 }}>{t('No displayed changes.', '无可显示的变化。', '無可顯示的變化。', '표시할 변화가 없습니다.')}</Text></If>
    {props.stats.map(stat => <Text style={{ fontSize: 12, color: stat.color === 'positive' ? '#a6c985' : '#e09b8e' }}>
      {(stat.actor === 'minion' ? t('Minion · ', '召唤物 · ', '召喚物 · ', '소환수 · ') : '')
        + formatEquipmentDifference(stat, language()) + ' ' + translateCalculationLabel(stat.label, language())}
    </Text>)}
  </View>
}
