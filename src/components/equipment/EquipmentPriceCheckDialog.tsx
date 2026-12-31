import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertTriangle, ArrowUpRight, ChevronDown, Home, LoaderCircle, Search, X } from 'lucide-react'
import type {
  MarketRealm,
  TradeFilterBoolean,
  TradeFilterRarity,
  TradePriceCheckCriteria,
  TradePriceCheckDraft,
  TradeListingPreview,
  TradeSearchResult,
  TradeXiletradeFilters,
} from '@/types/market'
import { XILETRADE_DEFAULT_LISTED_STATUS } from '@/types/market'
import { loadTranslations, normalizeDisplayTags, translateGameText } from '@/i18n/translationLoader'
import { translateEquipmentItemName } from '@/components/equipment/EquipmentItemInspector'
import { MARKET_AFFIX_TIER_PALETTE } from '@/engine/marketAffixTierPalette'
import { loadItemIconIndex, resolveItemIconName, type ItemIconIndex } from '@/engine/itemIcons'
import { findMarketNamedStatDescription, type Poe2dbNamedModifiersCatalog } from '@/engine/marketNamedStats'
import { loadMarketNamedModifiersCatalog, marketNamedStatDescriptionsForLanguage } from '@/engine/marketNamedStatsClient'
import { findMarketPassiveStatDescription, type PoE2PassiveModifiersCatalog } from '@/engine/marketPassiveStats'
import { loadMarketPassiveModifiersCatalog, marketPassiveStatLocale } from '@/engine/marketPassiveStatsClient'
import { ModifierPercentageSlider } from '@/priceCheck/ModifierPercentageSlider'
import { buildModifierCriteria, DEFAULT_MODIFIER_PERCENTAGE, defaultModifierSelection } from '@/priceCheck/modifierCriteria'
import { localizedPrice } from '@/priceCheck/priceFormatting'
import { formatUiNumber, uiText } from '@/i18n/uiLocale'
import { useTranslation } from '@/i18n/useTranslation'
import { createPortal } from 'react-dom'
import './EquipmentPriceCheckDialog.css'

type RangeKey = 'itemLevel' | 'quality' | 'requiredLevel'
type MiscKey = 'corrupted' | 'identified' | 'fractured' | 'crafted' | 'mutated' | 'desecrated' | 'veiled' | 'sanctified'

interface RangeValue { min: string; max: string }
type HideoutActionState = {
  status: 'busy' | 'sent' | 'error'
  message?: string
}

interface DialogFilters {
  rarity: TradeFilterRarity
  useBaseType: boolean
  ranges: Record<RangeKey, RangeValue>
  misc: Record<MiscKey, '' | TradeFilterBoolean>
  priceMin: string
  priceMax: string
  priceCurrency: string
  indexed: '' | '1day' | '3days' | '1week' | '2weeks'
}

const rangeKeys: RangeKey[] = ['itemLevel', 'quality', 'requiredLevel']
const miscKeys: MiscKey[] = ['corrupted', 'identified', 'fractured', 'crafted', 'mutated', 'desecrated', 'veiled', 'sanctified']

function createFilters(rarity: TradeFilterRarity = 'any'): DialogFilters {
  return {
    rarity,
    useBaseType: false,
    ranges: Object.fromEntries(rangeKeys.map((key) => [key, { min: '', max: '' }])) as DialogFilters['ranges'],
    misc: Object.fromEntries(miscKeys.map((key) => [key, ''])) as DialogFilters['misc'],
    priceMin: '',
    priceMax: '',
    priceCurrency: '',
    indexed: '',
  }
}

function numberValue(value: string): number | undefined {
  const parsed = Number(value)
  return value.trim() && Number.isFinite(parsed) ? parsed : undefined
}

function rangeValue(value: RangeValue) {
  const min = numberValue(value.min)
  const max = numberValue(value.max)
  return min == null && max == null ? undefined : { ...(min == null ? {} : { min }), ...(max == null ? {} : { max }) }
}

