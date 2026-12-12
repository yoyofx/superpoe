import { createReadTradeResultsTool, summarizeListingPrices } from './tradeResults.js'
import { defineAgentTool } from './toolRegistry.js'
import { compareEquipmentCandidates } from './skills/compareEquipment.js'
import { COMPARE_CANDIDATES_TOOL } from './skills/skillRegistry.js'
import { calculateSlotChange, tryOnEquipment, type EquipmentToolDependencies } from './tools/tryOnEquipment.js'
import type { AgentAction, AgentBuildSnapshot, AgentEquipmentComparison } from '../../types/agent.js'
import type { CurrencyMarketItem, CurrencyMarketSnapshot, CurrencyMarketState } from '../../types/currencyMarket.js'
import type { EquipmentCollectionRoot, EquipmentLibraryEntry, PriceCheckContextState } from '../../types/market.js'
import type { AttributeProbeBatchInput, AttributeProbeBatchResponse } from '../../types/calc.js'
import { PobBuildObject } from '../../engine/pobBuildObject.js'
import { parseSkillsXml } from '../../engine/skills.js'
import { getPowerStatValue } from '../../engine/calculationMetrics.js'

const roots = ['market', 'build', 'custom'] as const
const sections = ['build', 'tree', 'equipment', 'skills', 'other'] as const
const currencies = ['divine', 'exalted', 'chaos'] as const
const shortText = { type: 'string', minLength: 1, maxLength: 120 }
const rootParam = { type: 'string', enum: roots }
type Section = typeof sections[number]
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 120
const isRoot = (value: unknown): value is EquipmentCollectionRoot => roots.includes(value as EquipmentCollectionRoot)

type Candidate = Pick<EquipmentLibraryEntry, 'id' | 'collectionRoot' | 'folder'> & {
  view: Pick<EquipmentLibraryEntry['view'], 'name' | 'baseType'>; item: { raw: string }
}

type MarketQuotes = Pick<CurrencyMarketState, 'cacheStatus'> & {
  snapshot: Pick<CurrencyMarketSnapshot, 'realm' | 'source' | 'sourceLeague' | 'fetchedAt' | 'sourceUpdatedAt' | 'divineInExalted'> & {
    items: Pick<CurrencyMarketItem, 'id' | 'name' | 'englishName' | 'priceExalted' | 'priceDivine' | 'quality' | 'updatedAt'>[]
  }
}

