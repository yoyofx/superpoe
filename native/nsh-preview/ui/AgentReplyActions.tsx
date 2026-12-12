import { View } from 'nsh'
import type { AgentAction, AgentEquipmentComparison } from '@/types/agent'
import type { EquipmentCollectionRoot, MarketRealm } from '@/types/market'
import { AgentEquipmentReport } from './AgentEquipmentComparison'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

function sourceName(t: Translate, root: EquipmentCollectionRoot, realm: MarketRealm) {
  if (root === 'custom') return t('Custom items', '自定义装备', '自訂裝備', '사용자 지정 장비')
  if (root === 'build') return t('Build equipment', '构筑装备', '構築裝備', '빌드 장비')
  return realm === 'cn' ? t('China favorites', '国服收藏', '國服收藏', '중국 즐겨찾기')
    : t('Global favorites', '国际服收藏', '國際服收藏', '글로벌 즐겨찾기')
}

const roots = ['custom', 'build', 'market'] as const
export function AgentLibraryAccess(props: {
  t: Translate; realm: MarketRealm; root?: EquipmentCollectionRoot; disabled: boolean; select: (root?: EquipmentCollectionRoot) => void
}) {
  const { t } = props
  return <View style={row}>
    <Caption value={t('Allow this chat to search one library:', '允许本会话搜索一个装备来源：', '允許本對話搜尋一個裝備來源：', '이 대화에 허용할 보관함:')} />
    {roots.map(root => <Action label={t('Allow: ', '授权：', '授權：', '허용: ') + sourceName(t, root, props.realm)}
      selected={props.root === root} disabled={props.disabled} onPress={() => props.select(props.root === root ? undefined : root)} />)}
    <Action label={t('No library access', '禁止读取装备库', '禁止讀取裝備庫', '보관함 접근 금지')}
      selected={!props.root} disabled={props.disabled} onPress={() => props.select(undefined)} />
  </View>
}

function label(t: Translate, action: AgentAction, realm: MarketRealm) {
  switch (action.kind) {
    case 'library': return sourceName(t, action.root, realm) + ' · ' + action.query
    case 'skill': return t('Review skills', '查看技能', '查看技能', '스킬 보기') + (action.groupId ? ' · ' + action.groupId : '')
    case 'analysis': return action.page === 'structure' ? t('Damage structure', '伤害结构', '傷害結構', '피해 구조') : t('Attribute investment', '属性收益', '屬性收益', '속성 투자')
    case 'passive': return t('View passive: ', '查看天赋：', '查看天賦：', '패시브 보기: ') + action.nodeId
    case 'equipment': return t('Review equipment', '查看装备', '查看裝備', '장비 보기') + (action.slotName ? ' · ' + action.slotName : '')
    case 'update': return t('Preview source update', '预览来源更新', '預覽來源更新', '원본 업데이트 미리보기') + (action.sections.length ? ' · ' + action.sections.join(', ') : '')
    default: return (action.kind === 'price-check' ? t('Price draft', '查价草稿', '查價草稿', '가격 초안') : t('Find better draft', '找到更好草稿', '尋找更好草稿', '더 나은 장비 초안'))
      + ' · ' + action.slotName + ' · ' + realm + (action.maxPrice ? ' ≤ ' + action.maxPrice : '') + (action.currency ? ' ' + action.currency : '')
  }
}

export function AgentReplyActions(props: {
  t: Translate; actions: AgentAction[]; comparisons: AgentEquipmentComparison[]; realm: MarketRealm; root?: EquipmentCollectionRoot
  disabled: boolean; open: (action: AgentAction) => void
}) {
  const { t } = props
  return <View style={{ gap: 5 }}>
    <View style={row}>
      {props.actions.map(action => <Action label={label(t, action, props.realm)} disabled={props.disabled} onPress={() => props.open(action)} />)}
    </View>
    {props.comparisons.map(comparison => <AgentEquipmentReport t={t} slot={comparison.slotName ?? ''}
      candidates={comparison.candidates.map(candidate => candidate.result)}
      origins={comparison.candidates.map(candidate => ({ name: candidate.name ?? '', source: props.root ? sourceName(t, props.root, props.realm) : '' }))} />)}
  </View>
}
