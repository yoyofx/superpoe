import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseKeyboardCode } from './macroKeyboard.js'
import { Poe2MemoryCoordinator } from './poe2MemorySession.js'
import { PlayerResourceMemoryReader } from './playerResourceMemory.js'
import type { MacroInputMode } from '../src/types/macro.js'
import type { AutoPotionConfig, AutoPotionResourceConfig, AutoPotionState, PlayerResourceSnapshot } from '../src/types/autoPotion.js'

export type AutoPotionResource = 'life' | 'mana'
type AutoPotionFile = Omit<AutoPotionConfig, 'enabled'>

const POLL_INTERVAL_MS = 100
const DEFAULT_COOLDOWN_MS = 1_000
const CONTROLLER_CODES = new Set([
  'button:a', 'button:b', 'button:x', 'button:y', 'button:lb', 'button:rb',
  'button:start', 'button:back', 'button:left-thumb', 'button:right-thumb',
  'dpad:up', 'dpad:down', 'dpad:left', 'dpad:right', 'trigger:lt', 'trigger:rt',
])

function defaultConfig(): AutoPotionConfig {
  return {
    enabled: false,
    life: { thresholdPercent: 60, binding: { device: 'controller', code: 'dpad:left', label: '十字键左' }, cooldownMs: DEFAULT_COOLDOWN_MS },
    mana: { thresholdPercent: 35, binding: { device: 'controller', code: 'dpad:right', label: '十字键右' }, cooldownMs: DEFAULT_COOLDOWN_MS },
  }
}

function defaultBinding(resource: AutoPotionResource): NonNullable<AutoPotionResourceConfig['binding']> {
  return resource === 'life'
    ? { device: 'controller', code: 'dpad:left', label: '十字键左' }
    : { device: 'controller', code: 'dpad:right', label: '十字键右' }
}

function normalizeBinding(value: unknown): AutoPotionResourceConfig['binding'] {
  if (value == null) return null
  if (typeof value !== 'object') return null
  const input = value as { device?: unknown; code?: unknown; label?: unknown }
  if ((input.device !== 'keyboard' && input.device !== 'controller') || typeof input.code !== 'string' || typeof input.label !== 'string') return null
  if (input.device === 'controller' && !CONTROLLER_CODES.has(input.code)) return null
  if (input.device === 'keyboard' && parseKeyboardCode(input.code) == null) return null
  if (!input.label.trim() || input.label.length > 96) return null
  return { device: input.device, code: input.code, label: input.label.trim() }
}

function normalizeResource(value: unknown, resource: AutoPotionResource): AutoPotionResourceConfig {
  const input = value && typeof value === 'object' ? value as Partial<AutoPotionResourceConfig> : {}
  const thresholdPercent = typeof input.thresholdPercent === 'number' && Number.isFinite(input.thresholdPercent)
    ? Math.max(1, Math.min(100, Math.round(input.thresholdPercent)))
    : resource === 'life' ? 60 : 35
  const cooldownMs = typeof input.cooldownMs === 'number' && Number.isFinite(input.cooldownMs)
    ? Math.max(500, Math.min(10_000, Math.round(input.cooldownMs)))
    : DEFAULT_COOLDOWN_MS
  const binding = input.binding === undefined ? defaultBinding(resource) : normalizeBinding(input.binding)
  return { thresholdPercent, binding, cooldownMs }
}

function readConfig(filePath: string): AutoPotionConfig {
  const defaults = defaultConfig()
  if (!existsSync(filePath)) return defaults
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<AutoPotionFile>
    return {
      enabled: false,
      life: normalizeResource(parsed.life, 'life'),
      mana: normalizeResource(parsed.mana, 'mana'),
    }
  } catch {
    return defaults
  }
}

export class AutoPotionService {
  private readonly filePath: string
  private readonly reader: PlayerResourceMemoryReader
  private config: AutoPotionConfig
  private snapshot: PlayerResourceSnapshot | null = null
  private status: AutoPotionState['status'] = 'disabled'
  private message = '自动喝药已关闭'
  private timer?: NodeJS.Timeout
  private polling = false
  private enableGeneration = 0
  private retryConnectAt = 0
  private armed = { life: true, mana: true }
  private lastTriggered: { life?: number; mana?: number } = {}
  private onChanged?: (state: AutoPotionState) => void

  constructor(
    userDataPath: string,
    private readonly memory: Poe2MemoryCoordinator,
    private readonly getGameProcess: () => { pid: number; foreground: boolean } | undefined,
    private readonly canSendController: () => boolean,
    private readonly sendAction: (device: MacroInputMode, code: string) => Promise<boolean | void>,
    onChanged?: (state: AutoPotionState) => void,
  ) {
    this.filePath = path.join(userDataPath, 'macros', 'auto-potion.v1.json')
    this.config = readConfig(this.filePath)
    this.reader = new PlayerResourceMemoryReader(memory)
    this.onChanged = onChanged
  }

