import type { KnowledgeInput, LocaleReply, LocaleMode } from './knowledgeLocale.js'
export type AgentConfigValues = Record<string, boolean | number | string>

export interface AgentBuildContext {
  damageBasis?: 'full' | `group:${string}`
  name: string
  revision: number
  weaponSet: 1 | 2
  profileName?: string
  contextId?: string
}

export interface AgentBuildSnapshot extends AgentBuildContext {
  buildId?: string
  xml: string
  configOverrides: AgentConfigValues
  slots?: AgentBuildSlot[]
  nodes?: { id: string; name: string; englishName?: string; allocated: boolean }[]
  unsavedChanges?: boolean
  canUpdate?: boolean
}

export interface AgentBuildSlot {
  name: string
  itemId: string
  itemName: string
  raw: string
  itemSetId: string
}

export type AgentAction =
  | { kind: 'skill'; groupId?: string; skillId?: string }
  | { kind: 'analysis'; page: 'structure' | 'investment' }
  | { kind: 'passive'; nodeId: string }
  | { kind: 'equipment' | 'price-check' | 'find-better'; slotName: string; maxPrice?: number; currency?: string }
  | { kind: 'library'; query: string; root: 'market' | 'build' | 'custom' }
  | { kind: 'update'; sections: Array<'build' | 'tree' | 'equipment' | 'skills' | 'other'> }

export interface AgentPolicy {
  mode:'auto'|'fast'|'deep'|'local'
  depth?:import('../agent/core/thinking.js').Depth
  online:boolean
  library:boolean
  history:boolean
  goal:'balanced'|'damage'|'survival'|'cost'
  budget:number
  currency:'divine'|'exalted'|'chaos'
}
export interface AgentPreview {signature:string;history:{role:string;content:string}[];kind:'local'|'equipment'|'chat';host?:string;plain?:boolean}
export interface AgentQuestion {
  activeDesign?:boolean
  policy?:AgentPolicy
  text: string
  build?: AgentBuildSnapshot
  itemText?: string
  itemTexts?: string[]
  comparisonSlot?: string
  comparisonCode?: string
  quickTask?: 'health' | 'skill'
}

export interface AgentMetricEvidence {
  metric: string
  value: number
  source: 'PoB2'
  version?: string
}

export interface AgentKnowledgeEvidence {
  handle?:string
  entity?: import('../knowledge/catalog.js').EntityRef
  title: string
  url: string
}

export interface AgentEquipmentEvidence {
  itemName: string
  version?: string
  unsupportedModifiers: number
  slots: {
    id: string
    label: string
    replacedItem?: string
    metrics: { key: string; before: number; after: number; delta: number; percent?: number }[]
  }[]
}

export type AgentEquipmentResult =
  | { status: 'equipment'; evidence: AgentEquipmentEvidence; explanation?: string }
  | { status: 'equipment-error'; reason: 'invalid-item' | 'no-valid-slot' | 'unsupported-slot' | 'calculation-failed' }

export interface AgentEquipmentComparison {
  removalPlans?: import('../agent/core/analysisEvidence.js').RemovalPlans
  operation?: "remove"
  slotName?: string
  candidates: { name?: string; result: AgentEquipmentResult }[]
}

export type AgentModelFailure = Exclude<AgentConnectionResult, 'ok' | 'text-only' | AgentModelInputError>

export type TrialMetric={key:string;before:number;after:number;delta:number;percent?:number}
export interface TaskTrace {
 observations?:{tool:string;object:string;missing:string[];ok:boolean}[]
 goals?:{version:number;requirements:string[]}[]
 plan:string[]
 current?:{tool:string;input?:string}
 attempts:{tool:string;ok:boolean;input?:string;output?:string;error?:string;outcome?:'success'|'empty'|'partial'|'rejected'|'blocked'|'error';code?:string}[]
 pending:string[]
 revised:boolean
}
export interface SearchProgress {
 phase:'basis'|'probe'|'search'|'trial'|'review'
 slotName:string
 maxPrice:number
 currency:string
 round:number
 limit:number
 fetched:number
 assessed:number
 best?:number
 strategy?:string
}
export interface OfferReport {
 listings?:{ref:string;name:string;base:string;price:number;mods:string[];url:string}[]

