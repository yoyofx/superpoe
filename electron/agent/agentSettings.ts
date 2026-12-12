import { globalShortcut, safeStorage } from 'electron'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DEFAULT_AGENT_SHORTCUT, normalizeAgentShortcut } from '../../src/agent/core/shortcut.js'
import { probeAgentModel } from '../../src/agent/core/probeModel.js'
import { normalizeAgentModelInput } from '../../src/agent/core/modelSettingsInput.js'
import type { AgentConnectionResult, AgentModelSettings, AgentSettings, AgentSettingsResult, AgentShortcutSettings } from '../../src/types/agent.js'
import { createOpenAiCompatibleProvider, ModelProviderError, type ModelProvider } from './modelProvider.js'

type StoredSettings = { shortcut: AgentShortcutSettings; model: AgentModelSettings; encryptedApiKey?: string }
const defaults: StoredSettings = { shortcut: { enabled: false, accelerator: DEFAULT_AGENT_SHORTCUT }, model: { baseUrl: '', model: '' } }

function readShortcut(input: unknown): AgentShortcutSettings | null {
  if (!input || typeof input !== 'object') return null
  const { enabled, accelerator } = input as Partial<AgentShortcutSettings>
  if (typeof enabled !== 'boolean' || typeof accelerator !== 'string') return null
  const normalized = normalizeAgentShortcut(accelerator)
  return normalized ? { enabled, accelerator: normalized } : null
}

function secureStorageAvailable(): boolean {
  return safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
}

export class AgentSettingsStore {
  private stored: StoredSettings
  private registered?: string

  constructor(private readonly file: string, private readonly showQuickQuestion: () => void) {
    this.stored = this.load()
  }

  private load(): StoredSettings {
    try {
      const stored = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoredSettings>
      const parsedModel = normalizeAgentModelInput(stored.model, true)
      const model = typeof parsedModel === 'string' ? defaults.model : parsedModel
      return {
        shortcut: readShortcut(stored.shortcut) ?? defaults.shortcut,
        model: { baseUrl: model.baseUrl, model: model.model },
        encryptedApiKey: model.baseUrl && typeof stored.encryptedApiKey === 'string' ? stored.encryptedApiKey : undefined,
      }
    } catch { return defaults }
  }

  private persist(next: StoredSettings): void {
    const temp = `${this.file}.tmp`
    mkdirSync(path.dirname(this.file), { recursive: true })
    try {
      writeFileSync(temp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
      renameSync(temp, this.file)
      this.stored = next
    } finally {
      rmSync(temp, { force: true })
    }
  }

  private register(accelerator: string): boolean {
    try { return globalShortcut.register(accelerator, this.showQuickQuestion) } catch { return false }
  }

  start(): void {
    const { enabled, accelerator } = this.stored.shortcut
    if (enabled && this.register(accelerator)) this.registered = accelerator
  }

  get(): AgentSettings {
    return {
      shortcut: this.stored.shortcut,
      registration: this.registered ? 'active' : this.stored.shortcut.enabled ? 'conflict' : 'disabled',
      model: { ...this.stored.model, hasApiKey: Boolean(this.stored.encryptedApiKey) },
    }
  }

  saveShortcut(input: unknown): AgentSettingsResult {
    const shortcut = readShortcut(input)
    if (!shortcut) return { ok: false, error: 'invalid-shortcut' }
    const previous = this.registered
    const accelerator = shortcut.enabled ? shortcut.accelerator : undefined
    const registering = accelerator && accelerator !== previous
    if (registering && !this.register(accelerator)) return { ok: false, error: 'shortcut-conflict' }
    try { this.persist({ ...this.stored, shortcut }) } catch {
      if (registering) globalShortcut.unregister(accelerator)
      return { ok: false, error: 'storage' }
    }
    if (previous && previous !== accelerator) globalShortcut.unregister(previous)
    this.registered = accelerator
    return { ok: true, settings: this.get() }
  }

  saveModel(input: unknown): AgentSettingsResult {
    const value = normalizeAgentModelInput(input)
    if (typeof value === 'string') return { ok: false, error: value }
    const { baseUrl, model, apiKey } = value
    let encryptedApiKey = baseUrl === this.stored.model.baseUrl && apiKey !== null ? this.stored.encryptedApiKey : undefined
    if (apiKey) {
      if (!secureStorageAvailable()) return { ok: false, error: 'secure-storage' }
      try { encryptedApiKey = safeStorage.encryptString(apiKey).toString('base64') } catch { return { ok: false, error: 'secure-storage' } }
    }
    try { this.persist({ ...this.stored, model: { baseUrl, model }, encryptedApiKey }) } catch { return { ok: false, error: 'storage' } }
    return { ok: true, settings: this.get() }
  }

  async testModel(input: unknown): Promise<AgentConnectionResult> {
    const value = normalizeAgentModelInput(input)
    if (typeof value === 'string') return value
    let apiKey = value.apiKey
    if (apiKey === undefined && value.baseUrl === this.stored.model.baseUrl && this.stored.encryptedApiKey) {
      if (!secureStorageAvailable()) return 'secure-storage'
      try { apiKey = safeStorage.decryptString(Buffer.from(this.stored.encryptedApiKey, 'base64')) } catch { return 'secure-storage' }
    }
    return probeAgentModel(createOpenAiCompatibleProvider(value, apiKey), AbortSignal.timeout(15_000))
  }

  getModelProvider(): ModelProvider | undefined {
    const { model, encryptedApiKey } = this.stored
    if (!model.baseUrl || !model.model) return undefined
    if (!encryptedApiKey) return createOpenAiCompatibleProvider(model)
    if (!secureStorageAvailable()) throw new ModelProviderError('secure-storage')
    try {
      const apiKey = safeStorage.decryptString(Buffer.from(encryptedApiKey, 'base64'))
      return createOpenAiCompatibleProvider(model, apiKey)
    } catch { throw new ModelProviderError('secure-storage') }
  }
}
