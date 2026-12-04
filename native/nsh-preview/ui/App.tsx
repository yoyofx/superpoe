import { LocalEquipmentPage } from './LocalEquipmentPage'
import { applyEquipmentTrial, type EquipmentTrialTarget } from './equipmentTrial'
import { currentTradeQuote, tradeEvidence, type TradeEvidence } from './agentTrade'
import type { Poe2dbImportResponse } from '@/engine/poe2dbImport'
import type { PoeNinjaImportResponse } from '@/engine/poeNinjaImport'
import { cleanup, Clipboard, computed, host, List, mount, signal, Text, View, type ViewRef } from 'nsh'
import { Dialog } from 'nsh/base'
import { currentWindow } from 'nsh/desktop'
import { checkForUpdate, downloadUpdate, installOnQuit } from 'nsh/updater'
import type { PobBuildChange, PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { SuperPoeBuildRecord } from '@/engine/superPoeBuildFile'
import { sanitizeSuperPoeBuildFileName } from '@/engine/superPoeBuildFile'
import { buildBackupFileName } from '@/engine/superPoeBackup'
import { uiText } from '@/i18n/uiLocale'
import type { Language } from '@/i18n/translationLoader'
import type { CalcResult, CalculationConfigOption } from '@/types/calc'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import { AgentPanel } from './AgentPanel'
import { createAgentConversation } from './AgentQuestions'
import { closeAgentQuickWindow, openAgentQuickWindow } from './AgentQuickWindow'
import { AgentShortcutSettingsRow, createAgentShortcut } from './AgentShortcut'
import { DamageReport } from './DamageReport'
import { CurrencyPage } from './CurrencyPage'
import { InvestmentPage } from './InvestmentPage'
import { MarketPage } from './MarketPage'
import { createMarketOpportunities } from './MarketOpportunityWindow'
import { ReferencePage } from './ReferencePage'
import { StoryGuidePage } from './StoryGuidePage'
import { TreePage } from './TreePage'
import { openTimerWindow, type TimerMode } from './TimerWindow'
import { ConfigEditor, EquipmentEditor, SkillEditor, type FavoriteSlotSelection, type Translate } from './editors'
import { fromLibrary, fromPobCode, fromRemotePob, fromSpoe, serializeBuild, type LibraryEntry, type OpenBuild } from './builds'
import { exportBuildBackup, readBuildBackup, type BuildBackupRestore, type BuildBackupSnapshot, type PreviewSettings } from './buildBackup'

declare const __SUPERPOE_NSH_WINDOWS__: boolean
declare const __SUPERPOE_NSH_TREE__: boolean
declare const __SUPERPOE_NSH_MARKET__: boolean
type Page = 'equipment' | 'skills' | 'config' | 'stats' | 'damage' | 'investment' | 'tree'
const languages = { 'zh-rCN': '简体中文', en: 'English', 'zh-rTW': '繁體中文', 'ko-KR': '한국어' } as const
type PriceClipboardEvent = { state: string; text?: string; localized?: boolean; clipboard?: 'restored' | 'owner-unknown' | 'kept' }

function App() {
  const win = currentWindow()
  win.set({ title: 'SuperPoE2 · NSH Preview' })
  const library = signal<LibraryEntry[]>([])
  const settings = signal<PreviewSettings>({ language: 'zh-rCN', defaultRealm: 'global', confirmUnsavedExit: true })
  const language = () => settings().language
  const settingsOpen = signal(false)
  const agentOpen = signal(false)
  const agentQuestionsOpen = signal(false)
  const quickQuestionOpen = signal(false)
  const agentSkillFocus = signal<{ id: string } | undefined>(undefined)
  const updateStatus = signal<{ version: string; enabled: boolean } | null>(null)
  const offeredUpdate = signal<string | null>(null)
  void host.call('previewUpdate.status').then(value => updateStatus.set(value as NonNullable<ReturnType<typeof updateStatus>>)).catch(() => {})
  const pendingBackup = signal<BuildBackupRestore | null>(null)
  const timerMode = signal<TimerMode>('clock')
  const current = signal<OpenBuild | null>(null)
  const name = signal('')
  const code = signal('')
  const ninjaUrl = signal('')
  const wegameUrl = signal('')
  const page = signal<Page>('equipment')
  const workspace = signal<'build' | 'market' | 'reference' | 'currency' | 'customEquipment' | 'buildEquipment' | 'story'>('build')
  const marketLiveRunning = signal(false)
  const marketRealm = signal<MarketRealm>('global')
  const marketQuote = signal<TradeEvidence | undefined>(undefined)
  function selectMarketRealm(next: MarketRealm) {
    if (next !== marketRealm()) marketQuote.set(undefined)
    marketRealm.set(next)
  }
  const hotkeyDraft = signal<string | null>(null)
  const clipboardFallback = signal(false)
  const clipboardReplacementAvailable = signal(false)
  const marketBusy = signal(false)
  const minimized = signal(false)
  const revision = signal(0)
  const savedRevision = signal<number | null>(null)
  const busy = signal(false)
  const message = signal('')
  const pending = signal<{ run: () => void } | null>(null)
  let cancelPendingButton: ViewRef | undefined
  const result = signal<CalcResult | null>(null)
  const calcError = signal('')
  const calculating = signal(false)
  const configOptions = signal<CalculationConfigOption[]>([])
  let request = 0

  const t: Translate = (en, cn, tw, ko) => uiText(language(), en, cn, tw, ko)
  const assistantLocked = () => busy() || marketBusy() || !!pending() || !!pendingBackup()
  const conversation = createAgentConversation({ t, language, revision, buildName: name,
    session: () => current()?.session ?? null, disabled: assistantLocked,
    currentTrade: () => currentTradeQuote(marketQuote(), marketRealm()),
    visible: () => (agentOpen() && agentQuestionsOpen()) || quickQuestionOpen(),
  })
  const shortcut = __SUPERPOE_NSH_WINDOWS__ ? createAgentShortcut(() => {
    quickQuestionOpen.set(true)
    openAgentQuickWindow({ conversation, t, buildName: () => current() ? name() : '',
      continueInAssistant: () => { agentOpen.set(true); agentQuestionsOpen.set(true); win.focus() },
      closed: () => quickQuestionOpen.set(false),
    })
  }) : undefined
  const receiveLiveOpportunities = createMarketOpportunities(t)
  const object = () => current()?.session.object
  const dirty = computed(() => Boolean(current() && (savedRevision() !== revision() || name().trim() !== current()?.metadata.name)))
  const reportError = (error: unknown) => message.set(error instanceof Error ? error.message : String(error))


  function showTimer(mode: TimerMode) {
    void fileAction(async () => {
      if (timerMode() === 'campaign' && mode !== 'campaign') await host.call('campaignTimer.action', 'pause')
      timerMode.set(mode)
      openTimerWindow(t, timerMode)
    })
  }

  async function refreshLibrary() {
    const entries = await host.call('build.list') as LibraryEntry[]
    library.set(entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)))
  }

  async function fileAction(action: () => Promise<void>) {
    if (busy()) return
    busy.set(true)
    message.set('')
    try { await action() } catch (error) { reportError(error) } finally { busy.set(false) }
  }

  function safeTransition(run: () => void, confirm = true) {
    if (busy() || marketBusy() || pending()) return
    if (confirm && dirty()) pending.set({ run })
    else run()
  }

  cleanup(win.on('closePress', () => safeTransition(() => {
    if (__SUPERPOE_NSH_WINDOWS__) closeAgentQuickWindow()
    win.close()
  }, settings().confirmUnsavedExit)))
  cleanup(win.on('modeChange', ({ minimized: value }) => minimized.set(value)))

  function openClipboardDraft(text: string) {
    hotkeyDraft.set(text)
    workspace.set('market')
    clipboardFallback.set(false)
  }

  function loadCurrentClipboard() {
    if (marketBusy() || pending()) return
    void fileAction(async () => {
      const item = await host.call('price.readClipboard') as PriceClipboardEvent
      if (item.state === 'captured' && item.text) {
        openClipboardDraft(item.text)
        message.set(item.localized
          ? t('Chinese item loaded. Base-price search is available; Chinese affixes are not used.', '已从剪贴板填入中文装备。可查底材价格，暂不使用中文词缀。', '已從剪貼簿填入中文裝備。可查基底價格，暫不使用中文詞綴。', '중국어 장비를 채웠습니다. 베이스 가격을 검색할 수 있으며 중국어 속성은 사용하지 않습니다.')
          : t('Item loaded from the clipboard.', '已从剪贴板填入装备。', '已從剪貼簿填入裝備。', '클립보드에서 장비를 불러왔습니다.'))
      } else {
        message.set(item.state === 'clipboard-busy'
          ? t('The clipboard is busy. Try again.', '剪贴板正忙，请重试。', '剪貼簿忙碌，請重試。', '클립보드가 사용 중입니다. 다시 시도하세요.')
          : t('The clipboard does not contain supported item text.', '剪贴板里没有受支持的装备文本。', '剪貼簿裡沒有受支援的裝備文字。', '클립보드에 지원되는 장비 텍스트가 없습니다.'))
      }
    })
  }

  function allowNextClipboardReplacement() {
    if (marketBusy() || pending()) return
    void fileAction(async () => {
      await host.call('price.allowNextClipboardReplacement')
      clipboardReplacementAvailable.set(false)
      clipboardFallback.set(false)
      message.set(t('Ready. Return to PoE2 and press Ctrl+D once. The game may replace the current clipboard.', '已允许一次。回到游戏悬停装备并按 Ctrl+D；游戏可能覆盖当前剪贴板。', '已允許一次。回到遊戲懸停裝備並按 Ctrl+D；遊戲可能覆蓋目前剪貼簿。', '한 번 허용했습니다. 게임에서 장비에 마우스를 올리고 Ctrl+D를 누르세요. 현재 클립보드가 교체될 수 있습니다.'))
    })
  }

  if (__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__) {
    cleanup(host.on('priceHotkey', (value) => {
      const event = value as PriceClipboardEvent
      clipboardReplacementAvailable.set(event.state === 'clipboard-unsaved')
      if (event.state === 'captured' && event.text) {
        if (busy() || marketBusy() || pending()) {
          message.set(t('Finish the current operation, then press Ctrl+D again.', '请先完成当前操作，再按 Ctrl+D。', '請先完成目前操作，再按 Ctrl+D。', '현재 작업을 마친 후 Ctrl+D를 다시 누르세요.'))
          return
        }
        openClipboardDraft(event.text)
        message.set(event.clipboard === 'kept'
          ? t('Item loaded. The clipboard now contains the copied equipment.', '已填入装备。剪贴板保留新复制的装备。', '已填入裝備。剪貼簿保留新複製的裝備。', '장비를 채웠습니다. 복사된 장비가 클립보드에 남아 있습니다.')
          : event.clipboard === 'owner-unknown'
          ? t('Item loaded. Windows did not identify the clipboard writer, so the copied item remains on the clipboard.', '已填入装备。Windows 未能核验写入方，剪贴板保留复制出的装备。', '已填入裝備。Windows 未能核驗寫入方，剪貼簿保留複製出的裝備。', '장비를 채웠습니다. Windows가 작성자를 확인하지 못해 복사된 장비가 클립보드에 남아 있습니다.')
          : event.localized
          ? t('Chinese item text was loaded and the clipboard restored. Base-price search is available; Chinese affixes are not used.', '已填入中文装备，原剪贴板已恢复。可查底材价格，暂不使用中文词缀。', '已填入中文裝備，原剪貼簿已還原。可查基底價格，暫不使用中文詞綴。', '중국어 장비를 채우고 클립보드를 복원했습니다. 베이스 가격을 검색할 수 있으며 중국어 속성은 사용하지 않습니다.')
          : t('Game item copied. Previous clipboard restored.', '已复制游戏装备，原剪贴板已恢复。', '已複製遊戲裝備，原剪貼簿已還原。', '게임 장비를 복사하고 이전 클립보드가 복원되었습니다.'))
        if (minimized()) win.restore()
        win.focus()
        return
      }
      clipboardFallback.set(event.state === 'clipboard-owner-unknown' || event.state === 'clipboard-changed' || event.state === 'clipboard-unsaved')
      const text = {
        'clipboard-unsaved': t('The current clipboard could not be backed up. To try Ctrl+D again, allow one replacement below.', '无法备份当前剪贴板，未发送复制键。可在下方允许覆盖一次，再试 Ctrl+D。', '無法備份目前剪貼簿，未傳送複製鍵。可在下方允許覆蓋一次，再試 Ctrl+D。', '현재 클립보드를 백업하지 못해 복사 입력을 보내지 않았습니다. 아래에서 교체를 한 번 허용한 뒤 Ctrl+D를 다시 누르세요.'),
        'clipboard-busy': t('The clipboard is busy. Try Ctrl+D again.', '剪贴板正忙，请重按 Ctrl+D。', '剪貼簿忙碌，請重按 Ctrl+D。', '클립보드가 사용 중입니다. Ctrl+D를 다시 누르세요.'),
        'clipboard-unstable-before-copy': t('The clipboard kept changing before the copy. No input was sent.', '复制前剪贴板持续变化，未发送复制键。', '複製前剪貼簿持續變動，未傳送複製鍵。', '복사 전에 클립보드가 계속 변경되어 복사 입력을 보내지 않았습니다.'),
        'clipboard-owner-unknown': t('Windows did not identify the clipboard writer after Ctrl+C. The new contents were kept.', '发送复制键后，Windows 未能提供剪贴板写入方，已保留新内容。', '傳送複製鍵後，Windows 未能提供剪貼簿寫入方，已保留新內容。', 'Ctrl+C 전송 후 Windows가 클립보드 작성자를 식별하지 못해 새 내용이 유지되었습니다.'),
        'clipboard-changed': t('After Ctrl+C, the clipboard writer was not the foreground game. The new contents were kept.', '发送复制键后，剪贴板写入方不是前台游戏进程，已保留新内容。', '傳送複製鍵後，剪貼簿寫入方不是前景遊戲程序，已保留新內容。', 'Ctrl+C 전송 후 클립보드 작성자가 앞의 게임 프로세스가 아니어서 새 내용이 유지되었습니다.'),
        'clipboard-restore-failed': t('Windows could not fully restore the clipboard.', 'Windows 未能完整恢复剪贴板。', 'Windows 未能完整還原剪貼簿。', 'Windows가 클립보드를 완전히 복원하지 못했습니다.'),
        'copy-not-sent': t('Could not send Ctrl+C to the foreground PoE2 window.', '未能向前台 PoE2 窗口发送 Ctrl+C。', '未能向前景 PoE2 視窗傳送 Ctrl+C。', '앞에 있는 PoE2 창에 Ctrl+C를 보내지 못했습니다.'),
        'no-equipment-text': t('No supported equipment text was copied.', '没有复制到受支持的装备文本。', '沒有複製到受支援的裝備文字。', '지원되는 장비 텍스트가 복사되지 않았습니다.'),
        'hotkey-in-use': t('Ctrl+D is already in use.', 'Ctrl+D 已被占用。', 'Ctrl+D 已被占用。', 'Ctrl+D가 이미 사용 중입니다.'),
        'hotkey-unavailable': t('The Windows game price-check hotkey is unavailable.', 'Windows 游戏查价热键不可用。', 'Windows 遊戲查價熱鍵無法使用。', 'Windows 게임 가격 확인 단축키를 사용할 수 없습니다.'),
      }[event.state]
      if (text) message.set(text)
    }))
  }
  cleanup(() => current()?.session.dispose())
  void fileAction(async () => {
    await refreshLibrary()
    const saved = await host.call('settings.read') as PreviewSettings
    settings.set(saved)
    selectMarketRealm(saved.defaultRealm)
  })

  function changeSettings(patch: Partial<PreviewSettings>) {
    void fileAction(async () => {
      const saved = await host.call('settings.change', patch) as PreviewSettings
      settings.set(saved)
      if (patch.defaultRealm !== undefined) selectMarketRealm(saved.defaultRealm)
    })
  }

  function clearCalculation() {
    request += 1
    result.set(null)
    calcError.set('')
    calculating.set(false)
  }

  function activate(build: OpenBuild, saved: boolean) {
    current()?.session.dispose()
    clearCalculation()
    configOptions.set([])
    current.set(build)
    agentSkillFocus.set(undefined)
    revision.set(build.session.revision)
    savedRevision.set(saved ? revision() : null)
    name.set(build.metadata.name)
    page.set('equipment')
    code.set('')
  }

  function importCode() {
    safeTransition(() => void fileAction(async () => {
      const build = fromPobCode(code(), t('Imported build', '导入构筑', '匯入構築', '가져온 빌드'))
      activate(build, false)
    }))
  }

  function importRemoteBuild(source: 'poe-ninja' | 'wegame') {
    const field = source === 'wegame' ? wegameUrl : ninjaUrl
    const url = field().trim()
    const provider = source === 'wegame' ? 'PoE2DB' : 'poe.ninja'
    safeTransition(() => void fileAction(async () => {
      const options = { timeout: 0 }
      let converted: { code: string; name: string; sourceUrl: string }
      if (source === 'wegame') {
        const result = await host.call('build.importWeGame', { url }, options) as Poe2dbImportResponse & { shareUrl: string }
        converted = { code: result.code, name: t('Imported WeGame build', '导入的 WeGame 构筑', '匯入的 WeGame 構築', '가져온 WeGame 빌드'), sourceUrl: result.shareUrl }
      } else {
        const result = await host.call('build.importPoeNinja', { url }, options) as PoeNinjaImportResponse
        converted = { code: result.code, name: result.suggestedName, sourceUrl: result.sourceUrl }
      }
      let build: OpenBuild
      try {
        build = fromRemotePob(converted.code, converted.name, source, converted.sourceUrl)
      } catch {
        throw new Error(t(provider + ' returned an invalid PoB build.', provider + ' 返回了无效的 PoB 构筑。', provider + ' 傳回了無效的 PoB 構築。', provider + '에서 잘못된 PoB 빌드를 반환했습니다.'))
      }
      activate(build, false)
      field.set('')
    }))
  }

  function importFile() {
    safeTransition(() => void fileAction(async () => {
      const text = await host.call('build.pick', undefined, { timeout: 0 }) as string | null
      if (text === null) return
      await refreshLibrary()
      activate(await fromSpoe(text, new Set(library().map((entry) => entry.id))), false)
    }))
  }

  function open(id: string) {
    if (id === current()?.session.buildId) { workspace.set('build'); return }
    safeTransition(() => void fileAction(async () => {
      const record = await host.call('build.open', { id }) as SuperPoeBuildRecord & { fileRevision: number }
      activate(fromLibrary(record), true)
      workspace.set('build')
    }))
  }

  async function save(): Promise<boolean> {
    let saved = false
    await fileAction(async () => {
      const build = current()
      if (!build) return
      const { record } = await serializeBuild(build, name())
      await host.call('build.save', record)
      current.set({ ...build, metadata: record.metadata, fileRevision: record.fileRevision })
      savedRevision.set(build.session.revision)
      name.set(record.metadata.name)
      saved = true
      await refreshLibrary()
      message.set(t('Saved to the preview library.', '已保存到预览构筑库。', '已儲存至預覽構築庫。', '미리보기 빌드 라이브러리에 저장했습니다.'))
    })
    return saved
  }

  function exportFile() {
    void fileAction(async () => {
      const build = current()
      if (!build) return
      const { record, content } = await serializeBuild(build, name())
      const nameOnDisk = sanitizeSuperPoeBuildFileName(record.metadata.name)
      if (await host.call('build.export', { content, name: nameOnDisk }, { timeout: 0 })) {
        message.set(t('Exported .spoe copy.', '已导出 .spoe 副本。', '已匯出 .spoe 副本。', '.spoe 사본을 내보냈습니다.'))
      }
    })
  }

  function saveBuildBackup() {
    void fileAction(async () => {
      const snapshot = await host.call('backup.snapshot') as BuildBackupSnapshot
      const content = await exportBuildBackup(snapshot)
      if (await host.call('backup.export', { content, name: buildBackupFileName() }, { timeout: 0 })) {
        message.set(t('Backup saved.', '备份已保存。', '備份已儲存。', '백업을 저장했습니다.'))
      }
    })
  }

  function backupRejected() {
    message.set(t('Backup rejected. Existing data was not changed.', '备份无效或不受支持，现有数据未更改。', '備份無效或不受支援，現有資料未變更。', '백업이 잘못되었거나 지원되지 않아 기존 데이터를 변경하지 않았습니다.'))
  }

  function chooseBackup() {
    void fileAction(async () => {
      const text = await host.call('backup.pick', undefined, { timeout: 0 }) as string | null
      if (text === null) return
      try { pendingBackup.set(await readBuildBackup(text)) } catch { backupRejected() }
    })
  }

  function restoreBackup() {
    const backup = pendingBackup()
    if (!backup || busy()) return
    pendingBackup.set(null)
    void fileAction(async () => {
      const { skippedElectronEquipment, skippedElectronMonitoring, ...data } = backup
      let result: { addedBuilds: number; addedEquipment: number; keptEquipment: number; addedBuildEquipment: number; keptBuildEquipment: number;
        addedMarketFolders: number; keptMarketFolders: number;
        addedMarketSearches: number; keptMarketSearches: number; skippedMarketSearches: number;
        addedBuildFolders: number; keptBuildFolders: number; skippedBuildFolders: number; resetBuildFolderMemberships: number;
        addedCustomEquipment: number; keptCustomEquipment: number; addedCustomFolders: number; keptCustomFolders: number; skippedCustomFolders: number; resetCustomFolderMemberships: number; skippedEquipment: number; omittedEquipmentMetadata: boolean; addedLiveTargets: number; keptLiveTargets: number }
      try { result = await host.call('backup.restore', data, { timeout: 0 }) as typeof result }
      catch { backupRejected(); return }
      workspace.set('build')
      await refreshLibrary()
      const saved = await host.call('settings.read') as PreviewSettings
      settings.set(saved)
      if (backup.settings.defaultRealm !== undefined) selectMarketRealm(saved.defaultRealm)
      const { addedBuilds: added, addedEquipment, keptEquipment, addedMarketFolders, keptMarketFolders, addedBuildEquipment, keptBuildEquipment,
        addedMarketSearches, keptMarketSearches, skippedMarketSearches,
        addedBuildFolders, keptBuildFolders, skippedBuildFolders, resetBuildFolderMemberships,
        addedCustomEquipment, keptCustomEquipment, addedCustomFolders, keptCustomFolders, skippedCustomFolders, resetCustomFolderMemberships, skippedEquipment, omittedEquipmentMetadata, addedLiveTargets, keptLiveTargets } = result
      const kept = backup.builds.length - added
      const builds = t(
        `Restored ${added} builds; kept ${kept} existing.`, `恢复 ${added} 份构筑，保留 ${kept} 份同 ID 的现有构筑。`,
        `還原 ${added} 份構築，保留 ${kept} 份同 ID 的現有構築。`, `빌드 ${added}개 복원, 기존 ${kept}개 유지.`,
      )
      const equipment = addedEquipment + keptEquipment === 0 ? '' : ' ' + t(
        `Equipment: restored ${addedEquipment}; kept ${keptEquipment}.`, `装备：恢复 ${addedEquipment} 条，保留 ${keptEquipment} 条。`,
        `裝備：還原 ${addedEquipment} 條，保留 ${keptEquipment} 條。`, `장비: ${addedEquipment}개 복원, ${keptEquipment}개 유지.`,
      )
      const targets = addedLiveTargets + keptLiveTargets === 0 ? '' : ' ' + t(
        `Live targets: restored ${addedLiveTargets} paused; kept ${keptLiveTargets}.`, `实时监控：恢复 ${addedLiveTargets} 个停用目标，保留 ${keptLiveTargets} 个。`,
        `即時監控：還原 ${addedLiveTargets} 個停用目標，保留 ${keptLiveTargets} 個。`, `실시간 목표: 일시 정지로 ${addedLiveTargets}개 복원, ${keptLiveTargets}개 유지.`,
      )
      const marketFolders = addedMarketFolders + keptMarketFolders === 0 ? '' : ' ' + t(
        `Market folders: restored ${addedMarketFolders}; kept ${keptMarketFolders}.`, `集市目录：恢复 ${addedMarketFolders} 个，保留 ${keptMarketFolders} 个。`,
        `市集目錄：還原 ${addedMarketFolders} 個，保留 ${keptMarketFolders} 個。`, `거래소 폴더: ${addedMarketFolders}개 복원, ${keptMarketFolders}개 유지.`,
      )
      const marketSearches = addedMarketSearches + keptMarketSearches + skippedMarketSearches === 0 ? '' : ' ' + t(
        `Market searches: restored ${addedMarketSearches}; kept ${keptMarketSearches}; skipped ${skippedMarketSearches}.`,
        `集市搜索：恢复 ${addedMarketSearches} 条，保留 ${keptMarketSearches} 条，跳过 ${skippedMarketSearches} 条。`,
        `市集搜尋：還原 ${addedMarketSearches} 筆，保留 ${keptMarketSearches} 筆，略過 ${skippedMarketSearches} 筆。`,
        `거래소 검색: ${addedMarketSearches}개 복원, ${keptMarketSearches}개 유지, ${skippedMarketSearches}개 건너뜀.`,
      )
      const skippedMonitoring = skippedElectronMonitoring ? ' ' + t('Electron Live targets were not imported.', '未导入 Electron 实时监控目标。', '未匯入 Electron 即時監控目標。', 'Electron 실시간 목표를 가져오지 않았습니다.') : ''
      const skipped = skippedElectronEquipment ? ' ' + t('Electron equipment was not imported.', '未导入 Electron 装备。', '未匯入 Electron 裝備。', 'Electron 장비는 가져오지 않았습니다.') : ''
      const buildEquipment = addedBuildEquipment + keptBuildEquipment === 0 ? '' : ' ' + t(
        `Build equipment: restored ${addedBuildEquipment}; kept ${keptBuildEquipment}.`,
        `构筑装备：恢复 ${addedBuildEquipment} 条，保留 ${keptBuildEquipment} 条。`,
        `構築裝備：還原 ${addedBuildEquipment} 筆，保留 ${keptBuildEquipment} 筆。`,
        `빌드 장비: ${addedBuildEquipment}개 복원, ${keptBuildEquipment}개 유지.`,
      )
      const buildFolders = addedBuildFolders + keptBuildFolders + skippedBuildFolders === 0 ? '' : ' ' + t(
        `Build folders: restored ${addedBuildFolders}; kept ${keptBuildFolders}; skipped ${skippedBuildFolders}.`,
        `构筑目录：恢复 ${addedBuildFolders} 个，保留 ${keptBuildFolders} 个，跳过 ${skippedBuildFolders} 个。`,
        `構築目錄：還原 ${addedBuildFolders} 個，保留 ${keptBuildFolders} 個，略過 ${skippedBuildFolders} 個。`,
        `빌드 폴더: ${addedBuildFolders}개 복원, ${keptBuildFolders}개 유지, ${skippedBuildFolders}개 건너뜀.`,
      )
      const resetBuildMemberships = resetBuildFolderMemberships === 0 ? '' : ' ' + t(
        `Build equipment restored at the root due to unavailable folders: ${resetBuildFolderMemberships}.`,
        `有 ${resetBuildFolderMemberships} 件构筑装备的目录不可用，已恢复到根目录。`,
        `有 ${resetBuildFolderMemberships} 件構築裝備的目錄無法使用，已還原至根目錄。`,
        `폴더가 없어 루트에 복원한 빌드 장비: ${resetBuildFolderMemberships}개.`,
      )
      const custom = addedCustomEquipment + keptCustomEquipment === 0 ? '' : ' ' + t(
        `Custom equipment: restored ${addedCustomEquipment}; kept ${keptCustomEquipment}.`,
        `自定义装备：恢复 ${addedCustomEquipment} 条，保留 ${keptCustomEquipment} 条。`,
        `自訂裝備：還原 ${addedCustomEquipment} 筆，保留 ${keptCustomEquipment} 筆。`,
        `사용자 지정 장비: ${addedCustomEquipment}개 복원, ${keptCustomEquipment}개 유지.`,
      )
      const folders = addedCustomFolders + keptCustomFolders + skippedCustomFolders === 0 ? '' : ' ' + t(
        `Custom folders: restored ${addedCustomFolders}; kept ${keptCustomFolders}; skipped ${skippedCustomFolders}.`,
        `自定义目录：恢复 ${addedCustomFolders} 个，保留 ${keptCustomFolders} 个，跳过 ${skippedCustomFolders} 个。`,
        `自訂目錄：還原 ${addedCustomFolders} 個，保留 ${keptCustomFolders} 個，略過 ${skippedCustomFolders} 個。`,
        `사용자 지정 폴더: ${addedCustomFolders}개 복원, ${keptCustomFolders}개 유지, ${skippedCustomFolders}개 건너뜀.`,
      )
      const resetMemberships = resetCustomFolderMemberships === 0 ? '' : ' ' + t(
        `Restored ${resetCustomFolderMemberships} items at the root because their folders were unavailable.`,
        `有 ${resetCustomFolderMemberships} 件装备的目录不可用，已恢复到根目录。`,
        `有 ${resetCustomFolderMemberships} 件裝備的目錄無法使用，已還原至根目錄。`,
        `폴더가 없어 장비 ${resetCustomFolderMemberships}개를 루트에 복원했습니다.`,
      )
      const skippedEntries = skippedEquipment === 0 ? '' : ' ' + t(
        `Skipped ${skippedEquipment} unsupported equipment entries.`, `跳过 ${skippedEquipment} 条不受支持的装备记录。`,
        `略過 ${skippedEquipment} 筆不支援的裝備記錄。`, `지원되지 않는 장비 ${skippedEquipment}개를 건너뛰었습니다.`,
      )
      const omittedMetadata = omittedEquipmentMetadata ? ' ' + t(
        'Some equipment organization or source details were not imported.', '部分装备分类或来源详情未导入。',
        '部分裝備分類或來源詳細資料未匯入。', '일부 장비 분류 또는 출처 세부 정보를 가져오지 않았습니다.',
      ) : ''
      message.set(builds + equipment + marketFolders + marketSearches + buildEquipment + buildFolders + resetBuildMemberships + custom + folders + resetMemberships + targets + skipped + skippedEntries + omittedMetadata + skippedMonitoring)
    })
  }

  function apply(command: PobBuildCommand): boolean {
    return commit((session) => session.apply(command), command.type === 'set-attribute-selector' && command.name === 'activeConfigSet')
  }

  function applyTrial(target: EquipmentTrialTarget): boolean {
    if (workspace() !== 'buildEquipment' || marketBusy() || pendingBackup()) return false
    if (!commit((session) => applyEquipmentTrial(session, target))) return false
    page.set('equipment')
    workspace.set('build')
    message.set(t('Slot replaced. Save the build to keep the change.', '已替换槽位。请保存构筑以保留更改。',
      '已替換欄位。請儲存構築以保留變更。', '슬롯을 교체했습니다. 변경을 유지하려면 빌드를 저장하세요.'))
    return true
  }

  function favoriteEquipment({ raw, equipmentSetId, itemId, slotName }: FavoriteSlotSelection) {
    const buildId = current()?.session.buildId
    if (!buildId || workspace() !== 'build' || page() !== 'equipment' || marketBusy() || pending() || pendingBackup()) return
    void fileAction(async () => {
      const result = await host.call('equipment.build.favoriteSlot', {
        id: crypto.randomUUID(), raw, source: { kind: 'equipment-favorite', buildId, equipmentSetId, itemId, slotName },
      }, { timeout: 0 }) as { status: 'saved' | 'source-added' | 'unchanged'; archived: boolean }
      const text = result.status === 'saved'
        ? t('Slot equipment saved to the build library.', '槽位装备已收藏到构筑装备库。', '欄位裝備已收藏到構築裝備庫。', '슬롯 장비를 빌드 장비 보관함에 저장했습니다.')
        : result.status === 'source-added'
          ? t('Slot source added to the existing equipment entry.', '已将槽位来源加入现有装备条目。', '已將欄位來源加入現有裝備條目。', '기존 장비 항목에 슬롯 출처를 추가했습니다.')
          : t('This slot equipment is already favorited.', '已收藏此槽位装备。', '已收藏此欄位裝備。', '이미 즐겨찾기에 추가한 슬롯 장비입니다.')
      message.set(text + (result.archived ? ' ' + t('The entry is archived.', '该条目处于归档状态。', '此條目已歸檔。', '이 항목은 보관되었습니다.') : ''))
    })
  }

  function commit(edit: (session: ActiveBuildSession) => PobBuildChange, resetConfig = false): boolean {
    if (busy() || pending()) return false
    const session = current()?.session
    if (!session) return false
    try {
      const change = edit(session)
      if (change.changed) {
        clearCalculation()
        if (resetConfig) configOptions.set([])
        revision.set(change.revision)
        message.set('')
        return true
      }
    } catch (error) { reportError(error) }
    return false
  }

  async function calculate(restart = false) {
    const build = current()
    if (!build || calculating()) return
    const snapshot = build.session.object.snapshot()
    const id = ++request
    const matches = () => id === request && current()?.session === build.session && revision() === snapshot.revision
    calculating.set(true)
    calcError.set('')
    result.set(null)
    try {
      const stats = await host.call('build.calculate', { xml: snapshot.xml, restart }, { timeout: 0 }) as CalcResult
      if (matches()) {
        result.set(stats)
        configOptions.set((stats.CalculationConfig?.options || []).map(({ value: _value, ...option }) => option))
      }
    } catch (error) {
      if (matches()) calcError.set(error instanceof Error ? error.message : String(error))
    } finally {
      if (matches()) calculating.set(false)
    }
  }

  const saveLabel = () => t('Save build', '保存构筑', '儲存構築', '빌드 저장')
  const unsavedLabel = () => t('This build has unsaved changes.', '当前构筑有未保存的更改。', '目前構築有未儲存的變更。', '저장하지 않은 변경 사항이 있습니다.')
  const tabs: [Page, () => string][] = [
    ['equipment', () => t('Equipment', '装备', '裝備', '장비')],
    ['skills', () => t('Skills', '技能', '技能', '스킬')],
    ['config', () => t('Configuration', '配置', '設定', '설정')],
    ['stats', () => t('Stats', '属性', '屬性', '능력치')],
    ['damage', () => t('Damage structure', '伤害结构', '傷害結構', '피해 구조')],
    ['investment', () => t('Attribute gains', '属性收益', '屬性收益', '속성 수익')],
  ]
  if (__SUPERPOE_NSH_TREE__) tabs.push(['tree', () => t('Passive tree', '天赋树', '天賦樹', '패시브 트리')])
  const stats: [keyof CalcResult, () => string][] = [
    ['Life', () => t('Life', '生命', '生命', '생명력')],
    ['Mana', () => t('Mana', '魔力', '魔力', '마나')],
    ['EnergyShield', () => t('Energy Shield', '能量护盾', '能量護盾', '에너지 보호막')],
    ['Str', () => t('Strength', '力量', '力量', '힘')],
    ['Dex', () => t('Dexterity', '敏捷', '敏捷', '민첩')],
    ['Int', () => t('Intelligence', '智慧', '智慧', '지능')],
    ['TotalDPS', () => t('Main skill DPS', '主技能 DPS', '主技能 DPS', '주 스킬 DPS')],
    ['FullDPS', () => t('Full DPS', '总 DPS', '總 DPS', '전체 DPS')],
    ['AllDPS', () => t('All enabled skills DPS', '启用技能合计 DPS', '啟用技能合計 DPS', '활성 스킬 합계 DPS')],
  ]

  return <View style={{ flex: 1, padding: 16, gap: 10, backgroundColor: '#101822' }}>
    <View style={row}>
      <Text style={{ color: '#f0f5ff', fontSize: 21, fontWeight: '700', flexGrow: 1 }}>
        {t('SuperPoE2 · Offline Build Preview', 'SuperPoE2 · 离线构筑预览', 'SuperPoE2 · 離線構築預覽', 'SuperPoE2 · 오프라인 빌드 미리보기')}
      </Text>
      {Object.entries(languages).map(([id, label]) => <Action label={label} selected={language() === id} disabled={busy() || marketBusy() || !!pending()}
        onPress={() => changeSettings({ language: id as Language })} />)}
      <Action label={t('Build workspace', '构筑中心', '構築中心', '빌드 작업 공간')} selected={workspace() === 'build'}
        disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('build')} />
      <If when={__SUPERPOE_NSH_MARKET__}>
        <Action label={t('Official marketplace', '官方集市', '官方市集', '공식 거래소')} selected={workspace() === 'market'}
          disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('market')} />
        <Action label={t('Custom equipment', '自定义装备', '自訂裝備', '사용자 지정 장비')} selected={workspace() === 'customEquipment'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => workspace.set('customEquipment')} />
        <Action label={t('Build equipment library', '构筑装备库', '構築裝備庫', '빌드 장비 보관함')} selected={workspace() === 'buildEquipment'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => workspace.set('buildEquipment')} />
      </If>
      <Action label={t('Reference resources', '参考资料', '參考資料', '참고 자료')} selected={workspace() === 'reference'}
        disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('reference')} />
      <If when={__SUPERPOE_NSH_WINDOWS__}>
        <Action label={t('Currency market', '通货行情', '通貨行情', '통화 시세')} selected={workspace() === 'currency'}
          disabled={busy() || marketBusy() || !!pending()} onPress={() => workspace.set('currency')} />
      </If>
    </View>
    <View style={row}>
      <Action label={t('PoE2 Assistant', 'PoE2 助手', 'PoE2 助手', 'PoE2 도우미')} selected={agentOpen()}
        onPress={() => agentOpen.set(!agentOpen())} />
      <Action label={t('App settings', '应用设置', '應用設定', '앱 설정')} selected={settingsOpen()}
        disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => settingsOpen.set(!settingsOpen())} />
      <If when={__SUPERPOE_NSH_WINDOWS__}>
        <Action label={t('Story guide', '剧情指引', '劇情指引', '스토리 가이드')} selected={workspace() === 'story'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => workspace.set('story')} />
        <Action label={t('System clock', '系统时间', '系統時間', '시스템 시계')}
          disabled={busy() || !!pending()} onPress={() => showTimer('clock')} />
        <Action label={t('Map timer', '异界地图计时', '異界地圖計時', '지도 타이머')}
          disabled={busy() || !!pending()} onPress={() => showTimer('map')} />
        <Action label={t('Campaign timer', '故事开荒计时', '故事開荒計時', '캠페인 타이머')}
          disabled={busy() || !!pending()} onPress={() => showTimer('campaign')} />
      </If>
    </View>
    <If when={settingsOpen()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
        <Caption value={settings().defaultRealm === 'cn'
          ? t('Default realm: China', '默认区服：国服', '預設區服：國服', '기본 서버: 중국')
          : t('Default realm: Global', '默认区服：国际服', '預設區服：國際服', '기본 서버: 글로벌')} />
        <Action label={t('Default: China', '默认国服', '預設國服', '기본: 중국')} selected={settings().defaultRealm === 'cn'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => changeSettings({ defaultRealm: 'cn' })} />
        <Action label={t('Default: Global', '默认国际服', '預設國際服', '기본: 글로벌')} selected={settings().defaultRealm === 'global'}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => changeSettings({ defaultRealm: 'global' })} />
        <Action label={settings().confirmUnsavedExit
          ? t('Exit confirmation: On', '退出确认：开启', '離開確認：開啟', '종료 확인: 켜짐')
          : t('Exit confirmation: Off', '退出确认：关闭', '離開確認：關閉', '종료 확인: 꺼짐')}
          disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()}
          onPress={() => changeSettings({ confirmUnsavedExit: !settings().confirmUnsavedExit })} />
      </View>
    </If>
    <If when={settingsOpen() && shortcut}>
      <AgentShortcutSettingsRow t={t} shortcut={shortcut!} />
    </If>
    <If when={settingsOpen() && updateStatus()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
        <Caption value={t('NSH Preview', 'NSH 预览版', 'NSH 預覽版', 'NSH 프리뷰') + ' ' + updateStatus()?.version} />
        <If when={updateStatus()?.enabled}>
          <Action label={t('Check preview updates', '检查预览版更新', '檢查預覽版更新', '프리뷰 업데이트 확인')}
            disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => void fileAction(async () => {
              offeredUpdate.set(null)
              let version: string | null
              if (__SUPERPOE_NSH_WINDOWS__) {
                version = await host.call('previewUpdate.check', null, { timeout: 0 }) as string | null
              } else {
                const update = await checkForUpdate()
                if (update && !update.canInstall) throw new Error(t('Move the preview to a writable folder to update it.', '请将预览版移到可写目录再更新。', '請將預覽版移到可寫目錄再更新。', '프리뷰를 쓰기 가능한 폴더로 옮긴 후 업데이트하세요.'))
                version = update?.version ?? null
              }
              offeredUpdate.set(version)
              if (!version) message.set(t('NSH Preview is up to date.', 'NSH 预览版已是最新。', 'NSH 預覽版已是最新。', '최신 NSH 프리뷰입니다.'))
            })} />
          <If when={offeredUpdate()}>
            <Caption value={t('Update available:', '可用更新：', '可用更新：', '업데이트:') + ' ' + offeredUpdate()} />
            <Action label={t('Install update and close', '安装更新并关闭', '安裝更新並關閉', '업데이트 설치 후 닫기')}
              disabled={busy() || marketBusy() || !!pending() || !!pendingBackup()} onPress={() => safeTransition(() => void fileAction(async () => {
                offeredUpdate.set(null)
                if (__SUPERPOE_NSH_WINDOWS__) await host.call('previewUpdate.install', null, { timeout: 0 })
                else {
                  await downloadUpdate()
                  await installOnQuit()
                }
                win.close()
              }))} />
          </If>
        </If>
      </View>
    </If>
    <If when={pendingBackup()}>
      <View style={{ ...row, padding: 8, backgroundColor: '#192536' }}>
        <Caption value={t('Merge builds, equipment, reference sites and paused Live targets, and apply backup settings?', '合并构筑、装备、资料站和停用的购买目标，并应用备份包含的设置？', '合併構築、裝備、資料站與停用的購買目標，並套用備份設定？', '빌드, 장비, 참고 사이트와 일시 정지된 실시간 목표를 합치고 백업 설정을 적용할까요?')} />
        <Action label={t('Confirm backup restore', '确认恢复备份', '確認還原備份', '백업 복원 확인')} disabled={busy() || marketBusy()} onPress={restoreBackup} />
        <Action label={t('Cancel backup restore', '取消恢复备份', '取消還原備份', '백업 복원 취소')} onPress={() => pendingBackup.set(null)} />
      </View>
    </If>
    <Dialog open={!!pending()} role="alertdialog" accessibilityLabel={unsavedLabel()} animation="none"
      closeOnBackdropPress={false} closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open) pending.set(null) }}
      onOpen={() => { if (win.state().focused) cancelPendingButton?.focus() }}
      backdropStyle={{ backgroundColor: '#101822aa' }}
      style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ ...row, padding: 10, backgroundColor: '#653b22', borderRadius: 6 }}>
        <Caption value={unsavedLabel()} />
        <Action label={saveLabel()} disabled={busy()} onPress={async () => {
          const next = pending()
          if (next && await save()) { pending.set(null); next.run() }
        }} />
        <Action label={t('Discard changes', '放弃更改', '捨棄變更', '변경 사항 버리기')} disabled={busy()}
          onPress={() => { const next = pending(); pending.set(null); next?.run() }} />
        <Action label={t('Cancel', '取消', '取消', '취소')} disabled={busy()} onPress={() => pending.set(null)}
          buttonRef={(button) => { cancelPendingButton = button }} />
      </View>
    </Dialog>
    <AgentPanel open={agentOpen()} session={current()?.session ?? null} revision={revision()} buildName={name()} t={t} conversation={conversation}
      questionsOpen={agentQuestionsOpen()} toggleQuestions={() => agentQuestionsOpen.set(!agentQuestionsOpen())}
      locked={assistantLocked()} close={() => agentOpen.set(false)}
      openEquipment={() => { workspace.set('build'); page.set('equipment'); agentOpen.set(false) }}
      openSkills={(groupId) => {
        agentSkillFocus.set(groupId ? { id: groupId } : undefined)
        workspace.set('build'); page.set('skills'); agentOpen.set(false)
      }} />
    <If when={workspace() === 'market' || marketLiveRunning()}>
      <MarketPage visible={workspace() === 'market'} hidden={busy() || !!pending() || minimized()} onBusy={marketBusy.set} t={t}
        onLiveRunning={marketLiveRunning.set}
        onLiveState={(state) => { if (__SUPERPOE_NSH_WINDOWS__) receiveLiveOpportunities(state) }}
        realm={marketRealm()} onRealmChange={selectMarketRealm} onPriceResult={(result) => marketQuote.set(result ? tradeEvidence(result) : undefined)} capturedText={hotkeyDraft()} onCaptureUsed={() => hotkeyDraft.set(null)} />
    </If>
    <If when={__SUPERPOE_NSH_MARKET__ && workspace() === 'customEquipment'}><LocalEquipmentPage scope="custom" t={t} locked={busy() || !!pending() || !!pendingBackup()} /></If>
    <If when={__SUPERPOE_NSH_MARKET__ && workspace() === 'buildEquipment'}>
      <LocalEquipmentPage scope="build" t={t} locked={busy() || !!pending() || !!pendingBackup()} onOpenBuild={open} onApplyTrial={applyTrial}
        session={current()?.session ?? null} revision={revision()} buildName={name()} onWriting={busy.set} />
    </If>
    <If when={workspace() === 'reference'}><ReferencePage t={t} locked={busy() || !!pending()} /></If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && workspace() === 'story'}>
      <StoryGuidePage t={t} realm={settings().defaultRealm} locked={busy() || marketBusy() || !!pending() || !!pendingBackup()} runFileAction={fileAction} />
    </If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && workspace() === 'currency'}><CurrencyPage t={t} realm={marketRealm()} onRealmChange={selectMarketRealm} /></If>
    <If when={workspace() === 'build'}>
    <View style={{ flex: 1, flexDirection: 'row', gap: 14 }}>
      <View style={{ width: 250, gap: 8, padding: 10, backgroundColor: '#192536', borderRadius: 6 }}>
        <Caption value={t('BUILD LIBRARY', '构筑库', '構築庫', '빌드 라이브러리')} />
        <Action label={t('Open .spoe…', '打开 .spoe…', '開啟 .spoe…', '.spoe 열기…')}
          onPress={importFile} disabled={busy() || !!pending()} />
        <Action label={t('Export backup…', '导出备份…', '匯出備份…', '백업 내보내기…')}
          onPress={saveBuildBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
        <Action label={t('Restore backup…', '恢复备份…', '還原備份…', '백업 복원…')}
          onPress={chooseBackup} disabled={busy() || !!pending() || !!pendingBackup()} />
        <Field label="PoB Code" value={code()} onChange={code.set} multiline disabled={busy() || !!pending()} />
        <Action label={t('Import PoB Code', '导入 PoB Code', '匯入 PoB Code', 'PoB Code 가져오기')}
          onPress={importCode} disabled={busy() || !!pending() || !code().trim()} />
        <Field label={t('poe.ninja character link', 'poe.ninja 角色链接', 'poe.ninja 角色連結', 'poe.ninja 캐릭터 링크')}
          value={ninjaUrl()} onChange={ninjaUrl.set} disabled={busy() || !!pending()} />
        <Action label={t('Import poe.ninja character', '导入 poe.ninja 角色', '匯入 poe.ninja 角色', 'poe.ninja 캐릭터 가져오기')}
          onPress={() => importRemoteBuild('poe-ninja')} disabled={busy() || !!pending() || !ninjaUrl().trim()} />
        <Field label={t('WeGame share link', 'WeGame 分享链接', 'WeGame 分享連結', 'WeGame 공유 링크')}
          value={wegameUrl()} onChange={wegameUrl.set} disabled={busy() || !!pending()} />
        <Action label={t('Import WeGame build', '导入 WeGame 构筑', '匯入 WeGame 構築', 'WeGame 빌드 가져오기')}
          onPress={() => importRemoteBuild('wegame')} disabled={busy() || !!pending() || !wegameUrl().trim()} />
        <List each={library()} keyExtractor={(entry: LibraryEntry) => entry.id} estimatedItemSize={40} style={{ flex: 1 }}>
          {(entry: () => LibraryEntry) => <Action label={entry().name} selected={entry().id === current()?.session.buildId}
            onPress={() => open(entry().id)} disabled={busy() || !!pending()} />}
        </List>
      </View>
      <View style={{ flex: 1, gap: 10, padding: 12, backgroundColor: '#192536', borderRadius: 6 }}>
        <If when={object()} else={<Caption value={t('Open a build or paste a PoB Code to begin.', '打开构筑或粘贴 PoB Code 开始。', '開啟構築或貼上 PoB Code 開始。', '빌드를 열거나 PoB Code를 붙여 넣으세요.')} />}>
          <View style={row}>
            <Field label={t('Build name', '构筑名称', '構築名稱', '빌드 이름')} value={name()} onChange={name.set} disabled={busy() || !!pending()} />
            <Caption value={dirty() ? t('Unsaved', '未保存', '未儲存', '저장 안 됨') : t('Saved', '已保存', '已儲存', '저장됨')} />
            <Action label={saveLabel()} onPress={() => void save()} disabled={busy() || !!pending() || !dirty() || !name().trim()} />
            <Action label={t('Export .spoe…', '导出 .spoe…', '匯出 .spoe…', '.spoe 내보내기…')} onPress={exportFile} disabled={busy() || !!pending() || !name().trim()} />
            <Action label={t('Copy PoB Code', '复制 PoB Code', '複製 PoB Code', 'PoB Code 복사')} disabled={busy() || !!pending()}
              onPress={() => void fileAction(async () => {
                if (await Clipboard.writeText(object()!.toCode()) === 'failed') throw new Error('Clipboard write failed')
                message.set(t('Copied PoB Code.', '已复制 PoB Code。', '已複製 PoB Code。', 'PoB Code를 복사했습니다.'))
              })} />
          </View>
          <View style={row}>
            {tabs.map(([id, label]) => <Action label={label()} onPress={() => page.set(id)} selected={page() === id} />)}
            <Action label={calculating() ? t('Calculating…', '计算中…', '計算中…', '계산 중…') : t('Calculate', '计算', '計算', '계산')}
              disabled={calculating() || busy() || !!pending()} onPress={() => { page.set('stats'); void calculate() }} />
            <If when={calcError()}>
              <Action label={t('Restart calculation', '重启计算', '重新啟動計算', '계산 다시 시작')}
                disabled={calculating() || busy() || !!pending()} onPress={() => { page.set('stats'); void calculate(true) }} />
            </If>
          </View>
          <If when={calcError()}>
            <Caption value={t('Calculation unavailable: ', '计算不可用：', '計算無法使用：', '계산할 수 없음: ') + calcError()} />
          </If>
          <If when={page() === 'equipment'}>
            <EquipmentEditor object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={busy() || !!pending()}
              onFavorite={__SUPERPOE_NSH_MARKET__ ? favoriteEquipment : undefined} />
          </If>
          <If when={page() === 'skills'}>
            <SkillEditor object={object()!} revision={revision()} focusGroup={agentSkillFocus()} apply={apply} reject={reportError} t={t} locked={busy() || !!pending()} />
          </If>
          <If when={page() === 'config'}>
            <ConfigEditor object={object()!} revision={revision()} apply={apply} reject={reportError} t={t} locked={busy() || !!pending()} options={configOptions()} />
          </If>
          <If when={page() === 'stats'}>
            <If when={result()} else={<Caption value={t('No result for the current build revision.', '当前构筑版本暂无计算结果。', '目前構築版本暫無計算結果。', '현재 빌드 버전의 결과가 없습니다.')} />}>
              {stats.map(([key, label]) => <Caption value={label() + ': ' + (result()?.[key] ?? '—')} />)}
            </If>
          </If>
          <If when={page() === 'damage'}><DamageReport result={result()} buildName={name()} locked={busy() || !!pending() || calculating()} t={t} /></If>
          <If when={page() === 'investment'}>
            <InvestmentPage session={current()!.session} revision={revision()} buildName={name()} locked={busy() || !!pending()} t={t} />
          </If>
          <If when={__SUPERPOE_NSH_TREE__ && page() === 'tree'}>
            <TreePage session={current()!.session} revision={revision()} language={language()}
              hidden={busy() || !!pending() || minimized()} apply={apply}
              restore={(xml) => commit((session) => session.restoreXml(xml))} reject={reportError} t={t} />
          </If>
        </If>
      </View>
    </View>
    </If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && clipboardFallback()}>
      <Action label={t('Load item from current clipboard', '从当前剪贴板载入装备', '從目前剪貼簿載入裝備', '현재 클립보드에서 장비 불러오기')}
        disabled={busy() || marketBusy() || !!pending()} onPress={loadCurrentClipboard} />
    </If>
    <If when={__SUPERPOE_NSH_WINDOWS__ && __SUPERPOE_NSH_MARKET__ && clipboardReplacementAvailable()}>
      <Action label={t('Allow next Ctrl+D to replace clipboard', '允许下次 Ctrl+D 覆盖剪贴板', '允許下次 Ctrl+D 覆蓋剪貼簿', '다음 Ctrl+D에 클립보드 교체 허용')}
        disabled={busy() || marketBusy() || !!pending()} onPress={allowNextClipboardReplacement} />
    </If>
    <Caption value={message() || (__SUPERPOE_NSH_WINDOWS__ ? 'Windows x64 · NSH 0.7.2' : 'macOS arm64 · NSH 0.7.2')} />
  </View>
}

mount(App)