 measurementOnly?:boolean
 rejected?: Record<string,number>
 decision?:{evidence?:Record<string,string>;rings?:string;objective:string;constraints:string[];basis:string;targets:string[];minGain:number;loss?:number}
 goal?:{query:string;basis?:AgentBuildContext['damageBasis'];keepSpirit:boolean;minGain:number}
 probes?:{name:string;delta:number}[]
 rounds?:{strategy:string;floor?:number;url:string;total:number;fetched:number;assessed:number}[]
 stop?:string
 ringSummary?:string
 preferredId?:string
 recommendedId?:string
 error?:string
 realm:string
 league?:string
 fetchedAt?:string
 url?:string
 slotName:string
 currency:string
 maxPrice:number
 total?:number
 fetched?:number
 assessed?:number
 targets:string[]
 alreadyCapped?:boolean
 preferDamage?:boolean
 preferCheap?:boolean
 keepDamage:boolean
 maxLossPercent?:number
 candidates:{searchUrl?:string;requiredLevel?:number;localRaw?:string;id:string;name:string;baseType:string;rarity:string;mods:string[];price:number;metrics:TrialMetric[];verdict:'pass'|'fail'|'unknown';reasons:string[]}[]
}
export type AgentTaskResult =
  | AgentEquipmentResult
  | { status: 'build-comparison'; detail?: {weapon:number;skills:string[];equipment:string[]}[]; skill?:string; reason?:'ambiguous'|'missing'|'unverified'|'basis'|'contributors'; metrics: AgentEquipmentEvidence['slots'][number]['metrics']; version?: string }
  | { status: 'build-check'; health?: { maximumHits?:Record<string,number|null>;resources?:{unreservedMana?:number|null;manaRegen?:number;unreservedLife?:number;lifeRegen?:number;spirit?:number};ehp: number | null; fullDpsCount: number; resistance: { type: string; current: number | null; cap: number | null }[] }; skill?: { name: string; dps: number | null; averageHit: number | null }; actions?: AgentAction[] }
  | { status: 'invalid-build-code' }
  | { status: 'equipment-comparison'; candidates: AgentEquipmentResult[]; slotName?: string }
  | { status: 'running'; preview?:import('../agent/core/uiBlocks.js').EvidenceView; progress?:SearchProgress; stage?: 'model' | 'pob' | 'knowledge' }
  | { status: 'cancelled' }
  | { status: 'needs-build' | 'unsupported' | 'unavailable' | 'busy' }
  | { status: 'complete'; evidence: { metric: 'TotalEHP'; value: number; source: 'PoB2'; version?: string } }
  | { status: 'answered'; suggestions?:string[]; ui?:import('../agent/core/uiBlocks.js').UiBlock[]; gear?:import('../agent/core/uiBlocks.js').GearPreview[]; analysis?:import('../agent/core/analysisEvidence.js').AnalysisCards; workbench?:'trade'|'build'|'design'; trace?:TaskTrace; autoSkill?:string; skillTrials?:{groupId:string;name:string;dps:number;selected:boolean}[]; offers?:OfferReport; project?: import('./agentProject.js').AgentProject; text: string; metrics: AgentMetricEvidence[]; sources: AgentKnowledgeEvidence[]; actions?: AgentAction[]; comparisons?: AgentEquipmentComparison[] }
  | { status: 'model-error'; offers?:OfferReport; project?:import('./agentProject.js').AgentProject; reason: AgentModelFailure; metrics: AgentMetricEvidence[]; sources: AgentKnowledgeEvidence[]; actions?: AgentAction[]; comparisons?: AgentEquipmentComparison[] }

export interface AgentTask {
  id: string
  startedAt?: number
  finishedAt?: number
  stages?: ('model'|'pob'|'knowledge')[]
  question: string
  hasEquipment?: boolean
  build?: AgentBuildContext
  result: AgentTaskResult
}

