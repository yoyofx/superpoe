export type AgentConfigValues = Record<string, boolean | number | string>

export interface AgentBuildContext {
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

export interface AgentQuestion {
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
  slotName?: string
  candidates: { name?: string; result: AgentEquipmentResult }[]
}

export type AgentModelFailure = Exclude<AgentConnectionResult, 'ok' | 'text-only' | AgentModelInputError>

export type AgentTaskResult =
  | AgentEquipmentResult
  | { status: 'build-comparison'; metrics: AgentEquipmentEvidence['slots'][number]['metrics']; version?: string }
  | { status: 'build-check'; health?: { ehp: number | null; fullDpsCount: number; resistance: { type: string; current: number | null; cap: number | null }[] }; skill?: { name: string; dps: number | null; averageHit: number | null }; actions?: AgentAction[] }
  | { status: 'invalid-build-code' }
  | { status: 'equipment-comparison'; candidates: AgentEquipmentResult[]; slotName?: string }
  | { status: 'running'; stage?: 'model' | 'pob' | 'knowledge' }
  | { status: 'cancelled' }
  | { status: 'needs-build' | 'unsupported' | 'unavailable' | 'busy' }
  | { status: 'complete'; evidence: { metric: 'TotalEHP'; value: number; source: 'PoB2'; version?: string } }
  | { status: 'answered'; text: string; metrics: AgentMetricEvidence[]; sources: AgentKnowledgeEvidence[]; actions?: AgentAction[]; comparisons?: AgentEquipmentComparison[] }
  | { status: 'model-error'; reason: AgentModelFailure; metrics: AgentMetricEvidence[]; sources: AgentKnowledgeEvidence[]; actions?: AgentAction[]; comparisons?: AgentEquipmentComparison[] }

export interface AgentTask {
  id: string
  question: string
  hasEquipment?: boolean
  build?: AgentBuildContext
  result: AgentTaskResult
}

export interface AgentConversation {
  revision: number
  tasks: AgentTask[]
  sessionId: string
  sessions: { id: string; title: string }[]
}

export const EMPTY_AGENT_CONVERSATION: AgentConversation = { revision: 0, tasks: [], sessionId: '', sessions: [] }

export interface AgentContext {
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
  openSource(url: string): Promise<void>
  newConversation(): Promise<void>
  switchConversation(id: string): Promise<void>
  clearConversation(id: string): Promise<void>
  onConversation(callback: (value: AgentConversation) => void): () => void
}

export interface AgentBridge extends AgentChatBridge {
  ask(request: AgentQuestion): Promise<void>
  getSettings(): Promise<AgentSettings>
  saveShortcut(value: AgentShortcutSettings): Promise<AgentSettingsResult>
  saveModel(value: AgentModelUpdate): Promise<AgentSettingsResult>
  testModel(value: AgentModelUpdate): Promise<AgentConnectionResult>
  updateContext(context: AgentContext): void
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
