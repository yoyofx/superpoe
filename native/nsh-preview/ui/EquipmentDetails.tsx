import { cleanup, computed, effect, host, Image, signal, Text, View } from 'nsh'
import type { EquipmentItem, EquipmentSet } from '@/types/equipment'
import type { EquipmentSlotDiff, EquipmentDifferenceResult } from '@/equipmentDifference/types'
import type { PobBuildObject } from '@/engine/pobBuildObject'
import { equipmentSlotNamesEqual } from '@/engine/equipmentSlot'
import { translateCalculationLabel } from '@/i18n/calculationTranslations'
import { editorIcons, socketIconId } from './editorIcons'
import { equipmentProperties, equipmentSocketContents, formatEquipmentDifference } from './equipmentDetailData'
import type { Translate } from '@/i18n/desktop'
import { marketModifier, marketText } from './marketTranslation'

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
    quality: t('price.item.quality'),
    physicalDamage: t('equipment.physicalDamage'),
    elementalDamage: t('common.elementalDamage'),
    chaosDamage: t('equipment.chaosDamage'),
    criticalHitChance: t('equipment.criticalHitChance'),
    attacksPerSecond: t('equipment.attacksPerSecond'),
    reloadTime: t('equipment.reloadTime'),
    blockChance: t('equipment.chanceToBlock'),
    armour: t('stats.armour'),
    evasion: t('equipment.evasionRating'),
    energyShield: t('price.item.energyShield'),
    runicWard: t('equipment.runicWard'),
    lifeRecovery: t('equipment.lifeRecovery'),
    manaRecovery: t('equipment.manaRecovery'),
    duration: t('equipment.duration'),
    charges: t('equipment.chargesUsedMaximum'),
  })
  const operation = () => difference()?.operation === 'toggle-on'
    ? t('equipment.afterActivating')
    : difference()?.operation === 'toggle-off'
      ? t('equipment.afterDeactivating')
      : t('equipment.afterRemoving')
  return <View style={{ gap: 8, padding: 11, backgroundColor: '#171712', borderWidth: 1, borderColor: '#494231' }}>
    <Text style={{ color: '#edcd87', fontSize: 17 }}>{marketText(t, props.item.name)}</Text>
    <Text style={{ color: '#c2b59a', fontSize: 12 }}>{[marketText(t, props.item.rarity), marketText(t, props.item.baseType),
      props.item.itemLevel && t('equipment.iLvPrefix') + props.item.itemLevel].filter(Boolean).join(' · ')}</Text>
    <If when={properties().stats.length}>
      <View style={{ gap: 3 }}>
        {properties().stats.map(stat => <Text style={{ fontSize: 13, color: stat.augmented ? '#a7afe0' : '#d8cbb1' }}>
          {(labels()[stat.key] ?? stat.key) + ': ' + stat.value}
        </Text>)}
      </View>
    </If>
    <If when={props.item.levelReq || Object.keys(properties().requirements).length || properties().noRequirements || props.item.sockets}>
      <View style={{ gap: 3, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
        <If when={props.item.levelReq}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('equipment.levelRequirementLabel') + props.item.levelReq}</Text></If>
        <If when={properties().noRequirements}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('equipment.noAttributeRequirements')}</Text></If>
        {(['str', 'dex', 'int'] as const).map(field => properties().requirements[field] ? <Text style={{ color: '#c2b59a', fontSize: 12 }}>{
          ({ str: t('equipment.strengthLabel'), dex: t('equipment.dexterityLabel'), int: t('equipment.intelligenceLabel') })[field]
          + properties().requirements[field]
        }</Text> : null)}
        <If when={props.item.sockets}><Text style={{ color: '#c2b59a', fontSize: 12 }}>{t('common.socketsLabel') + props.item.sockets}</Text></If>
      </View>
    </If>
    <View style={{ gap: 3, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
      {(props.item.modifiers ?? []).map(mod => <Text style={{ fontSize: 13, color: mod.group === 'implicit' ? '#9fc4be' : '#a7afe0' }}>{marketModifier(t, mod.text)}</Text>)}
    </View>
    <If when={sockets().length}>
      <View style={{ gap: 5, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
        <Text style={{ color: '#d7c18d', fontSize: 13 }}>{t('equipment.socketedItems') + ' · ' + sockets().length}</Text>
        {sockets().map(content => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <If when={images(socketIconId(content))}><Image src={images(socketIconId(content))!} style={{ width: 24, height: 24, objectFit: 'contain' }} /></If>
          <Text style={{ color: '#c2b59a', fontSize: 12 }}>{marketText(t, content.name) || t('equipment.emptySocket')}</Text>
        </View>)}
      </View>
    </If>
    <View style={{ gap: 4, paddingTop: 5, borderTopWidth: 1, borderColor: '#494231' }}>
      <Text style={{ color: '#d7c18d', fontSize: 13 }}>{t('common.equipmentDifference')}</Text>
      <If when={differenceStatus() === 'loading'}><Text style={{ color: '#a99e89', fontSize: 12 }}>{t('equipment.calculatingWithPoB2Progress')}</Text></If>
      <If when={differenceStatus() === 'error'}><Text style={{ color: '#e6a493', fontSize: 12 }}>{t('equipment.equipmentComparisonIsUnavailable')}</Text></If>
      <If when={differenceStatus() === 'ready'}>
        <Text style={{ color: '#c2b59a', fontSize: 12 }}>{operation()}</Text>
        <EquipmentChanges stats={difference()?.changedStats ?? []} t={t} />
      </If>
    </View>
  </View>
}

export function EquipmentChanges(props: { stats: EquipmentSlotDiff['changedStats']; t: Translate }) {
  const { t } = props
  const language = t.language
  return <View style={{ gap: 4 }}>
    <If when={!props.stats.length}><Text style={{ color: '#a99e89', fontSize: 12 }}>{t('equipment.noDisplayedChanges')}</Text></If>
    {props.stats.map(stat => <Text style={{ fontSize: 12, color: stat.color === 'positive' ? '#a6c985' : '#e09b8e' }}>
      {(stat.actor === 'minion' ? t('equipment.minionPrefix') : '')
        + formatEquipmentDifference(stat, language()) + ' ' + translateCalculationLabel(stat.label, language())}
    </Text>)}
  </View>
}