function toXiletradeFilters(filters: DialogFilters): TradeXiletradeFilters | undefined {
  const itemLevel = rangeValue(filters.ranges.itemLevel)
  const quality = rangeValue(filters.ranges.quality)
  const requiredLevel = rangeValue(filters.ranges.requiredLevel)
  const misc = Object.fromEntries(miscKeys.flatMap((key) => filters.misc[key] ? [[key, filters.misc[key]]] : [])) as NonNullable<TradeXiletradeFilters['misc']>
  const priceMin = numberValue(filters.priceMin)
  const priceMax = numberValue(filters.priceMax)
  const currency = filters.priceCurrency.trim()
  const trade = priceMin == null && priceMax == null && !currency && !filters.indexed
    ? undefined
    : {
      ...((priceMin != null || priceMax != null || currency) ? { price: { ...(priceMin == null ? {} : { min: priceMin }), ...(priceMax == null ? {} : { max: priceMax }), ...(currency ? { currency } : {}) } } : {}),
      ...(filters.indexed ? { indexed: filters.indexed } : {}),
    }
  if (!itemLevel && !quality && !requiredLevel && !Object.keys(misc).length && !trade && filters.rarity === 'any') return undefined
  return {
    rarity: filters.rarity,
    ...(itemLevel ? { itemLevel } : {}),
    ...(quality ? { quality } : {}),
    ...(requiredLevel ? { requiredLevel } : {}),
    ...(Object.keys(misc).length ? { misc } : {}),
    ...(trade ? { trade } : {}),
  }
}

function listingRarityLabel(rarity: TradeListingPreview['rarity'], l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  if (rarity === 'normal') return l('Normal', '普通', '普通', '일반')
  if (rarity === 'magic') return l('Magic', '魔法', '魔法', '마법')
  if (rarity === 'rare') return l('Rare', '稀有', '稀有', '희귀')
  if (rarity === 'unique') return l('Unique', '传奇', '傳奇', '고유')
  return l('Item', '装备', '裝備', '아이템')
}

function affixGroupLabel(kind: NonNullable<TradeListingPreview['affixGroups']>[number]['kind'], l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  if (kind === 'implicit') return l('Implicit', '固有', '固有', '고정')
  if (kind === 'prefix') return l('Prefix', '前缀', '前綴', '접두')
  if (kind === 'suffix') return l('Suffix', '后缀', '後綴', '접미')
  return l('Other', '其它', '其它', '기타')
}

function listingAffixGroups(listing: TradeListingPreview): NonNullable<TradeListingPreview['affixGroups']> {
  const excluded = new Set([listing.name, listing.baseType].filter((value): value is string => Boolean(value)))
  const seen = new Set<string>()
  const groups = (listing.affixGroups || []).map((group) => {
    const values: string[] = []
    const tierRanks: Array<number | null> = []
    group.values.forEach((value, index) => {
      if (!value || excluded.has(value) || seen.has(value)) return
      seen.add(value)
      values.push(value)
      tierRanks.push(group.tierRanks?.[index] ?? null)
    })
    return { ...group, values, tierRanks }
  }).filter((group) => group.values.length)
  if (groups.length) return groups
  const localAffixes = (listing as TradeListingPreview & { affixes?: string[] }).affixes
  const values = [...new Set(localAffixes || [])].filter((value) => value && !excluded.has(value))
  return values.length ? [{ kind: 'other', values }] : []
}

function statLabel(key: string, l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  const labels: Record<string, [string, string, string, string]> = {
    armour: ['Armour', '护甲', '護甲', '방어도'],
    evasion: ['Evasion', '闪避', '閃避', '회피'],
    energyShield: ['Energy Shield', '能量护盾', '能量護盾', '에너지 보호막'],
    runicWard: ['Runic Ward', '符文结界', '符文結界', '룬 결계'],
    block: ['Block', '格挡', '格擋', '막기'],
    spirit: ['Spirit', '精神', '精神', '정신'],
  }
  const label = labels[key]
  return label ? l(...label) : key
}

function sourceLabel(modifier: TradePriceCheckDraft['modifiers'][number], l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  if (modifier.group === 'rune') return l('Socketed', '镶嵌', '鑲嵌', '장착')
  if (modifier.group === 'enchant') return l('Enchant', '附魔', '附魔', '인챈트')
  if (modifier.group === 'implicit') return l('Base', '基底', '基底', '기본')
  if (modifier.affixKind === 'prefix') return l('Prefix', '前缀', '前綴', '접두어')
  if (modifier.affixKind === 'suffix') return l('Suffix', '后缀', '後綴', '접미어')
  return l('Modifier', '词缀', '詞綴', '속성')
}

function rangeLabel(key: RangeKey, l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  const labels: Record<RangeKey, [string, string, string, string]> = {
    itemLevel: ['Item level', '物品等级', '物品等級', '아이템 레벨'],
    quality: ['Quality', '品质', '品質', '품질'],
    requiredLevel: ['Required level', '需求等级', '需求等級', '요구 레벨'],
  }
  return l(...labels[key])
}