  getState(): AutoPotionState {
    return structuredClone({
      config: this.config,
      status: this.status,
      message: this.message,
      snapshot: this.snapshot,
      lastTriggered: this.lastTriggered,
    })
  }

  setEnabled(enabled: boolean): AutoPotionState {
    if (enabled === this.config.enabled) return this.getState()
    this.enableGeneration += 1
    this.retryConnectAt = 0
    this.config.enabled = enabled
    this.snapshot = null
    this.armed = { life: true, mana: true }
    this.lastTriggered = {}
    if (enabled) {
      this.memory.acquire('auto-potion')
      this.status = 'waiting-game'
      this.message = '等待游戏进程'
      this.timer = setInterval(() => void this.poll(), POLL_INTERVAL_MS)
      this.timer.unref()
      void this.poll()
    } else {
      clearInterval(this.timer)
      this.timer = undefined
      this.memory.release('auto-potion')
      this.status = 'disabled'
      this.message = '自动喝药已关闭'
    }
    this.publish()
    return this.getState()
  }

  updateResource(resource: AutoPotionResource, value: unknown): AutoPotionState {
    const normalized = normalizeResource(value, resource)
    const next = { ...this.config, [resource]: normalized }
    this.persist(next)
    this.config = next
    this.armed[resource] = true
    this.publish()
    return this.getState()
  }

  dispose(): void {
    this.setEnabled(false)
  }

  private async poll(): Promise<void> {
    if (!this.config.enabled || this.polling) return
    const generation = this.enableGeneration
    this.polling = true
    try {
      const game = this.getGameProcess()
      if (!game) {
        this.snapshot = null
        this.status = 'waiting-game'
        this.message = '等待游戏进程'
        this.publish()
        return
      }

      if (this.memory.pid !== game.pid || !this.memory.gameStatesSlot) {
        if (Date.now() < this.retryConnectAt) return
        this.status = 'connecting'
        this.message = '正在连接游戏内存'
        this.publish()
        const result = await this.memory.connect(game.pid)
        if (!this.config.enabled || generation !== this.enableGeneration) return
        if (result.status !== 'connected') {
          this.status = result.status
          this.message = result.status === 'process-access' ? '无法读取游戏进程' : '当前游戏版本暂不支持资源读取'
          this.snapshot = null
          this.retryConnectAt = Date.now() + 2_000
          this.publish()
          return
        }
      }
      if (!this.config.enabled || generation !== this.enableGeneration || this.memory.pid !== game.pid) return

      const snapshot = this.reader.read()
      if (!snapshot) {
        this.status = 'waiting-player'
        this.message = '等待角色进入有效区域'
        this.snapshot = null
        this.publish()
        return
      }
      this.status = 'connected'
      this.message = game.foreground ? '资源读取正常' : '资源读取正常，游戏不在前台时暂停触发'
      this.snapshot = snapshot
      if (game.foreground) await this.triggerResources(snapshot, generation, game.pid)
      if (generation === this.enableGeneration) this.publish()
    } catch (error) {
      if (generation !== this.enableGeneration) return
      this.status = 'waiting-player'
      this.message = error instanceof Error ? error.message : String(error)
      this.snapshot = null
      this.publish()
    } finally {
      this.polling = false
    }
  }

  private async triggerResources(snapshot: PlayerResourceSnapshot, generation: number, pid: number): Promise<void> {
    if (snapshot.life.current <= 0) return
    for (const resource of ['life', 'mana'] as const) {
      if (!this.config.enabled || generation !== this.enableGeneration) return
      const config = this.config[resource]
      const value = snapshot[resource]
      if (!config.binding) continue
      if (value.percent > config.thresholdPercent) {
        this.armed[resource] = true
        continue
      }
      if (!this.armed[resource]) continue
      if (config.binding.device === 'controller' && !this.canSendController()) {
        this.message = '请先连接虚拟手柄'
        continue
      }
      const previousTrigger = this.lastTriggered[resource]
      const now = Date.now()
      if (previousTrigger != null && now - previousTrigger < config.cooldownMs) continue
      const current = this.getGameProcess()
      if (!current?.foreground || current.pid !== pid || this.memory.pid !== pid) return
      const sent = await this.sendAction(config.binding.device, config.binding.code)
      if (sent === false || generation !== this.enableGeneration || config !== this.config[resource]) continue
      this.armed[resource] = false
      this.lastTriggered[resource] = now
    }
  }

  private persist(config: AutoPotionConfig): void {
    const directory = path.dirname(this.filePath)
    mkdirSync(directory, { recursive: true })
    const temporary = this.filePath + '.tmp'
    const data: AutoPotionFile = { life: config.life, mana: config.mana }
    writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8')
    renameSync(temporary, this.filePath)
  }

  private publish(): void {
    this.onChanged?.(this.getState())
  }
}