export interface AgentWorkflowDependencies {
  listEquipment?: (root: EquipmentCollectionRoot, query: string) => Candidate[] | Promise<{ items: Candidate[]; count: number }>
  libraryRoot?: EquipmentCollectionRoot
  loadNodes?: () => Promise<AgentBuildSnapshot['nodes']>
  tradeDrafts?: boolean
  equipment?: EquipmentToolDependencies
  realm: () => 'global' | 'cn'
  lastTrade?: () => PriceCheckContextState | undefined
  findModifiers?: (query: string) => Promise<Array<{ id: string; text: string }>>
  currencyMarket?: () => Promise<MarketQuotes | undefined>
  localizeSkill?: (name: string, language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR') => string
  attributeProbeBatch?: (input: AttributeProbeBatchInput) => Promise<AttributeProbeBatchResponse>
  version?: string
}

export function createAgentWorkflowTools({ build, workflow, addAction, addComparison, signal, publishStage }: {
  build?: AgentBuildSnapshot
  workflow?: AgentWorkflowDependencies
  addAction: (action: AgentAction) => void
  addComparison: (comparison: AgentEquipmentComparison) => void
  signal: AbortSignal
  publishStage: () => void
}) {
  const tools = []
  const revealed = new Map<string, Candidate>()
  if (workflow?.currencyMarket) tools.push(defineAgentTool({
    name: 'read_currency_market',
    description: 'Read currency exchange quotes from the current realm. Pass a currency name, or omit it to get the Divine-to-Exalted reference rate. Includes source, date and quote quality.',
    parameters: { type: 'object', properties: { query: shortText }, additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'query') && (args.query === undefined || isText(args.query)) ? { query: args.query?.trim().toLowerCase() } : undefined, async ({ query }) => {
    try {
      const state = await workflow.currencyMarket?.()
      signal.throwIfAborted()
      if (!state) return { error: 'currency_market_unavailable' }
      const { source, realm, sourceLeague, fetchedAt, sourceUpdatedAt, divineInExalted, items } = state.snapshot
      const quotes = query ? items.filter((item) => [item.name, item.englishName, item.id].some((value) => value?.toLowerCase().includes(query))).slice(0, 10) : []
      return { source, realm, league: sourceLeague, fetchedAt, sourceUpdatedAt, cache: state.cacheStatus, divineInExalted,
        quotes: quotes.map(({ name, priceDivine, priceExalted, quality, updatedAt }) => ({ name, priceDivine, priceExalted, quality, updatedAt })) }
    } catch { signal.throwIfAborted(); return { error: 'currency_market_unavailable' } }
  }))
  if (workflow?.lastTrade) tools.push(createReadTradeResultsTool(() => {
    const state = workflow.lastTrade?.()
    if (!state || state.realm !== workflow.realm() || state.phase !== 'results' || !state.search) return undefined
    const prices = summarizeListingPrices(state.listings.flatMap(({ price }) => price ? [price] : []))
    const evaluated = state.listings.filter(({ candidateMetrics }) => candidateMetrics?.fullDpsDelta != null || candidateMetrics?.totalEhpDelta != null)
    const candidates = evaluated.slice(0, 8).map(({ item, price, tradeScore, candidateMetrics }) => ({ name: item.name || item.baseType, price, tradeScore, ...candidateMetrics }))
    return { source: 'PoE2 trade', mode: state.mode, item: state.draft?.name, realm: state.realm, league: state.searchedLeagueId,
      total: state.search.total, page: state.search.page, fetched: state.listings.length, assessed: evaluated.length, prices, candidates }
  }))

  if (workflow?.findModifiers) tools.push(defineAgentTool({
    name: 'lookup_trade_modifiers',
    description: 'Find exact stat texts and IDs in the current realm’s trade stat catalog. This is a stat name index, so detailed mechanics still need a PoE2DB or PoB2 source.',
    parameters: { type: 'object', properties: { query: shortText }, required: ['query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 1 && isText(args.query) ? args.query.trim() : undefined, async (query) => {
    const modifiers = await workflow.findModifiers?.(query)
    signal.throwIfAborted()
    return { realm: workflow.realm(), modifiers }
  }))
  const listEquipment = workflow?.listEquipment
  if (listEquipment) tools.push(defineAgentTool({
    name: 'search_equipment_library',
    description: 'Search one source in the local equipment library by item, base, modifier or folder name. Ask which source if ambiguous. Returns up to 12 candidate references and an editable library search.',
    parameters: { type: 'object', properties: { root: workflow?.libraryRoot ? { ...rootParam, enum: [workflow.libraryRoot] } : rootParam, query: shortText }, required: ['root', 'query'], additionalProperties: false },
  }, (args) => Object.keys(args).length === 2 && isRoot(args.root) && isText(args.query) ? { root: args.root, query: args.query.trim() } : undefined,
  async ({ root, query }) => {
    if (workflow?.libraryRoot && root !== workflow.libraryRoot) return { error: 'source_not_authorized' }
    const page = await listEquipment(root, query)
    signal.throwIfAborted()
    const { items: entries, count } = Array.isArray(page) ? { items: page, count: page.length } : page
    if (entries.some(entry => entry.collectionRoot !== root)) return { error: 'invalid_equipment_source' }
    const results = entries.slice(0, 12).map((entry) => {
      revealed.set(entry.id, entry)
      return { id: entry.id, name: entry.view.name || entry.view.baseType, base: entry.view.baseType, folder: entry.folder }
    })
    addAction({ kind: 'library', root, query })
    return { source: root, count, items: results }
  }))

  if (!build) return tools
  const slotParam = { ...shortText, description: 'Exact slot ID, such as Helmet, Ring 1, Ring 2 or Weapon 1' }
  tools.push(defineAgentTool({
    name: 'inspect_equipped_item',
    description: 'List occupied slots in the current weapon set, or inspect one slot and offer navigation. Pass no slotName to list slots.',
    parameters: { type: 'object', properties: { slotName: slotParam }, additionalProperties: false },
  }, (args) => Object.keys(args).every((key) => key === 'slotName') && (args.slotName === undefined || isText(args.slotName)) ? { slotName: args.slotName } : undefined,
  async ({ slotName }) => {
    const slots = (build.slots ?? []).filter((entry) => entry.raw && (!slotName || entry.name === slotName))
    if (slots.length === 1) addAction({ kind: 'equipment', slotName: slots[0].name })
    return { slots: slots.map(({ name, itemName }) => ({ name, itemName })) }
  }))

  const equipment = workflow?.equipment
  let candidateBudget = 3
  const skillGroups = () => parseSkillsXml(build.xml)
  tools.push(defineAgentTool({
    name: 'list_build_gems',
    description: 'Read the current socketed gem groups and the 1-based gem indexes for a temporary plan.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  }, (args) => !Object.keys(args).length ? true : undefined, async () => {
    const { activeSkillSetId, groups } = skillGroups()
    return { activeSkillSetId, groups: groups.slice(0, 30).map(({ id, gems }) => ({ groupId: id, gems: gems.map(({ name, enabled }, index) => ({ name, enabled, gemIndex: index + 1 })) })) }
  }))
  if (equipment) {
    tools.push(defineAgentTool({
      name: 'simulate_build_plan',
      description: 'When explicitly requested, calculate a combined temporary plan: one revealed warehouse replacement, one existing gem toggle, and/or a different calculation mode. Get gem indexes from list_build_gems. Only valid slot replacements and existing gems are allowed. No edit is saved.',
      parameters: { type: 'object', properties: {
        itemId: shortText, slotName: slotParam, groupId: shortText, gemIndex: { type: 'integer', minimum: 1, maximum: 30 }, gemEnabled: { type: 'boolean' }, mode: { type: 'string', enum: ['UNBUFFED', 'COMBAT'] },
      }, additionalProperties: false },
    }, (args) => {
      const { itemId, slotName, groupId, gemIndex, gemEnabled, mode } = args
      if (Object.keys(args).some((key) => !['itemId', 'slotName', 'groupId', 'gemIndex', 'gemEnabled', 'mode'].includes(key))) return undefined
      const entry = typeof itemId === 'string' ? revealed.get(itemId) : undefined
      const slot = build.slots?.find(({ name }) => name === slotName)
      if ((itemId !== undefined || slotName !== undefined) && (!entry || !slot || /^Jewel /i.test(slot.name))) return undefined
      let gemChange: { skillSetId: string; skillIndex: number; gemIndex: number; enabled: boolean; name: string } | undefined
      if (groupId !== undefined || gemIndex !== undefined || gemEnabled !== undefined) {
        if (!isText(groupId) || typeof gemIndex !== 'number' || !Number.isSafeInteger(gemIndex) || gemIndex < 1 || typeof gemEnabled !== 'boolean') return undefined
        const { activeSkillSetId, groups } = skillGroups()
        const gem = groups.find(({ id }) => id === groupId)?.gems[gemIndex - 1]
        if (!gem || !activeSkillSetId) return undefined
        gemChange = { skillSetId: activeSkillSetId, skillIndex: Number(groupId) - 1, gemIndex: gemIndex - 1, enabled: gemEnabled, name: gem.name }
      }
      if (mode !== undefined && mode !== 'UNBUFFED' && mode !== 'COMBAT') return undefined
      return entry || gemChange || mode ? { entry, slot, gemChange, mode: mode as 'UNBUFFED' | 'COMBAT' | undefined } : undefined
    }, async ({ entry, slot, gemChange, mode }) => {
      if (!equipment.calculate) return { error: 'calculation_unavailable' }
      publishStage()
      const object = PobBuildObject.fromXml(build.xml)
      let xml: string
      try {
        if (entry && slot) {
          const trial = await tryOnEquipment(build, entry.item.raw, equipment, signal, workflow?.version, slot.name)
          if (trial.status !== 'equipment' || !trial.evidence.slots.some(({ id }) => id === slot.name)) return { error: 'invalid_slot_replacement' }
          const normalized = await equipment.normalize(entry.item.raw)
          signal.throwIfAborted()
          if (!normalized.success || !normalized.item) return { error: 'invalid_item' }
          object.apply({ type: 'replace-equipment-slot-raw', itemSetId: slot.itemSetId, slotName: slot.name, raw: normalized.item.raw })
        }
        if (gemChange) object.apply({ type: 'update-skill-gem', skillSetId: gemChange.skillSetId, skillIndex: gemChange.skillIndex, gemIndex: gemChange.gemIndex, attributes: { enabled: String(gemChange.enabled) } })
        xml = object.toXml()
      } finally { object.dispose() }
      const calculate = (inputXml: string, calcMode: 'UNBUFFED' | 'COMBAT') => equipment.calculate!({ xml: inputXml, configOverrides: build.configOverrides, characterOnly: false, calcMode })
      const base = await calculate(build.xml, 'COMBAT')
      signal.throwIfAborted()
      const projected = await calculate(xml, mode ?? 'COMBAT')
      signal.throwIfAborted()
      if (!base.success || !base.data || !projected.success || !projected.data) return { error: 'calculation_unavailable' }
      const values = ['FullDPS', 'TotalEHP'].map((key) => {
        const before = getPowerStatValue(base.data, key)
        const after = getPowerStatValue(projected.data, key)
        return { key, before, after, delta: before === null || after === null ? null : after - before }
      })
      return { source: 'PoB2', baselineMode: 'COMBAT', projectedMode: mode ?? 'COMBAT', item: entry?.view.name || entry?.view.baseType, slot: slot?.name, gem: gemChange && { name: gemChange.name, enabled: gemChange.enabled }, values }
    }))
    if (listEquipment) tools.push(defineAgentTool({
      name: COMPARE_CANDIDATES_TOOL,
      description: 'Try on 2–3 candidates from search_equipment_library against the same explicit slot. The candidates must be from one source. Do not compare across different slots.',
      parameters: { type: 'object', properties: { slotName: slotParam, ids: { type: 'array', items: shortText, minItems: 2, maxItems: 3, uniqueItems: true } }, required: ['slotName', 'ids'], additionalProperties: false },
    }, (args) => {
      if (Object.keys(args).length !== 2 || !isText(args.slotName) || !Array.isArray(args.ids) || args.ids.length < 2 || args.ids.length > 3 || !args.ids.every(isText) || new Set(args.ids).size !== args.ids.length) return undefined
      const entries = args.ids.map((id) => revealed.get(id))
      if (entries.some((entry) => !entry || entry.collectionRoot !== entries[0]?.collectionRoot)) return undefined
      return { slotName: args.slotName, entries: entries as Candidate[] }
    }, async ({ slotName, entries }) => {
      if (!build.slots?.some(({ name }) => name === slotName)) return { error: 'unknown_equipment_slot' }
      if (candidateBudget < entries.length) return { error: 'candidate_budget_exceeded' }
      candidateBudget -= entries.length
      publishStage()
      const results = await compareEquipmentCandidates(entries, slotName, signal, (entry, slot) =>
        tryOnEquipment(build, entry.item.raw, equipment, signal, workflow?.version, slot))
      if (!results) return { error: 'invalid_arguments' }
      const candidates = results.map((result, index) => ({ name: entries[index].view.name || entries[index].view.baseType, result }))
      addComparison({ slotName, candidates })
      addAction({ kind: 'equipment', slotName })
      return { source: 'PoB2', slotName, candidates }
    }))

    tools.push(defineAgentTool({
      name: 'evaluate_equipment_removal',
      description: 'Calculate the difference after emptying one currently occupied equipment slot in a temporary copy of the build.',
      parameters: { type: 'object', properties: { slotName: slotParam }, required: ['slotName'], additionalProperties: false },
    }, (args) => Object.keys(args).length === 1 && isText(args.slotName) ? args.slotName : undefined,
    async (slotName) => {
      const slot = build.slots?.find((entry) => entry.name === slotName && entry.raw)
      if (!slot) return { error: 'slot_not_equipped' }
      publishStage()
      const result = await calculateSlotChange(build, equipment, slotName, slot.itemName, signal, undefined, 0, workflow?.version)
      if (result.status === 'equipment') addAction({ kind: 'equipment', slotName })
      return { source: 'PoB2', operation: 'remove', result }
    }))
  }

  if (workflow?.tradeDrafts !== false) tools.push(defineAgentTool({
    name: 'prepare_trade_query',
    description: 'Prepare a price-check or Find Better query for one currently equipped item. This opens the regular app filters on click and shows the active server and league. Do not claim a search or purchase occurred.',
    parameters: { type: 'object', properties: { slotName: slotParam, mode: { type: 'string', enum: ['price-check', 'find-better'] }, maxPrice: { type: 'number', exclusiveMinimum: 0, maximum: 1000000 }, currency: { type: 'string', enum: currencies } }, required: ['slotName', 'mode'], additionalProperties: false },
  }, (args) => {
    if (!Object.keys(args).every((key) => ['slotName', 'mode', 'maxPrice', 'currency'].includes(key)) || !isText(args.slotName) || (args.mode !== 'price-check' && args.mode !== 'find-better')) return undefined
    if (args.maxPrice !== undefined && (typeof args.maxPrice !== 'number' || !Number.isFinite(args.maxPrice) || args.maxPrice <= 0 || args.maxPrice > 1_000_000)) return undefined
    if (args.currency !== undefined && !currencies.includes(args.currency as typeof currencies[number])) return undefined
    return { kind: args.mode, slotName: args.slotName, maxPrice: args.maxPrice as number | undefined, currency: args.currency as string | undefined } as const
  }, async (action) => {
    const slot = build.slots?.find((entry) => entry.name === action.slotName && entry.raw)
    if (!slot) return { error: 'slot_not_equipped' }
    addAction(action)
    return { status: 'draft', item: slot.itemName, realm: workflow?.realm(), ...action }
  }))

  if (build.canUpdate) tools.push(defineAgentTool({
    name: 'prepare_build_update',
    description: 'Offer the app’s update preview for the current linked build. Optional sections selects matching changed parts in the preview. Applying changes always requires the user to confirm in the app.',
    parameters: { type: 'object', properties: { sections: { type: 'array', items: { type: 'string', enum: sections }, maxItems: sections.length, uniqueItems: true } }, additionalProperties: false },
  }, (args) => {
    if (!Object.keys(args).every((key) => key === 'sections')) return undefined
    const selected = args.sections ?? []
    if (!Array.isArray(selected) || selected.length > sections.length || !selected.every((entry) => sections.includes(entry))) return undefined
    return [...new Set<Section>(selected)]
  }, async (selected) => {
    addAction({ kind: 'update', sections: selected })
    return { status: 'preview_available', sections: selected }
  }))
  return tools
}
