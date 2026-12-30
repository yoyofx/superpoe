import { List, Text, View } from 'nsh'
import type { Language } from '@/i18n/translationLoader'
import { listingSeller, listingTime, type PriceListingDetail } from './agentTrade'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { marketModifierDescription } from './marketModifierDescription'
import { marketItem, marketModifier, marketProperty } from './marketTranslation'
import { Command } from './WorkbenchShell'

export function PriceListingDetails(props: {
  t: Translate; language: Language; detail: PriceListingDetail; base: string; quote: string; onClose: () => void;
  actions?: { onFavorite: () => void; onOpenMarket: () => void; onVisit: () => void; locked: boolean; canVisit: boolean };
}) {
  const { t } = props
  const lines = () => {
    const detail = props.detail
    const rarity = {
      normal: t('node.type.normal'), magic: t('market.magic'), rare: t('market.rare'),
      unique: t('price.item.unique'), uniquefoil: t('market.uniquefoil'),
    }
    const groups = {
      implicit: t('price.implicit'), enchant: t('price.enchant'),
      rune: t('market.group.rune'), fractured: t('common.fractured'),
      explicit: t('price.explicit'), crafted: t('price.crafted'),
      desecrated: t('price.desecrated'), mutated: t('market.mutated'),
    }
    return [
      marketItem(t, detail.name, detail.baseType ?? props.base),
      detail.rarity ? rarity[detail.rarity] + ' · ' + props.quote : props.quote,
      listingSeller(t, detail),
      detail.itemLevel !== undefined && t('common.itemLevelLabel') + detail.itemLevel,
      detail.socketCount !== undefined && t('common.socketsLabel') + detail.socketCount,
      detail.identified === false && t('price.unidentified'),
      detail.corrupted === true && t('price.corrupted'),
      ...detail.properties.map(text => marketProperty(t, text)),
      ...(detail.requirements.length ? [t('price.requirements'), ...detail.requirements.map(text => marketProperty(t, text))] : []),
      ...detail.modifiers.flatMap(group => [groups[group.kind], ...group.lines.flatMap(text =>
        [marketModifier(t, text), marketModifierDescription(props.language, text)])]),
      listingTime(t, detail.indexedAt),
    ].filter((line): line is string => typeof line === 'string' && !!line).map((text, index) => ({ text, index }))
  }
  return <View style={{ gap: 8, backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333', padding: 9 }}>
    <View style={{ ...row, justifyContent: 'space-between', paddingBottom: 7, borderBottomWidth: 1, borderColor: '#333333' }}>
      <Text style={{ color: '#ead5a9', fontSize: 15 }}>{t('common.listingDetails')}</Text>
      <Command compact icon="X" label={t('price.closeListingDetails')} onPress={props.onClose} />
    </View>
    <If when={!!props.actions}>
      <View style={row}>
        <Action label={t('price.favoriteListing')} disabled={props.actions!.locked} onPress={props.actions!.onFavorite} />
        <Action label={t('common.openInMarket')} disabled={props.actions!.locked} onPress={props.actions!.onOpenMarket} />
        <Action label={t('common.visitHideout')} disabled={props.actions!.locked || !props.actions!.canVisit} onPress={props.actions!.onVisit} />
      </View>
    </If>
    <List each={lines()} keyExtractor={(line: { index: number }) => line.index.toString()} estimatedItemSize={26} style={{ height: 234, backgroundColor: '#0c0e0b' }}>
      {(line: () => { text: string; index: number }) => <View style={{ paddingHorizontal: 9, paddingVertical: 3 }}>
        <Caption color={line().index === 0 ? '#e8d09d' : line().index === 1 ? '#cbb887' : '#d2d2d2'} value={line().text} />
      </View>}
    </List>
  </View>
}
