import { cleanup, computed, host, signal, View } from 'nsh'
import { parseEquipmentObject } from '@/engine/equipment'
import { PAPER_DOLL_SLOTS } from '@/engine/paperDollLayout'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import { AgentEquipmentSlotPicker } from './AgentEquipmentComparison'
import { slotLabel } from './PaperDoll'
import { marketText } from './marketTranslation'
import { Action, Caption, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import type { FindBetterDraft } from './FindBetterPanel'
import { FindBetterQueryPreview, FindBetterWeights, type FindBetterQuery } from './FindBetterQueryPreview'

export type AgentSlotTradeContext = { session: ActiveBuildSession; revision: number; realm: MarketRealm }
export type AgentFindBetterDraft = Omit<FindBetterDraft, 'buildName' | 'prepared'> & { prepared: { realm: MarketRealm; body: FindBetterQuery } }

export interface AgentPriceDraft extends AgentSlotTradeContext {
  maxPrice?: number; currency?: string
  slot: string
  itemName: string
  baseType: string
  rarity: string
  text: string
}

function equippedTradeItems(session: ActiveBuildSession) {
  const equipment = parseEquipmentObject(session.object)
  const activeSet = equipment?.itemSets.find(set => set.id === equipment.activeItemSetId)
  if (!equipment || !activeSet) return []
  const weaponSet = activeSet.useSecondWeaponSet ? 2 : 1
  const inactiveWeapons = PAPER_DOLL_SLOTS.filter(slot => slot.weaponSet && slot.weaponSet !== weaponSet)
  return activeSet.slots.flatMap(slot => {
    const item = equipment.itemsById[slot.itemId]
    return slot.active && item?.raw && !inactiveWeapons.some(weapon => weapon.slotName === slot.name)
      ? [{ slotName: slot.name, item }] : []
  })
}

export async function prepareAgentTradeDraft(context: AgentSlotTradeContext,
  action: { slotName: string; kind: 'price-check' | 'find-better'; maxPrice?: number; currency?: string }): Promise<AgentPriceDraft | AgentFindBetterDraft> {
  const { session, revision, realm } = context
  const { slotName, maxPrice, currency } = action
  const entry = equippedTradeItems(session).find(item => item.slotName === slotName)
  if (!entry || session.revision !== revision) throw new Error('Equipment slot changed')
  const { id, name, baseType, rarity, raw } = entry.item
  if (action.kind === 'price-check') return { ...context, slot: slotName, itemName: name, baseType, rarity: rarity.toUpperCase(), text: raw, maxPrice, currency }
  const body = await host.call<FindBetterQuery>('build.generateTradeQuery', { xml: session.object.toXml(), slotName }, { timeout: 0 })
  if (maxPrice || currency) {
    const trade = body.query.filters.trade_filters
    body.query.filters.trade_filters = { disabled: false, filters: { ...trade?.filters, price: { max: maxPrice, option: currency } } }
  }
  return { session, revision, slotName, itemId: id, prepared: { realm, body } }
}

export function AgentPriceDraftIdentity(props: { draft: AgentPriceDraft; t: Translate }) {
  const { t } = props
  return <>
    <Caption value={t('agent.buildSlotLabel') + slotLabel(props.draft.slot, t) + ' · ' + marketText(t, props.draft.itemName)} />
    <Caption value={t('agent.baseTypeLabel') + marketText(t, props.draft.baseType) + ' · '
      + t('agent.rarityLabel') + marketText(t, props.draft.rarity)} />
  </>
}

export function AgentSlotTradeDraft(props: {
  context: AgentSlotTradeContext & { mode: 'price' | 'weighted' }; locked: boolean; t: Translate
  openPriceCheck: (draft: AgentPriceDraft) => void
  openFindBetter: (draft: AgentFindBetterDraft) => void
}) {
  const { t, context } = props
  const { session, revision, realm, mode } = context
  const slot = signal('')
  const body = signal<FindBetterQuery | null>(null)
  const weighting = signal(false)
  const failed = signal(false)
  let generation = 0
  cleanup(() => { generation += 1 })
  const items = computed(() => equippedTradeItems(session))
  const selected = computed(() => items().find(entry => entry.slotName === slot()))
  const draft = computed((): AgentPriceDraft | null => {
    const equipped = selected()
    if (!equipped) return null
    const { name, baseType, rarity, raw } = equipped.item
    return { session, revision, realm, slot: equipped.slotName, itemName: name, baseType, rarity: rarity.toUpperCase(), text: raw }
  })

  async function select(slotName: string) {
    if (props.locked) return
    slot.set(slotName)
    if (mode === 'price') return
    const ticket = ++generation
    body.set(null)
    failed.set(false)
    weighting.set(true)
    try {
      const snapshot = session.object.snapshot()
      if (snapshot.revision !== revision) return
      const query = await host.call('build.generateTradeQuery', { xml: snapshot.xml, slotName }, { timeout: 0 }) as FindBetterQuery
      if (ticket === generation) body.set(query)
    } catch {
      if (ticket === generation) failed.set(true)
    } finally {
      if (ticket === generation) weighting.set(false)
    }
  }

  function openDraft() {
    if (props.locked) return
    const equipment = draft()
    if (!equipment) return
    if (mode === 'price') return props.openPriceCheck(equipment)
    const query = body()
    const itemId = selected()?.item.id
    if (query && itemId) props.openFindBetter({ session, revision, slotName: equipment.slot, itemId, prepared: { realm, body: query } })
  }

  return <View style={{ gap: 5 }}>
    <Caption value={mode === 'price'
      ? t('agent.chooseAnEquippedSlotForThePriceDraft')
      : t('agent.chooseAnEquippedSlotForTheWeightedDraft')} />
    <AgentEquipmentSlotPicker t={t} slots={items().map(entry => entry.slotName)} slot={slot()}
      label={name => (mode === 'price' ? t('agent.priceDraftForPrefix')
        : t('agent.weightedDraftForPrefix')) + slotLabel(name, t)}
      disabled={props.locked} select={name => void select(name)} />
    <If when={!items().length}>
      <Caption value={t('agent.noEquipmentInTheActiveSet')} />
    </If>
    <If when={draft()}>
      <AgentPriceDraftIdentity draft={draft()!} t={t} />
    </If>
    <If when={draft() && mode === 'price'}>
      <Caption value={realm === 'cn'
        ? t('common.draftChina')
        : t('common.draftGlobal')} />
      <Caption value={t('agent.chooseTheLeagueInThePriceCheckNoAffixesOr')} />
    </If>
    <If when={weighting()}><Caption value={t('common.calculatingPoB2SearchWeightsProgress')} /></If>
    <If when={failed()}><Caption value={t('agent.pob2CouldNotGenerateAWeightedQueryForThisSlot')} /></If>
    <If when={body()}>
      <FindBetterWeights t={t} />
      <FindBetterQueryPreview t={t} realm={realm} body={body()!} />
    </If>
    <View style={row}>
      <Action label={mode === 'price' ? t('agent.openPriceCheckWithDraft')
        : t('agent.openFindBetterWithDraft')}
        disabled={props.locked || !draft() || (mode === 'weighted' && !body())} onPress={openDraft} />
    </View>
  </View>
}