export interface AgentConversation {
  unsaved?:boolean
  revision: number
  tasks: AgentTask[]
  sessionId: string
  sessions: { id: string; title: string; running?:boolean }[]
}

export const EMPTY_AGENT_CONVERSATION: AgentConversation = { revision: 0, tasks: [], sessionId: '', sessions: [] }

export interface AgentContext {
  online?: boolean
  buildName?: string
  comparisonSlots?: string[]
  language: 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'
}

export interface AgentShortcutSettings {
  enabled: boolean
  accelerator: string
}

export interface AgentModelSettings {
  baseUrl: string
  model: string
}

export interface AgentModelUpdate extends AgentModelSettings {
  apiKey?: string | null
}

export interface AgentSettings {
  shortcut: AgentShortcutSettings
  registration: 'active' | 'disabled' | 'conflict'
  model: AgentModelSettings & { hasApiKey: boolean }
}

export type AgentModelInputError = 'missing-address' | 'invalid-address' | 'missing-model' | 'invalid-model' | 'invalid-key'
export type AgentSettingsError = 'invalid-shortcut' | 'shortcut-conflict' | AgentModelInputError | 'secure-storage' | 'storage'
export type AgentSettingsResult = { ok: true; settings: AgentSettings } | { ok: false; error: AgentSettingsError }
export type AgentConnectionResult = 'ok' | 'text-only' | AgentModelInputError | 'secure-storage' | 'auth' | 'rate-limit'
  | 'tool-calling' | 'endpoint-not-found' | 'request-rejected' | 'service-error' | 'network' | 'timeout'

export interface AgentChatBridge {
  getConversation(): Promise<AgentConversation>
  cancel(id: string): Promise<void>
  quoteGear?(id:string,base:string,unique:string,max:number):Promise<{realm:string;league:string;url:string;offers:{id:string;raw:string;amount:number;currency:string}[]}>
  stopQuote?(id:string):void
  openSource(url: string): Promise<void>
  newConversation(localSessions?: string[]): Promise<void>
  switchConversation(id: string): Promise<void>
  clearConversation(id: string, nextId?: string): Promise<void>
  onConversation(callback: (value: AgentConversation) => void): () => void
}

export interface AgentGrant {id:string;name:string;url:string;snapshot?:string;expires:number}
export interface AgentBridge extends AgentChatBridge {
  recognizeImage(data:Uint8Array):Promise<string>
  grantClient(name:string,build?:AgentBuildSnapshot):Promise<AgentGrant & {token:string}>
  revokeClient(id:string):Promise<void>
  listClients():Promise<AgentGrant[]>
  onKnowledgeQuery(callback: (request: import('./agentKnowledge.js').CatalogQuery) => Promise<import('./agentKnowledge.js').CatalogAnswer>): () => void
  preview?(request:AgentQuestion):Promise<AgentPreview>
  ask(request: AgentQuestion,signature?:string): Promise<void>
  localizeKnowledge?(input: KnowledgeInput, mode: LocaleMode): Promise<LocaleReply>
  getSettings(): Promise<AgentSettings>
  saveShortcut(value: AgentShortcutSettings): Promise<AgentSettingsResult>
  saveModel(value: AgentModelUpdate): Promise<AgentSettingsResult>
  testModel(value: AgentModelUpdate): Promise<AgentConnectionResult>
  updateContext(context: AgentContext & {owner?:string;workspaceEnabled?:boolean}): void
  onSnapshotRequested(callback: () => AgentBuildSnapshot | undefined): () => void
  onOpenPanel(callback: () => void): () => void
}

export interface AgentQuickBridge extends AgentChatBridge {
  ask(text: string, itemTexts?: string[], comparisonSlot?: string, comparisonCode?: string, gameOnly?: boolean): Promise<void>
  getContext(): Promise<AgentContext>
  onContext(callback: (value: AgentContext) => void): () => void
  close(): Promise<void>
  openPanel(): Promise<void>
}
