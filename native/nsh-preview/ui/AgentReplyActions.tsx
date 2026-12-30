import { View } from 'nsh'
import type { AgentAction, AgentEquipmentComparison } from '@/types/agent'
import type { EquipmentCollectionRoot, MarketRealm } from '@/types/market'
import { AgentEquipmentReport } from './AgentEquipmentComparison'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'

function sourceName(t: Translate, root: EquipmentCollectionRoot, realm: MarketRealm) {
  if (root === 'custom') return t('common.customItems')
  if (root === 'build') return t('agent.buildEquipment')
  return realm === 'cn' ? t('common.chinaFavorites')
    : t('common.globalFavorites')
}

const roots = ['custom', 'build', 'market'] as const
export function AgentLibraryAccess(props: {
  t: Translate; realm: MarketRealm; root?: EquipmentCollectionRoot; disabled: boolean; select: (root?: EquipmentCollectionRoot) => void
}) {
  const { t } = props
  return <View style={row}>
    <Caption value={t('agent.allowThisChatToSearchOneLibrary')} />
    {roots.map(root => <Action label={t('agent.allowLabel') + sourceName(t, root, props.realm)}
      selected={props.root === root} disabled={props.disabled} onPress={() => props.select(props.root === root ? undefined : root)} />)}
    <Action label={t('agent.noLibraryAccess')}
      selected={!props.root} disabled={props.disabled} onPress={() => props.select(undefined)} />
  </View>
}

function label(t: Translate, action: AgentAction, realm: MarketRealm) {
  switch (action.kind) {
    case 'library': return sourceName(t, action.root, realm) + ' · ' + action.query
    case 'skill': return t('agent.reviewSkills') + (action.groupId ? ' · ' + action.groupId : '')
    case 'analysis': return action.page === 'structure' ? t('common.damageStructure') : t('agent.attributeInvestment')
    case 'passive': return t('agent.viewPassiveLabel') + action.nodeId
    case 'equipment': return t('agent.reviewEquipment') + (action.slotName ? ' · ' + action.slotName : '')
    case 'update': return t('agent.previewSourceUpdate') + (action.sections.length ? ' · ' + action.sections.join(', ') : '')
    default: return (action.kind === 'price-check' ? t('agent.priceDraft') : t('agent.findBetterDraft'))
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