function miscLabel(key: MiscKey, l: (en: string, zhCN: string, zhTW: string, koKR: string) => string) {
  const labels: Record<MiscKey, [string, string, string, string]> = {
    corrupted: ['Corrupted', '腐化', '腐化', '타락'],
    identified: ['Identified', '已鉴定', '已鑑定', '감정됨'],
    fractured: ['Fractured', '分裂', '分裂', '분열'],
    crafted: ['Crafted', '打造', '製作', '제작'],
    mutated: ['Mutated', '变异', '變異', '변이'],
    desecrated: ['Desecrated', '亵渎', '褻瀆', '모독'],
    veiled: ['Unrevealed', '未揭示', '未揭示', '미공개'],
    sanctified: ['Sanctified', '圣化', '聖化', '성화'],
  }
  return l(...labels[key])
}

interface EquipmentPriceCheckDialogProps {
  raw: string
  realm: MarketRealm
  onClose: () => void
}

export function EquipmentPriceCheckDialog(props: EquipmentPriceCheckDialogProps) {
  return <EquipmentPriceCheckContent key={JSON.stringify([props.realm, props.raw])} {...props} />
}

function EquipmentPriceCheckContent({ raw, realm, onClose }: EquipmentPriceCheckDialogProps) {
  const { lang } = useTranslation()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const [draft, setDraft] = useState<TradePriceCheckDraft | null>(null)
  const [leagues, setLeagues] = useState<Array<{ id: string; text: string }>>([])
  const [leagueId, setLeagueId] = useState('')
  const [selectedModifiers, setSelectedModifiers] = useState<Record<string, boolean>>({})
  const [modifierPercentage, setModifierPercentage] = useState(DEFAULT_MODIFIER_PERCENTAGE)
  const [filters, setFilters] = useState<DialogFilters>(() => createFilters())
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [openingMarket, setOpeningMarket] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [result, setResult] = useState<TradeSearchResult | null>(null)
  const [itemIconIndex, setItemIconIndex] = useState<ItemIconIndex | null>(null)
  const [failedListingImages, setFailedListingImages] = useState<Record<string, { local?: true; remote?: true }>>({})
  const [hideoutActions, setHideoutActions] = useState<Record<string, HideoutActionState>>({})
  const [translationRevision, setTranslationRevision] = useState(0)
  const [namedModifierCatalog, setNamedModifierCatalog] = useState<Poe2dbNamedModifiersCatalog>()
  const [passiveModifierCatalog, setPassiveModifierCatalog] = useState<PoE2PassiveModifiersCatalog>()
  const mounted = useRef(false)

  useEffect(() => {
    let active = true
    void loadTranslations(lang).then(() => {
      if (active) setTranslationRevision((revision) => revision + 1)
    })
    return () => { active = false }
  }, [lang])

  useEffect(() => {
    let active = true
    void loadItemIconIndex().then((index) => {
      if (active) setItemIconIndex(index)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    void Promise.all([loadMarketNamedModifiersCatalog(), loadMarketPassiveModifiersCatalog()]).then(([namedCatalog, passiveCatalog]) => {
      if (!active) return
      setNamedModifierCatalog(namedCatalog)
      setPassiveModifierCatalog(passiveCatalog)
    }).catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  useEffect(() => {
    let active = true
    mounted.current = true
    Promise.all([
      window.pob2Market?.preparePriceCheck({ realm, target: { kind: 'raw', raw } }),
      window.pob2Market?.listLeagues(realm),
    ]).then(([nextDraft, nextLeagues]) => {
      if (!active) return
      if (!nextDraft || !nextLeagues) throw new Error('Price check service is unavailable')
      setDraft(nextDraft)
      setLeagues(nextLeagues)
      setLeagueId(nextLeagues[0]?.id || '')
      setFilters(createFilters(nextDraft.xiletradeDefaultRarity || 'any'))
      setSelectedModifiers(defaultModifierSelection(nextDraft.modifiers))
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason))
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => {
      active = false
      mounted.current = false
    }
  }, [raw, realm])

  const selectedCount = Object.values(selectedModifiers).filter(Boolean).length
  const updateRange = (key: RangeKey, side: 'min' | 'max', value: string) => setFilters((current) => ({ ...current, ranges: { ...current.ranges, [key]: { ...current.ranges[key], [side]: value } } }))

  const runSearch = async () => {
    const market = window.pob2Market
    if (!draft || !leagueId || searching || openingMarket || !market) return
    setSearching(true)
    setSearchError(null)
    setResult(null)
    setHideoutActions({})
    const xiletrade = toXiletradeFilters(filters)
    const criteria: TradePriceCheckCriteria = {
      listedStatus: XILETRADE_DEFAULT_LISTED_STATUS,
      useBaseType: filters.useBaseType,
      modifiers: buildModifierCriteria(draft.modifiers, selectedModifiers, modifierPercentage),
      ...(xiletrade ? { xiletrade } : {}),
    }
    try {
      const nextResult = await market.runPriceCheck({ realm, target: { kind: 'raw', raw }, leagueId, criteria, previewListings: true })
      if (mounted.current) setResult(nextResult)
    } catch (reason) {
      if (mounted.current) setSearchError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (mounted.current) setSearching(false)
    }
  }

  const visitHideout = async (listingId: string) => {
    const market = window.pob2Market
    if (!market || !result?.priceCheckContextId || hideoutActions[listingId]?.status === 'busy') return
    setHideoutActions((current) => ({ ...current, [listingId]: { status: 'busy' } }))
    try {
      const visitResult = await market.visitPriceCheckHideout(result.priceCheckContextId, listingId)
      if (!visitResult.ok) {
        setHideoutActions((current) => ({
          ...current,
          [listingId]: {
            status: 'error',
            message: l('The game is offline. Enter the game and try again.', '???????????????', '???????????????', '??? ??? ??? ????. ??? ??? ? ?? ?????.'),
          },
        }))
        return
      }
      setHideoutActions((current) => ({
        ...current,
        [listingId]: {
          status: 'sent',
          message: l('Hideout request sent', '??????????', '??????????', '??? ?? ??? ?????'),
        },
      }))
    } catch (reason) {
      const expired = reason instanceof Error && reason.message === 'Price check listing has expired'
      setHideoutActions((current) => ({
        ...current,
        [listingId]: {
          status: 'error',
          message: expired
            ? l('This listing has expired. Run the price check again.', '??????????????', '??????????????', '? ??? ???????. ??? ?? ?????.')
            : l('Unable to send the hideout request. Try again.', '????????????????', '????????????????', '??? ?? ??? ??? ?????. ?? ?????.'),
        },
      }))
    }
  }

  const openMarket = async () => {
    const market = window.pob2Market
    if (!result || openingMarket || !market) return
    setOpeningMarket(true)
    setSearchError(null)
    try {
      await market.openPriceCheckSearch(realm, result.url)
      if (mounted.current) onClose()
    } catch (reason) {
      if (mounted.current) setSearchError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (mounted.current) setOpeningMarket(false)
    }
  }

  const total = result ? formatUiNumber(result.total, lang) : ''
  const preview = result?.preview ?? []
  const displayText = (value: string) => normalizeDisplayTags(translateGameText(value, lang))
  const displayDraftName = draft
    ? lang === 'zh-rCN' && draft.localizedName ? normalizeDisplayTags(draft.localizedName) : displayText(draft.name)
    : ''
  const displayDraftBaseType = draft
    ? lang === 'zh-rCN' && draft.localizedBaseType ? normalizeDisplayTags(draft.localizedBaseType) : displayText(draft.baseType)
    : ''
  const namedStatDescriptions = useMemo(
    () => marketNamedStatDescriptionsForLanguage(namedModifierCatalog, lang),
    [lang, namedModifierCatalog],
  )

  return createPortal(
    <div className="equipment-price-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="equipment-price-dialog" role="dialog" aria-modal="true" aria-labelledby="equipment-price-dialog-title">
        <header className="equipment-price-dialog-header">
          <div className="equipment-price-dialog-heading">
            <h2 id="equipment-price-dialog-title">{l('Price check', '装备查价', '裝備查價', '아이템 가격 확인')}</h2>
            <p>{draft ? `${displayDraftName}${displayDraftBaseType && displayDraftBaseType !== displayDraftName ? ` · ${displayDraftBaseType}` : ''}` : l('Preparing item data…', '正在准备装备数据…', '正在準備裝備資料…', '아이템 데이터 준비 중…')}</p>
          </div>
          {draft && <div className="equipment-price-dialog-header-controls">
            <label className="equipment-price-dialog-league-control"><span>{l('League', '赛季', '賽季', '리그')}</span><select value={leagueId} onChange={(event) => setLeagueId(event.target.value)}><option value="">{l('Select league', '选择赛季', '選擇賽季', '리그 선택')}</option>{leagues.map((league) => <option key={league.id} value={league.id}>{league.text}</option>)}</select></label>
            <label className="equipment-price-dialog-check"><input type="checkbox" checked={filters.useBaseType} onChange={(event) => setFilters((current) => ({ ...current, useBaseType: event.target.checked }))} /><span>{l('Match base type', '匹配底材', '匹配基底', '베이스 유형 일치')}</span></label>
            <div className="equipment-price-dialog-advanced-anchor">
              <button type="button" className="equipment-price-dialog-advanced-toggle" onClick={() => setAdvancedOpen((value) => !value)} aria-expanded={advancedOpen} aria-controls="equipment-price-dialog-advanced"><span>{l('More filters', '更多筛选', '更多篩選', '추가 필터')}</span><ChevronDown className={advancedOpen ? 'open' : ''} /></button>
              {advancedOpen && <section id="equipment-price-dialog-advanced" className="equipment-price-dialog-advanced">
                <label><span>{l('Rarity', '稀有度', '稀有度', '희귀도')}</span><select value={filters.rarity} onChange={(event) => setFilters((current) => ({ ...current, rarity: event.target.value as TradeFilterRarity }))}><option value="any">{l('Any', '全部', '全部', '모두')}</option><option value="normal">{l('Normal', '普通', '普通', '일반')}</option><option value="magic">{l('Magic', '魔法', '魔法', '마법')}</option><option value="rare">{l('Rare', '稀有', '稀有', '희귀')}</option><option value="unique">{l('Unique', '传奇', '傳奇', '고유')}</option><option value="nonunique">{l('Any non-unique', '任意非传奇', '任意非傳奇', '고유 제외')}</option></select></label>
                {rangeKeys.map((key) => <label key={key} className="equipment-price-dialog-range"><span>{rangeLabel(key, l)}</span><input placeholder={l('Min', '最小', '最小', '최소')} value={filters.ranges[key].min} onChange={(event) => updateRange(key, 'min', event.target.value)} /><input placeholder={l('Max', '最大', '最大', '최대')} value={filters.ranges[key].max} onChange={(event) => updateRange(key, 'max', event.target.value)} /></label>)}
                <label className="equipment-price-dialog-range"><span>{l('Price', '价格', '價格', '가격')}</span><input placeholder={l('Min', '最小', '最小', '최소')} value={filters.priceMin} onChange={(event) => setFilters((current) => ({ ...current, priceMin: event.target.value }))} /><input placeholder={l('Max', '最大', '最大', '최대')} value={filters.priceMax} onChange={(event) => setFilters((current) => ({ ...current, priceMax: event.target.value }))} /></label>
                <label><span>{l('Currency', '货币', '貨幣', '통화')}</span><input placeholder="chaos" value={filters.priceCurrency} onChange={(event) => setFilters((current) => ({ ...current, priceCurrency: event.target.value }))} /></label>
                <label><span>{l('Indexed', '上架时间', '上架時間', '등록 기간')}</span><select value={filters.indexed} onChange={(event) => setFilters((current) => ({ ...current, indexed: event.target.value as DialogFilters['indexed'] }))}><option value="">{l('Any time', '不限', '不限', '제한 없음')}</option><option value="1day">{l('Last day', '最近 1 天', '最近 1 天', '최근 1일')}</option><option value="3days">{l('Last 3 days', '最近 3 天', '最近 3 天', '최근 3일')}</option><option value="1week">{l('Last week', '最近 1 周', '最近 1 週', '최근 1주')}</option><option value="2weeks">{l('Last 2 weeks', '最近 2 周', '最近 2 週', '최근 2주')}</option></select></label>
                <div className="equipment-price-dialog-misc">{miscKeys.map((key) => <label key={key}><span>{miscLabel(key, l)}</span><select value={filters.misc[key]} onChange={(event) => setFilters((current) => ({ ...current, misc: { ...current.misc, [key]: event.target.value as '' | TradeFilterBoolean } }))}><option value="">{l('Any', '全部', '全部', '모두')}</option><option value="true">{l('Yes', '是', '是', '예')}</option><option value="false">{l('No', '否', '否', '아니오')}</option></select></label>)}</div>
              </section>}
            </div>
          </div>}
          <div className="equipment-price-dialog-header-actions">
            <button type="button" className="equipment-price-dialog-search" disabled={!draft || !leagueId || searching || openingMarket} onClick={() => void runSearch()}>
              <Search />{searching ? l('Searching…', '查价中…', '查價中…', '검색 중…') : l('Price check', '查价', '查價', '가격 확인')}
            </button>
            {result && <button type="button" className="equipment-price-dialog-market" disabled={openingMarket} onClick={() => void openMarket()}>
              {openingMarket ? l('Opening…', '正在打开…', '正在開啟…', '여는 중…') : l('View in Trade Center', '在集市增强中查看', '在市集增強中查看', '거래소에서 보기')}
              <ArrowUpRight />
            </button>}
            <button type="button" className="equipment-price-dialog-close" onClick={onClose} aria-label={l('Close', '关闭', '關閉', '닫기')}><X /></button>
          </div>
        </header>
        <div className="equipment-price-dialog-body">
          <section className="equipment-price-dialog-filters" aria-labelledby="equipment-price-filters-title">
            <h3 id="equipment-price-filters-title" className="equipment-price-dialog-pane-title">{l('Modifiers and filters', '词缀与筛选', '詞綴與篩選', '속성 및 필터')}</h3>
            {error && <div className="equipment-price-dialog-error" role="alert"><AlertTriangle /><span>{error}</span></div>}
            {busy && !draft && <div className="equipment-price-dialog-loading" role="status"><LoaderCircle /><span>{l('Reading item modifiers…', '正在读取装备词缀…', '正在讀取裝備詞綴…', '아이템 속성 읽는 중…')}</span></div>}
            {draft && <>
              <div className="equipment-price-dialog-summary"><span>{l(`${selectedCount} modifiers selected`, `已选 ${selectedCount} 条词缀`, `已選 ${selectedCount} 條詞綴`, `${selectedCount}개 속성 선택`)}</span><button type="button" onClick={() => setSelectedModifiers(defaultModifierSelection(draft.modifiers))}>{l('Select searchable', '选择可匹配词缀', '選擇可匹配詞綴', '일치 가능한 속성 선택')}</button></div>
              <ModifierPercentageSlider language={lang} percentage={modifierPercentage} onChange={setModifierPercentage} />
              <div className="equipment-price-dialog-modifiers">{draft.modifiers.map((modifier) => {
                const lines = modifier.localizedLines?.length && lang === 'zh-rCN' ? modifier.localizedLines : modifier.lines
                return <div className={`equipment-price-dialog-modifier${modifier.searchable ? '' : ' unavailable'}`} key={modifier.id}>
                  <label className="equipment-price-dialog-modifier-main"><input type="checkbox" disabled={!modifier.searchable} checked={Boolean(selectedModifiers[modifier.id])} onChange={(event) => {
                    const { checked } = event.currentTarget
                    setSelectedModifiers((current) => ({ ...current, [modifier.id]: checked }))
                  }} /><span className="equipment-price-dialog-modifier-copy"><em>{sourceLabel(modifier, l)}</em><span>{lines.map((line) => normalizeDisplayTags(translateGameText(line, lang))).join(' / ')}{modifier.alternativeCount ? <small>{l(`${modifier.alternativeCount} variants`, `${modifier.alternativeCount} 种变体`, `${modifier.alternativeCount} 種變體`, `${modifier.alternativeCount}개 변형`)}</small> : null}</span></span></label>
                  {!modifier.searchable && <small className="equipment-price-dialog-no-match">{l('No match', '无法匹配', '無法匹配', '일치 없음')}</small>}
                </div>
              })}</div>
            </>}
          </section>
          <section className="equipment-price-dialog-results" aria-labelledby="equipment-price-results-title" aria-busy={searching}>
            <div className="equipment-price-dialog-results-header">
              <h3 id="equipment-price-results-title" className="equipment-price-dialog-pane-title">{l('Search results', '搜索结果', '搜尋結果', '검색 결과')}</h3>
              {result && <span role="status">{l(`${total} matches`, `共 ${total} 条结果`, `共 ${total} 筆結果`, `${total}개 결과`)}</span>}
            </div>
            {searchError && <div className="equipment-price-dialog-error" role="alert"><AlertTriangle /><span>{searchError}</span></div>}
            {searching && <div className="equipment-price-dialog-loading" role="status"><LoaderCircle /><span>{l('Searching the market…', '正在搜索集市…', '正在搜尋市集…', '거래소 검색 중…')}</span></div>}
            {!searching && !searchError && !result && <p className="equipment-price-dialog-result-message">{l('Choose your filters and run a price check to see listings here.', '选好条件后点击查价，即可在这里查看挂单。', '選好條件後點擊查價，即可在這裡查看刊登。', '필터를 선택하고 가격을 확인하면 여기에 매물이 표시됩니다.')}</p>}
            {result?.total === 0 && <p className="equipment-price-dialog-result-message">{l('No listings match these filters.', '没有符合查询条件的挂单。', '沒有符合查詢條件的刊登。', '조건에 일치하는 매물이 없습니다.')}</p>}
            {result && result.total > 0 && preview.length === 0 && <p className="equipment-price-dialog-result-message">{l('Listing details are unavailable. Open this search in Trade Center to view results.', '暂时无法加载挂单详情，可在集市增强中查看这次搜索。', '暫時無法載入刊登詳情，可在市集增強中查看這次搜尋。', '매물 상세를 불러올 수 없습니다. 거래소에서 결과를 확인할 수 있습니다.')}</p>}
            {preview.length > 0 && <>
              <div className="equipment-price-dialog-listings">
                {preview.map((listing) => {
                  const rarity = listing.rarity || 'other'
                  const itemName = listing.name ? normalizeDisplayTags(translateEquipmentItemName(listing.name, rarity, lang)) : ''
                  const baseType = listing.baseType ? displayText(listing.baseType) : ''
                  const localIconUrl = [listing.baseType, listing.name]
                    .map((value) => value ? resolveItemIconName(value, itemIconIndex) : undefined)
                    .find((value): value is string => Boolean(value))
                  const remoteIconUrl = listing.iconUrl && /^https?:\/\//iu.test(listing.iconUrl) ? listing.iconUrl : undefined
                  const failedImageSources = failedListingImages[listing.id] || {}
                  const iconUrl = localIconUrl && !failedImageSources.local
                    ? localIconUrl
                    : remoteIconUrl && !failedImageSources.remote
                      ? remoteIconUrl
                      : undefined
                  const iconSource = iconUrl === localIconUrl && localIconUrl ? 'local' : 'remote'
                  const defenseStats = listing.defenseStats ? Object.entries(listing.defenseStats).filter(([, value]) => value != null) : []
                  const affixGroups = listingAffixGroups(listing)
                  const hideoutAction = hideoutActions[listing.id]
                  const canVisitHideout = Boolean(listing.hideoutAvailable && result?.priceCheckContextId)
                  return <article className={`equipment-price-dialog-listing-card rarity-${rarity}`} key={`${listing.id}:${translationRevision}`}>
                    <div className="equipment-price-dialog-listing-topline">
                      <div className="equipment-price-dialog-listing-identity">
                        <div className="equipment-price-dialog-listing-icon" aria-hidden="true">
                          {iconUrl ? <img src={iconUrl} alt="" loading="lazy" onError={() => setFailedListingImages((current) => ({
                            ...current,
                            [listing.id]: { ...current[listing.id], [iconSource]: true },
                          }))} /> : <span>{(itemName || baseType || '?').slice(0, 1)}</span>}
                        </div>
                        <div className="equipment-price-dialog-listing-item">
                          <strong>{itemName || baseType}</strong>
                          {itemName && baseType && itemName !== baseType && <span>{baseType}</span>}
                          <em>{listingRarityLabel(listing.rarity, l)}</em>
                        </div>
                      </div>
                      <span className="equipment-price-dialog-listing-price">{localizedPrice(listing.price ?? undefined, lang, l)}</span>
                    </div>
                    {canVisitHideout && <div className="equipment-price-dialog-listing-actions">
                      <button
                        type="button"
                        className={`equipment-price-dialog-hideout${hideoutAction?.status === 'sent' ? ' sent' : ''}`}
                        disabled={hideoutAction?.status === 'busy' || hideoutAction?.status === 'sent'}
                        onClick={() => void visitHideout(listing.id)}
                        title={l('Visit hideout', '?????', '?????', '??? ??')}
                      >
                        {hideoutAction?.status === 'busy' ? <LoaderCircle className="spinning" /> : <Home />}
                        <span>{hideoutAction?.status === 'busy'
                          ? l('Sending?', '????', '????', '??? ??')
                          : hideoutAction?.status === 'sent'
                            ? l('Sent', '???', '???', '???')
                            : l('Visit hideout', '?????', '?????', '??? ??')}</span>
                      </button>
                      {hideoutAction?.message && <span className={`equipment-price-dialog-hideout-status ${hideoutAction.status}`} role={hideoutAction.status === 'error' ? 'alert' : 'status'}>{hideoutAction.message}</span>}
                    </div>}
                    {listing.weaponStats && <div className="equipment-price-dialog-listing-stats equipment-price-dialog-weapon-stats">
                      <span>{l('DPS', '每秒伤害', '每秒傷害', '초당 피해')}</span><strong>{formatUiNumber(listing.weaponStats.totalDps, lang)}</strong>
                      {listing.weaponStats.physicalDps != null && <small>{l('Physical', '物理', '物理', '물리')} {formatUiNumber(listing.weaponStats.physicalDps, lang)}</small>}
                      {listing.weaponStats.elementalDps != null && <small>{l('Elemental', '元素', '元素', '원소')} {formatUiNumber(listing.weaponStats.elementalDps, lang)}</small>}
                      {listing.weaponStats.chaosDps != null && <small>{l('Chaos', '混沌', '混沌', '카오스')} {formatUiNumber(listing.weaponStats.chaosDps, lang)}</small>}
                    </div>}
                    {defenseStats.length > 0 && <div className="equipment-price-dialog-listing-stats equipment-price-dialog-defense-stats">
                      {defenseStats.map(([key, value]) => <span key={key}><b>{statLabel(key, l)}</b><strong>{formatUiNumber(value as number, lang)}</strong></span>)}
                    </div>}
                    {listing.summaryStats && listing.summaryStats.length > 0 && <div className="equipment-price-dialog-listing-summary">
                      {listing.summaryStats.map((line, index) => <span key={`${line}:${index}`}>{displayText(line)}</span>)}
                    </div>}
                    {listing.detailLines && listing.detailLines.length > 0 && <div className="equipment-price-dialog-listing-details">
                      {listing.detailLines.map((line, index) => <span key={`${line}:${index}`}>{displayText(line)}</span>)}
                    </div>}
                    {affixGroups.length > 0 && <div className="equipment-price-dialog-affix-groups" aria-label={l('Item modifiers', '装备词条', '裝備詞綴', '아이템 속성')}>
                      {affixGroups.map((group) => <div className={`equipment-price-dialog-affix-group affix-group-${group.kind}`} key={group.kind}>
                        {group.values.map((line, lineIndex) => {
                          const tierRank = group.tierRanks?.[lineIndex]
                          const palette = tierRank != null ? MARKET_AFFIX_TIER_PALETTE[Math.min(tierRank, MARKET_AFFIX_TIER_PALETTE.length - 1)] : undefined
                          const tierStyle = palette ? {
                            '--affix-tier-color': palette.color,
                            '--affix-tier-background': palette.background,
                            '--affix-tier-border': palette.border,
                            '--affix-tier-glow': palette.glow,
                          } as CSSProperties : undefined
                          const namedDescription = findMarketNamedStatDescription(namedStatDescriptions, [line])
                          const passiveDescription = namedDescription
                            ? undefined
                            : findMarketPassiveStatDescription(passiveModifierCatalog, marketPassiveStatLocale(lang), [line])
                          const description = namedDescription || passiveDescription
                          return <span className={`equipment-price-dialog-affix-line${palette ? ' has-tier' : ''}`} style={tierStyle} key={`${line}-${lineIndex}`}>
                            <span className="equipment-price-dialog-affix-label">{affixGroupLabel(group.kind, l)}{tierRank != null && ` T${tierRank}`}</span>
                            <span className="equipment-price-dialog-affix-copy">
                              <span className="equipment-price-dialog-affix-text">{displayText(line)}</span>
                              {description && <span className="equipment-price-dialog-affix-description">{description}</span>}
                            </span>
                          </span>
                        })}
                      </div>)}
                    </div>}
                  </article>
                })}
              </div>
              {result && result.total > preview.length && <p className="equipment-price-dialog-preview-count">{l(`Showing ${preview.length} listings`, `已显示 ${preview.length} 条挂单`, `已顯示 ${preview.length} 筆刊登`, `매물 ${preview.length}개 표시`)}</p>}
            </>}
          </section>
        </div>
        <footer className="equipment-price-dialog-footer">
          <button type="button" className="equipment-price-dialog-cancel" onClick={onClose}>{l('Close', '关闭', '關閉', '닫기')}</button>
        </footer>
      </section>
    </div>,
    document.body,
  )
}
