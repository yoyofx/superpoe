import { List, Text, View } from 'nsh'
import type { Language } from '@/i18n/translationLoader'
import { listingSeller, listingTime, type PriceListingDetail } from './agentTrade'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import { marketModifierDescription } from './marketModifierDescription'
import { Command } from './WorkbenchShell'

export function PriceListingDetails(props: {
  t: Translate; language: Language; detail: PriceListingDetail; base: string; quote: string; onClose: () => void;
  actions?: { onFavorite: () => void; onOpenMarket: () => void; onVisit: () => void; locked: boolean; canVisit: boolean };
}) {
  const { t } = props
  const lines = () => {
    const detail = props.detail
    const rarity = {
      normal: t('Normal', '普通', '普通', '일반'), magic: t('Magic', '魔法', '魔法', '마법'), rare: t('Rare', '稀有', '稀有', '희귀'),
      unique: t('Unique', '传奇', '傳奇', '고유'), uniquefoil: t('Foil Unique', '闪光传奇', '閃金傳奇', '포일 고유'),
    }
    const groups = {
      implicit: t('Implicit', '固有', '隱含', '고정'), enchant: t('Enchant', '附魔', '附魔', '인챈트'),
      rune: t('Rune', '符文', '符文', '룬'), fractured: t('Fractured', '分裂', '破裂', '분열'),
      explicit: t('Explicit', '显性词缀', '顯性詞綴', '명시'), crafted: t('Crafted', '打造', '工藝', '제작'),
      desecrated: t('Desecrated', '亵渎', '褻瀆', '신성 모독'), mutated: t('Mutated', '变异', '變異', '변이'),
    }
    return [
      [detail.name, detail.baseType ?? props.base].filter(Boolean).join(' · '),
      detail.rarity ? rarity[detail.rarity] + ' · ' + props.quote : props.quote,
      listingSeller(t, detail),
      detail.itemLevel !== undefined && t('Item level: ', '物品等级：', '物品等級：', '아이템 레벨: ') + detail.itemLevel,
      detail.socketCount !== undefined && t('Sockets: ', '插槽：', '插槽：', '홈: ') + detail.socketCount,
      detail.identified === false && t('Unidentified', '未鉴定', '未鑑定', '미확인'),
      detail.corrupted === true && t('Corrupted', '已腐化', '已汙染', '타락'),
      ...detail.properties,
      ...(detail.requirements.length ? [t('Requirements', '需求', '需求', '요구사항'), ...detail.requirements] : []),
      ...detail.modifiers.flatMap(group => [groups[group.kind], ...group.lines.flatMap(text =>
        [text, marketModifierDescription(props.language, text)])]),
      listingTime(t, detail.indexedAt),
    ].filter((line): line is string => typeof line === 'string' && !!line).map((text, index) => ({ text, index }))
  }
  return <View style={{ gap: 8, backgroundColor: '#101010', borderWidth: 1, borderColor: '#333333', padding: 9 }}>
    <View style={{ ...row, justifyContent: 'space-between', paddingBottom: 7, borderBottomWidth: 1, borderColor: '#333333' }}>
      <Text style={{ color: '#ead5a9', fontSize: 15 }}>{t('Listing details', '挂单详情', '刊登詳情', '매물 상세')}</Text>
      <Command compact icon="X" label={t('Close listing details', '关闭挂单详情', '關閉刊登詳情', '매물 상세 닫기')} onPress={props.onClose} />
    </View>
    <If when={!!props.actions}>
      <View style={row}>
        <Action label={t('Favorite listing', '收藏挂单', '收藏刊登', '매물 저장')} disabled={props.actions!.locked} onPress={props.actions!.onFavorite} />
        <Action label={t('Open in Market', '在集市打开', '在市集開啟', '거래소에서 열기')} disabled={props.actions!.locked} onPress={props.actions!.onOpenMarket} />
        <Action label={t('Visit hideout', '前往藏身处', '前往藏身處', '은신처 방문')} disabled={props.actions!.locked || !props.actions!.canVisit} onPress={props.actions!.onVisit} />
      </View>
    </If>
    <List each={lines()} keyExtractor={(line: { index: number }) => line.index.toString()} estimatedItemSize={26} style={{ height: 234, backgroundColor: '#0c0e0b' }}>
      {(line: () => { text: string; index: number }) => <View style={{ paddingHorizontal: 9, paddingVertical: 3 }}>
        <Caption color={line().index === 0 ? '#e8d09d' : line().index === 1 ? '#cbb887' : '#d2d2d2'} value={line().text} />
      </View>}
    </List>
  </View>
}
