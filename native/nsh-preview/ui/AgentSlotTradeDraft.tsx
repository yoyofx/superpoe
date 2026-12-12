import { cleanup, computed, host, signal, View } from 'nsh'
import { parseEquipmentObject } from '@/engine/equipment'
import { PAPER_DOLL_SLOTS } from '@/engine/paperDollLayout'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import { AgentEquipmentSlotPicker } from './AgentEquipmentComparison'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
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
    <Caption value={t('Build slot: ', '构筑槽位：', '構築欄位：', '빌드 슬롯: ') + props.draft.slot + ' · ' + props.draft.itemName} />
    <Caption value={t('Base type: ', '底材：', '基底：', '베이스 유형: ') + props.draft.baseType + ' · '
      + t('Rarity: ', '稀有度：', '稀有度：', '희귀도: ') + props.draft.rarity} />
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
      ? t('Choose an equipped slot for the price draft.', '选择已装备的槽位以生成查价草稿。', '選擇已裝備的欄位以產生查價草稿。', '가격 초안을 만들려면 장착 중인 슬롯을 선택하세요.')
      : t('Choose an equipped slot for the weighted draft.', '选择已装备的槽位以生成加权草稿。', '選擇已裝備的欄位以產生加權草稿。', '가중치 초안을 만들려면 장착 중인 슬롯을 선택하세요.')} />
    <AgentEquipmentSlotPicker t={t} slots={items().map(entry => entry.slotName)} slot={slot()}
      label={name => (mode === 'price' ? t('Price draft for ', '查价草稿槽位：', '查價草稿欄位：', '가격 초안 슬롯: ')
        : t('Weighted draft for ', '加权草稿槽位：', '加權草稿欄位：', '가중치 초안 슬롯: ')) + name}
      disabled={props.locked} select={name => void select(name)} />
    <If when={!items().length}>
      <Caption value={t('No equipment in the active set.', '当前装备组没有已装备物品。', '目前裝備組沒有已裝備物品。', '활성 장비 세트에 장착된 아이템이 없습니다.')} />
    </If>
    <If when={draft()}>
      <AgentPriceDraftIdentity draft={draft()!} t={t} />
    </If>
    <If when={draft() && mode === 'price'}>
      <Caption value={realm === 'cn'
        ? t('Draft: China', '草稿：国服', '草稿：國服', '초안: 중국 서버')
        : t('Draft: Global', '草稿：国际服', '草稿：國際服', '초안: 글로벌 서버')} />
      <Caption value={t('Choose the league in the price check. No affixes or optional filters are preselected.', '请在查价页填写赛季。草稿未预选词缀或其他可选筛选。', '請在查價頁填寫賽季。草稿未預選詞綴或其他可選篩選。', '가격 확인 화면에서 리그를 지정하세요. 속성이나 선택 필터는 미리 선택되지 않습니다.')} />
    </If>
    <If when={weighting()}><Caption value={t('Calculating PoB2 search weights…', '正在计算 PoB2 搜索权重…', '正在計算 PoB2 搜尋權重…', 'PoB2 검색 가중치 계산 중…')} /></If>
    <If when={failed()}><Caption value={t('PoB2 could not generate a weighted query for this slot.', 'PoB2 无法为此槽位生成加权查询。', 'PoB2 無法為此欄位產生加權查詢。', 'PoB2에서 이 슬롯의 가중 검색어를 생성하지 못했습니다.')} /></If>
    <If when={body()}>
      <FindBetterWeights t={t} />
      <FindBetterQueryPreview t={t} realm={realm} body={body()!} />
    </If>
    <View style={row}>
      <Action label={mode === 'price' ? t('Open price check with draft', '将草稿带入查价页', '將草稿帶入查價頁', '초안으로 가격 확인 열기')
        : t('Open Find better with draft', '将草稿带入「找到更好」', '將草稿帶入「尋找更好」', '초안으로 더 나은 장비 찾기 열기')}
        disabled={props.locked || !draft() || (mode === 'weighted' && !body())} onPress={openDraft} />
    </View>
  </View>
}
