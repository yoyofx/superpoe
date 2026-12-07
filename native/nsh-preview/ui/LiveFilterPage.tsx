import { cleanup, Clipboard, computed, effect, host, List, signal, View } from 'nsh'
import { isCurrencyMarketSnapshot, isFreshCurrencyMarketSnapshot } from '@/engine/currencyMarketSnapshot'
import { planNeedsPrices, validateFilterPlan } from '@/engine/filterPlanConfig'
import { generateLiveFilterPreview, validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { bytesToBase64, decodeFilterShareCode, encodeFilterShareCode } from '@/engine/filterShareCode'
import { buildFilterPlanZip, validateFilterSoundDestinations } from '@/engine/filterZip'
import type { Language } from '@/i18n/translationLoader'
import type { FilterPlan, FilterPlanItem, FilterPlanRule } from '@/types/filterPlan'
import type { MarketRealm } from '@/types/market'
import { Action, Caption, EditField, Field, row } from './controls'
import type { Translate } from './editors'
import { LiveFilterNewPlan } from './LiveFilterNewPlan'
import { LiveFilterRuleEditor } from './LiveFilterRuleEditor'
import { NeverSinkPicker } from './NeverSinkPicker'
import { filterWriteBlockers, pickFilterBase, readFilterCatalog, readFilterPlan, type FilterBaseFile, type FilterInputs } from './liveFilterInputs'
import type { createLiveFilterRefresh } from './LiveFilterRefresh'

interface PlanSummary { index: number; realm: MarketRealm; league: string; name: string; baseName: string | null; local: boolean }
interface Library { revision: number; plans: PlanSummary[]; selectedIndex: number | null }
type DraftScope = { realm: MarketRealm } & ({ index: number } | { league: string })
type DraftDestination = { name: string } | { update: true }
interface RuleDraft { plan: PlanSummary; value: FilterPlan; catalog: FilterPlanItem[]; base: FilterBaseFile | null }
interface Preview { revision: number; plan: PlanSummary; language: Language; rules: FilterPlan | null; result: ReturnType<typeof generateLiveFilterPreview>; fingerprint: string; priced: boolean }
interface Installation { id: string; path: string; name: string; refreshRealm: MarketRealm | null }
interface Confirmation { id: string; path: string; kind: 'install' | 'uninstall'; sounds: string[] }
interface PendingFileChange extends Confirmation { candidate?: Preview }

async function readInputs(plan: PlanSummary, revision: number, language: Language) {
  const [input, catalog] = await Promise.all([
    host.call<FilterInputs>('liveFilter.inputs', { index: plan.index, realm: plan.realm, revision }),
    readFilterCatalog(language),
  ])
  return { input, catalog }
}

function ScanCountdown(props: { nextAt: number; t: Translate }) {
  const seconds = signal(0)
  effect(() => {
    const deadline = props.nextAt
    let timer: ReturnType<typeof setTimeout> | undefined
    function tick() {
      const remaining = Math.max(0, deadline - performance.now())
      seconds.set(Math.ceil(remaining / 1000))
      if (remaining > 0) timer = setTimeout(tick, Math.ceil(remaining % 1000 || 1000))
    }
    tick()
    cleanup(() => { if (timer !== undefined) clearTimeout(timer) })
  })
  return <Caption value={props.t(`Next scan in ${seconds()}s`, `下次扫描约 ${seconds()} 秒后`,
    `下次掃描約 ${seconds()} 秒後`, `다음 검사까지 ${seconds()}초`)} />
}

export function LiveFilterPage(props: {
  t: Translate; realm: MarketRealm; language: Language; locked: boolean;
  refresh: ReturnType<typeof createLiveFilterRefresh>;
  onRealmChange: (realm: MarketRealm) => void;
}) {
  const { t } = props
  const library = signal<Library | null>(null)
  const selected = signal<number | null>(null)
  const override = signal<{ plan: PlanSummary; file: FilterBaseFile } | null>(null)
  const neverSinkPlan = signal<PlanSummary | null>(null)
  const ruleDraft = signal<RuleDraft | null>(null)
  const editorOpen = signal(false)
  const draft = signal<Preview | null>(null)
  const installations = signal<Installation[]>([])
  const managing = signal(false)
  const confirmation = signal<PendingFileChange | null>(null)
  const deleteCandidate = signal<PlanSummary | null>(null)
  const notice = signal('')
  const copied = signal(false)
  const importOpen = signal(false)
  const importCode = signal('')
  const importName = signal('')
  const importLeague = signal('')
  const newPlan = signal<{ realm: MarketRealm; initialLeague: string; catalog: FilterPlanItem[] } | null>(null)
  const saveMode = signal<'copy' | 'update' | null>(null)
  const saveName = signal('')
  const updatingDraft = () => saveMode() === 'update'
  const working = signal(false)
  const error = signal('')
  const refreshSettings = props.refresh.settings
  const showRefreshSettings = signal(false)
  const refreshPaused = () => refreshSettings()?.paused[props.realm] === true
  const scanState = () => props.refresh.scanState[props.realm]()
  const pausedLabel = () => t('Automatic refresh paused for this realm.', '该区服的自动刷新已暂停。', '該區服的自動重新整理已暫停。', '해당 서버의 자동 새로고침이 일시 중지되었습니다.')
  const locked = () => props.locked || working()
  const navigationLocked = () => locked() || !!confirmation() || !!deleteCandidate() || importOpen() || !!saveMode() || !!newPlan()
  let mounted = true
  cleanup(() => {
    mounted = false
    const pending = confirmation()
    if (pending) void cancelConfirmation(pending).catch(() => {})
  })
  const plans = computed(() => library()?.plans.filter(plan => plan.realm === props.realm) ?? [])
  const plan = computed(() => plans().find(item => item.index === selected()) ?? plans()[0])
  const neverSinkOpen = () => !!plan() && neverSinkPlan() === plan()
  const edited = computed(() => {
    const value = ruleDraft()
    return value && value.plan === plan() ? value : null
  })
  const replacement = computed(() => {
    const value = override()
    return value && value.plan === plan() ? value.file : null
  })
  const editorBase = () => replacement() ?? edited()?.base ?? null
  const preview = computed(() => {
    const value = draft()
    return value && value.plan === plan() && value.revision === library()?.revision && value.language === props.language
      && value.rules === (edited()?.value ?? null) ? value.result : null
  })
  const installable = () => {
    const result = preview()?.planPreview
    return !!result && !filterWriteBlockers(result).length && !edited() && !replacement()
  }
  const detail = computed(() => {
    const result = preview()?.planPreview
    return result ? [...filterWriteBlockers(result).map(text => `! ${text}`), ...result.warnings,
      ...result.applied.map(rule => `${rule.name} · ${rule.count}`)] : []
  })
  const lines = computed(() => preview()?.planPreview.text.split(/\r?\n/, 200).map((text, index) => ({ text, index })) ?? [])

  function resetPreview() {
    draft.set(null)
    copied.set(false)
  }

  function resetSelection() {
    selected.set(null)
    override.set(null)
    neverSinkPlan.set(null)
    newPlan.set(null)
    deleteCandidate.set(null)
    discardRules()
  }

  function discardRules() {
    ruleDraft.set(null)
    editorOpen.set(false)
    saveMode.set(null)
    error.set('')
    resetPreview()
  }

  async function run(action: () => Promise<void>) {
    if (locked()) return
    working.set(true)
    error.set('')
    notice.set('')
    try { await action() } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mounted) working.set(false)
    }
  }

  async function readLibrary(pick: boolean) {
    const next = await host.call<Library | null>('liveFilter.library', { pick }, { timeout: 0 })
    if (!mounted || !next) return
    resetSelection()
    library.set(next)
  }

  let loadingStarted = false
  effect(() => {
    if (loadingStarted || locked()) return
    loadingStarted = true
    void run(() => readLibrary(false))
  })

  function toggleRefreshPause() {
    const realm = props.realm
    const paused = !refreshPaused()
    void run(() => props.refresh.setPaused(realm, paused))
  }

  function applyRefreshInterval(value: string) {
    void run(async () => {
      const minutes = Number(value)
      if (!/^\d+$/.test(value.trim()) || minutes < 1 || minutes > 1440) {
        throw new Error(t('Enter a whole number from 1 to 1440 minutes.', '请输入 1 到 1440 之间的整数分钟。', '請輸入 1 到 1440 之間的整數分鐘。', '1~1440 사이의 정수 분을 입력하세요.'))
      }
      await props.refresh.setInterval(minutes)
    })
  }

  function selectRealm(realm: MarketRealm) {
    if (locked() || realm === props.realm) return
    resetSelection()
    props.onRealmChange(realm)
  }

  function selectPlan(index: number) {
    if (locked() || index === plan()?.index) return
    resetSelection()
    selected.set(index)
  }

  function usePreviewBase(current: PlanSummary, base: FilterBaseFile) {
    if (!mounted || plan() !== current) return
    override.set({ plan: current, file: base })
    resetPreview()
  }

  function pickBase() {
    const current = plan()
    if (!current) return
    void run(async () => {
      const base = await pickFilterBase()
      if (base) usePreviewBase(current, base)
    })
  }

  function openNewPlan() {
    const realm = props.realm, initialLeague = plan()?.league ?? '', language = props.language
    void run(async () => {
      const catalog = await readFilterCatalog(language)
      if (mounted && props.realm === realm) newPlan.set({ realm, initialLeague, catalog })
    })
  }

  function editRules() {
    const current = plan(), revision = library()?.revision
    if (locked() || !current || revision === undefined) return
    if (edited()) {
      editorOpen.set(true)
      return
    }
    const language = props.language
    void run(async () => {
      const { input, catalog } = await readInputs(current, revision, language)
      if (!mounted || plan() !== current) return
      const base = input.base !== null && current.baseName ? { name: current.baseName, text: input.base } : null
      ruleDraft.set({ plan: current, value: readFilterPlan(input, catalog), catalog, base })
      resetPreview()
      editorOpen.set(true)
    })
  }

  function changeRules(rules: FilterPlanRule[]) {
    const current = edited()
    if (locked() || !current) return
    ruleDraft.set({ ...current, value: { ...current.value, rules } })
    error.set('')
    resetPreview()
  }

  function openDraftSave(mode: 'copy' | 'update') {
    saveName.set('')
    error.set('')
    notice.set('')
    saveMode.set(mode)
  }

  function saveDraft() {
    const current = edited()
    if (!current || !saveMode()) return
    const destination: DraftDestination = updatingDraft() ? { update: true } : { name: saveName() }
    void run(() => persistDraft({ index: current.plan.index, realm: current.plan.realm }, current.value, editorBase(), destination))
  }

  async function persistDraft(scope: DraftScope, value: FilterPlan, picked: FilterBaseFile | null, destination: DraftDestination) {
    const revision = library()?.revision
    if (revision === undefined) return
    const plan = validateFilterPlan(value)
    const base = plan.standalone ? null : picked
    const updating = 'update' in destination
    if (!updating && !plan.standalone && !base) {
      throw new Error(t('Choose a base filter before saving this draft.', '请先选择基础过滤器再保存草稿。', '請先選擇基礎過濾器再儲存草稿。', '초안을 저장하기 전에 기본 필터를 선택하세요.'))
    }
    if (base) validateLiveFilterBase(base.text)
    const request = { ...scope, revision, plan, base }
    const next = updating
      ? await host.call<Library>('liveFilter.updateDraft', request, { timeout: 0 })
      : await host.call<Library>('liveFilter.saveDraft', { ...request, name: destination.name.trim() }, { timeout: 0 })
    if (!mounted) return
    resetSelection()
    library.set(next)
    selected.set(next.selectedIndex)
    notice.set(updating
      ? t('NSH filter plan updated.', '已更新 NSH 过滤器方案。', '已更新 NSH 過濾器方案。', 'NSH 필터 계획을 업데이트했습니다.')
      : 'index' in scope
        ? t('Filter draft saved as an NSH plan.', '草稿已另存到 NSH 方案库。', '草稿已另存到 NSH 方案庫。', '초안을 NSH 계획으로 저장했습니다.')
        : t('New NSH filter plan saved.', '已保存新的 NSH 过滤器方案。', '已儲存新的 NSH 過濾器方案。', '새 NSH 필터 계획을 저장했습니다.'))
  }

  function openPlanDeletion() {
    const current = plan()
    if (!current?.local || navigationLocked()) return
    error.set('')
    notice.set('')
    deleteCandidate.set(current)
  }

  function confirmPlanDeletion() {
    const current = deleteCandidate(), revision = library()?.revision
    if (!current || current !== plan() || revision === undefined) return
    void run(async () => {
      const next = await host.call<Library>('liveFilter.deletePlan', { index: current.index, realm: current.realm, revision }, { timeout: 0 })
      if (!mounted) return
      resetSelection()
      library.set(next)
      notice.set(t('NSH filter plan deleted.', '已删除 NSH 过滤器方案。', '已刪除 NSH 過濾器方案。', 'NSH 필터 계획을 삭제했습니다.'))
    })
  }

  async function compile(current: PlanSummary, revision: number, language: Language, rules: FilterPlan | null,
    options: { picked?: FilterBaseFile | null; pricedQuotesOnly?: boolean } = {}) {
    const { input, catalog } = await readInputs(current, revision, language)
    const validated = rules ? validateFilterPlan(rules) : readFilterPlan(input, catalog)
    const rawBase = options.picked?.text ?? input.base
    if (!validated.standalone && rawBase === null) {
      throw new Error(input.baseError ?? t('Choose a base filter first.', '请先选择基础过滤器。', '請先選擇基礎過濾器。', '기본 필터를 먼저 선택하세요.'))
    }
    const base = validated.standalone || rawBase === null ? undefined : validateLiveFilterBase(rawBase)
    const priced = planNeedsPrices(validated)
    const quote = input.quote
    const snapshot = (!options.pricedQuotesOnly || priced) && isCurrencyMarketSnapshot(quote, current.realm)
      && quote.leagueId === current.league && isFreshCurrencyMarketSnapshot(quote) ? quote : undefined
    if (priced && !snapshot) {
      throw new Error(t('Refresh prices for this plan’s realm and league in Electron, then retry.', '请在 Electron 刷新此方案区服和赛季的行情，然后重试。', '請在 Electron 更新此方案區服和賽季的行情，再試一次。', 'Electron에서 이 필터의 서버와 리그 시세를 새로 고친 후 다시 시도하세요.'))
    }
    return { result: generateLiveFilterPreview(validated, catalog, base, snapshot), fingerprint: input.fingerprint, priced }
  }

  function generate() {
    const current = plan(), revision = library()?.revision, language = props.language
    if (locked() || !current || revision === undefined) return
    const picked = editorBase()
    const rules = edited()?.value ?? null
    resetPreview()
    void run(async () => {
      const compiled = await compile(current, revision, language, rules, { picked })
      if (!mounted || plan() !== current) return
      draft.set({ revision, plan: current, language, rules, ...compiled })
      editorOpen.set(false)
    })
  }

  async function copyText(text: string) {
    // Windows can temporarily refuse a write while another process has the clipboard open.
    for (let attempt = 0; mounted && attempt < 8; attempt++) {
      if (attempt) await new Promise<void>(resolve => { setTimeout(resolve, 25) })
      if (mounted && await Clipboard.writeText(text) !== 'failed') return true
    }
    return false
  }

  function copy() {
    void run(async () => {
      const value = preview()?.planPreview
      if (!value || value.unsafe.length) return
      if (!await copyText(value.text)) throw new Error('Clipboard write failed')
      if (mounted) copied.set(true)
    })
  }

  function copyPlanShareCode() {
    const current = plan(), revision = library()?.revision, language = props.language
    if (!current || revision === undefined) return
    void run(async () => {
      const { input, catalog } = await readInputs(current, revision, language)
      if (!mounted || plan() !== current) return
      const code = encodeFilterShareCode(current.name, readFilterPlan(input, catalog))
      if (!await copyText(code)) {
        throw new Error(t('Could not copy the share code.', '无法复制分享码。', '無法複製分享碼。', '공유 코드를 복사할 수 없습니다.'))
      }
      if (mounted) notice.set(t('Share code copied.', '分享码已复制。', '分享碼已複製。', '공유 코드를 복사했습니다.'))
    })
  }

  function exportZip() {
    const current = plan(), revision = library()?.revision, language = props.language
    if (!current || revision === undefined) return
    void run(async () => {
      const { result } = await compile(current, revision, language, null, { pricedQuotesOnly: true })
      if (!mounted || plan() !== current) return
      const { sounds, text } = result.planPreview
      const blockers = filterWriteBlockers(result.planPreview)
      if (blockers.length) throw new Error(blockers.join('\n'))
      validateFilterSoundDestinations(current.name, sounds)
      const archive = bytesToBase64(buildFilterPlanZip(current.name, text))
      const saved = await host.call<boolean>('liveFilter.exportZip', { index: current.index, realm: current.realm, revision, archive, sounds }, { timeout: 0 })
      if (saved && mounted) notice.set(t('Filter ZIP saved.', '已保存过滤器 ZIP。', '已儲存過濾器 ZIP。', '필터 ZIP을 저장했습니다.'))
    })
  }

  function openShareImport() {
    importCode.set('')
    importName.set('')
    importLeague.set(plan()?.league ?? '')
    error.set('')
    notice.set('')
    importOpen.set(true)
  }

  function importShare() {
    const revision = library()?.revision, realm = props.realm
    if (revision === undefined) return
    void run(async () => {
      const { name, plan: imported } = decodeFilterShareCode(importCode())
      const next = await host.call<Library>('liveFilter.importShare', {
        revision, realm, name: importName().trim() || name, league: importLeague().trim(), plan: imported,
      })
      if (!mounted) return
      resetSelection()
      library.set(next)
      selected.set(next.selectedIndex)
      importOpen.set(false)
      importCode.set('')
      notice.set(t('Filter plan imported into NSH.', '已导入到 NSH 方案库。', '已匯入 NSH 方案庫。', 'NSH에 필터 계획을 가져왔습니다.'))
    })
  }

  function showInstalled() {
    void run(async () => {
      const records = await host.call<Installation[]>('liveFilter.listInstallations')
      if (!mounted) return
      installations.set(records)
      neverSinkPlan.set(null)
      managing.set(true)
    })
  }

  function refreshLabel(item: Installation) {
    if (item.refreshRealm && refreshSettings()?.paused[item.refreshRealm]) {
      return pausedLabel()
    }
    const state = props.refresh.status()[item.id]
    if (!state) return ''
    if ('error' in state) return `${t('Refresh skipped: ', '跳过自动刷新：', '略過自動更新：', '자동 갱신 건너뜀: ')}${state.error}`
    return `${t('Last quote applied: ', '最近应用报价：', '最近套用報價：', '마지막 적용 시세: ')}${state.updatedAt}`
  }

  const cancelConfirmation = (pending: Confirmation) => host.call('liveFilter.cancel', { id: pending.id })

  function prepareInstall() {
    const candidate = draft()
    if (!candidate || !installable()) return
    void run(async () => {
      validateFilterSoundDestinations(candidate.plan.name, candidate.result.planPreview.sounds)
      const pending = await host.call<Confirmation | null>('liveFilter.prepareInstall', {
        index: candidate.plan.index, realm: candidate.plan.realm, revision: candidate.revision, text: candidate.result.planPreview.text,
        fingerprint: candidate.fingerprint, quotedAt: candidate.priced ? candidate.result.quotedAt : undefined,
      }, { timeout: 0 })
      if (!pending) return
      if (!mounted || !installable() || draft() !== candidate) await cancelConfirmation(pending)
      else confirmation.set({ ...pending, candidate })
    })
  }

  function prepareUninstall(id: string) {
    void run(async () => {
      const pending = await host.call<Confirmation>('liveFilter.prepareUninstall', { id })
      if (!mounted) await cancelConfirmation(pending)
      else confirmation.set(pending)
    })
  }

  function cancelFileChange() {
    const pending = confirmation()
    if (!pending) return
    void run(async () => {
      await cancelConfirmation(pending)
      if (mounted) confirmation.set(null)
    })
  }

  function confirmFileChange() {
    const pending = confirmation()
    if (!pending) return
    void run(async () => {
      try {
        if (pending.kind === 'install') {
          const candidate = pending.candidate
          const current = candidate && draft() === candidate && installable() ? await compile(candidate.plan, candidate.revision, candidate.language, null) : null
          if (!mounted) return
          if (!candidate || !current || !installable() || draft() !== candidate || filterWriteBlockers(current.result.planPreview).length
            || current.fingerprint !== candidate.fingerprint || current.result.planPreview.text !== candidate.result.planPreview.text
            || current.result.quotedAt !== candidate.result.quotedAt) {
            resetPreview()
            throw new Error(t('The preview changed. Generate it again before installing.', '预览已变化，请重新生成后再安装。', '預覽已變更，請重新產生後再安裝。', '미리보기가 변경되었습니다. 다시 생성한 후 설치하세요.'))
          }
        }
        const records = await host.call<Installation[]>('liveFilter.confirm', { id: pending.id })
        if (!mounted) return
        installations.set(records)
        notice.set(pending.kind === 'install'
          ? t('Filter installed. Select it in the game’s filter settings.', '过滤器已安装，请在游戏的过滤器设置中选中它。', '過濾器已安裝，請在遊戲的過濾器設定中選取它。', '필터가 설치되었습니다. 게임의 필터 설정에서 선택하세요.')
          : t('Filter uninstalled.', '过滤器已卸载。', '過濾器已解除安裝。', '필터를 제거했습니다.'))
      } finally {
        if (mounted) confirmation.set(null)
        await cancelConfirmation(pending).catch(() => {})
      }
    })
  }

  return <View style={{ flex: 1, gap: 8, padding: 12, backgroundColor: '#192536', borderRadius: 6 }}>
    <Caption value={t('Filter plans · local drafts and preview', '过滤器方案 · 本地草稿与预览', '過濾器方案 · 本機草稿與預覽', '필터 계획 · 로컬 초안 및 미리보기')} />
    <View style={row}>
      <Action label={t('China realm', '国服', '國服', '중국 서버')} selected={props.realm === 'cn'} disabled={navigationLocked()} onPress={() => selectRealm('cn')} />
      <Action label={t('Global realm', '国际服', '國際服', '글로벌 서버')} selected={props.realm === 'global'} disabled={navigationLocked()} onPress={() => selectRealm('global')} />
      <Action label={t('Reload filter plans', '重新读取方案', '重新讀取方案', '필터 계획 다시 읽기')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(false))} />
      <Action label={t('Open profiles.json…', '打开 profiles.json…', '開啟 profiles.json…', 'profiles.json 열기…')} disabled={navigationLocked()} onPress={() => void run(() => readLibrary(true))} />
      <Action label={t('Manage installed filters', '管理已安装过滤器', '管理已安裝過濾器', '설치된 필터 관리')}
        disabled={navigationLocked()} selected={managing()} onPress={() => managing() ? managing.set(false) : showInstalled()} />
      <If when={refreshSettings()}>
        <Action label={t('Refresh settings', '自动刷新设置', '自動重新整理設定', '자동 새로고침 설정')}
          selected={showRefreshSettings()} disabled={navigationLocked()} onPress={() => showRefreshSettings.set(!showRefreshSettings())} />
        <Action label={refreshPaused()
          ? t('Resume automatic refresh', '恢复本区自动刷新', '恢復本區自動重新整理', '이 서버의 자동 새로고침 재개')
          : t('Pause automatic refresh', '暂停本区自动刷新', '暫停本區自動重新整理', '이 서버의 자동 새로고침 일시 중지')}
          disabled={navigationLocked()} onPress={toggleRefreshPause} />
      </If>
    </View>
    <If when={showRefreshSettings() && refreshSettings() && !confirmation() && !deleteCandidate() && !importOpen() && !saveMode() && !newPlan()}>
      <View style={row}>
        <EditField label={t('Global refresh interval (minutes)', '全局刷新间隔（分钟）', '全域重新整理間隔（分鐘）', '전역 새로고침 간격 (분)')}
          applyLabel={t('Apply refresh interval', '应用刷新间隔', '套用重新整理間隔', '새로고침 간격 적용')}
          value={String(refreshSettings()?.intervalMinutes ?? '')} apply={applyRefreshInterval} disabled={navigationLocked()} />
        <Caption value={t(`Refresh every ${refreshSettings()?.intervalMinutes} minutes (both realms)`, `两区刷新间隔：${refreshSettings()?.intervalMinutes} 分钟`,
          `兩區重新整理間隔：${refreshSettings()?.intervalMinutes} 分鐘`, `두 서버 새로고침 간격: ${refreshSettings()?.intervalMinutes}분`)} />
        <If when={refreshPaused()}><Caption value={pausedLabel()} /></If>
        <If when={!refreshPaused() && scanState()?.nextAt === null}>
          <Caption value={t('Scanning installed filters…', '正在扫描已安装的过滤器…', '正在掃描已安裝的過濾器…', '설치된 필터를 검사하는 중…')} />
        </If>
        <If when={!refreshPaused() && scanState()?.nextAt != null}>
          <ScanCountdown nextAt={scanState()!.nextAt!} t={t} />
        </If>
      </View>
    </If>
    <If when={props.refresh.settingsError()}><Caption value={props.refresh.settingsError()} /></If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={notice()}><Caption value={notice()} /></If>
    <If when={deleteCandidate()}>
      <View style={{ gap: 8 }}>
        <Caption value={t('Delete from NSH plan library: ', '从 NSH 方案库删除：', '從 NSH 方案庫刪除：', 'NSH 보관함에서 삭제: ') + deleteCandidate()?.name} />
        <Caption value={(deleteCandidate()?.realm === 'cn' ? t('China realm', '国服', '國服', '중국 서버')
          : t('Global realm', '国际服', '國際服', '글로벌 서버')) + ` · ${deleteCandidate()?.league}`} />
        <Caption value={t('Only the saved plan is removed. Installed filters stay in the game folder and in Manage installed filters.',
          '只删除已保存的方案。已安装的过滤器保留在游戏目录中，仍可在「管理已安装过滤器」中操作。',
          '只刪除已儲存的方案。已安裝的過濾器保留在遊戲目錄中，仍可在「管理已安裝過濾器」中操作。',
          '저장된 계획만 삭제됩니다. 설치된 필터는 게임 폴더와 설치된 필터 관리에 유지됩니다.')} />
        <View style={row}>
          <Action label={t('Confirm plan deletion', '确认删除方案', '確認刪除方案', '계획 삭제 확인')} disabled={locked()} onPress={confirmPlanDeletion} />
          <Action label={t('Cancel plan deletion', '取消删除方案', '取消刪除方案', '계획 삭제 취소')}
            disabled={locked()} onPress={() => { deleteCandidate.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={newPlan()}>
      <LiveFilterNewPlan t={t} language={props.language} realm={newPlan()!.realm} initialLeague={newPlan()!.initialLeague} catalog={newPlan()!.catalog}
        locked={locked()} run={run} onCancel={() => { newPlan.set(null); error.set('') }}
        save={(name, league, value, base) => persistDraft({ realm: newPlan()!.realm, league }, value, base, { name })} />
    </If>
    <If when={saveMode() && edited()}>
      <View style={{ gap: 8 }}>
        <If when={updatingDraft()}>
          <Caption value={t('Update NSH filter plan', '更新 NSH 过滤器方案', '更新 NSH 過濾器方案', 'NSH 필터 계획 업데이트') + ` · ${edited()?.plan.name} · ${edited()?.plan.league}`} />
          <Caption value={t('Save changes to the plan. Install the updated version separately to use it in the game.',
            '修改保存到方案库。在游戏中使用新版本需要另行安装。', '修改儲存到方案庫。在遊戲中使用新版本需要另行安裝。',
            '계획에 변경 사항을 저장합니다. 게임에서 새 버전을 쓰려면 별도로 설치하세요.')} />
        </If>
        <If when={!updatingDraft()}>
          <Caption value={t('Save a new plan in NSH', '在 NSH 中另存新方案', '在 NSH 中另存新方案', 'NSH에 새 계획 저장') + ` · ${edited()?.plan.league}`} />
          <Field label={t('New plan name', '新方案名称', '新方案名稱', '새 계획 이름')} value={saveName()} onChange={saveName.set} disabled={locked()} />
        </If>
        <View style={row}>
          <Action label={updatingDraft() ? t('Save plan changes', '保存方案修改', '儲存方案修改', '계획 변경 사항 저장')
            : t('Save NSH plan', '保存 NSH 方案', '儲存 NSH 方案', 'NSH 계획 저장')}
            disabled={locked() || (!updatingDraft() && !saveName().trim())} onPress={saveDraft} />
          <Action label={updatingDraft() ? t('Cancel saving changes', '取消保存修改', '取消儲存修改', '변경 사항 저장 취소')
            : t('Cancel saving draft', '取消另存草稿', '取消另存草稿', '초안 저장 취소')}
            disabled={locked()} onPress={() => { saveMode.set(null); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={importOpen()}>
      <View style={{ gap: 8 }}>
        <Caption value={props.realm === 'cn' ? t('Import into China realm', '导入到国服', '匯入國服', '중국 서버에 가져오기')
          : t('Import into Global realm', '导入到国际服', '匯入國際服', '글로벌 서버에 가져오기')} />
        <Field label={t('POE2F share code', 'POE2F 分享码', 'POE2F 分享碼', 'POE2F 공유 코드')} value={importCode()}
          onChange={importCode.set} multiline disabled={locked()} />
        <View style={row}>
          <Field label={t('Target league', '目标赛季', '目標賽季', '대상 리그')} value={importLeague()} onChange={importLeague.set} disabled={locked()} />
          <Field label={t('Import name (optional)', '导入名称（可选）', '匯入名稱（選填）', '가져올 이름 (선택)')}
            value={importName()} onChange={importName.set} disabled={locked()} />
        </View>
        <View style={row}>
          <Action label={t('Import plan', '导入方案', '匯入方案', '계획 가져오기')} onPress={importShare}
            disabled={locked() || !importCode().trim() || !importLeague().trim()} />
          <Action label={t('Cancel share import', '取消分享码导入', '取消分享碼匯入', '공유 코드 가져오기 취소')}
            disabled={locked()} onPress={() => { importOpen.set(false); importCode.set(''); error.set('') }} />
        </View>
      </View>
    </If>
    <If when={confirmation()}>
      <View style={{ gap: 8 }}>
        <Caption value={confirmation()?.kind === 'install' ? t('Install the preview at this path?', '将预览安装到这个路径？', '將預覽安裝到這個路徑？', '이 경로에 미리보기를 설치할까요?')
          : t('Uninstall this NSH filter?', '卸载这个 NSH 过滤器？', '解除安裝這個 NSH 過濾器？', '이 NSH 필터를 제거할까요?')} />
        <Caption value={confirmation()?.path ?? ''} />
        {(confirmation()?.sounds ?? []).map(sound => <Caption value={sound} />)}
        <View style={row}>
          <Action label={confirmation()?.kind === 'install' ? t('Confirm filter install', '确认安装过滤器', '確認安裝過濾器', '필터 설치 확인')
            : t('Confirm filter uninstall', '确认卸载过滤器', '確認解除安裝過濾器', '필터 제거 확인')} disabled={locked()} onPress={confirmFileChange} />
          <Action label={t('Cancel filter file change', '取消过滤器文件操作', '取消過濾器檔案操作', '필터 파일 변경 취소')} disabled={locked()} onPress={cancelFileChange} />
        </View>
      </View>
    </If>
    <If when={managing() && !confirmation()}>
      <If when={!installations().length}>
        <Caption value={t('No filters installed by NSH.', '没有 NSH 安装的过滤器。', '沒有 NSH 安裝的過濾器。', 'NSH에서 설치한 필터가 없습니다.')} />
      </If>
      <List each={installations()} keyExtractor={(item: Installation) => item.id} estimatedItemSize={66} style={{ flex: 1 }}>
        {(item: () => Installation) => <View style={{ gap: 4 }}>
          <View style={row}>
            <Caption value={item().path} />
            <Action label={t('Uninstall', '卸载', '解除安裝', '제거') + ` ${item().name}`}
              accessibilityLabel={t('Uninstall', '卸载', '解除安裝', '제거') + ` ${item().path}`} disabled={locked()} onPress={() => prepareUninstall(item().id)} />
          </View>
          <If when={refreshLabel(item())}><Caption value={refreshLabel(item())} /></If>
        </View>}
      </List>
    </If>
    <If when={!managing() && !confirmation() && !deleteCandidate() && !importOpen() && !saveMode() && !newPlan() && library()}>
      <View style={{ flex: 1, gap: 12, flexDirection: 'row' }}>
        <View style={{ width: 260, gap: 8 }}>
          <Action label={t('New filter plan…', '新建过滤器方案…', '新建過濾器方案…', '새 필터 계획…')}
            disabled={locked() || neverSinkOpen()} onPress={openNewPlan} />
          <List each={plans()} keyExtractor={(item: PlanSummary) => item.index.toString()} estimatedItemSize={38} style={{ flex: 1 }}>
            {(item: () => PlanSummary) => <Action label={`${item().name} · ${item().league}`} selected={plan()?.index === item().index}
              disabled={locked()} onPress={() => selectPlan(item().index)} />}
          </List>
          <If when={plan()}>
            <Action label={t('Copy saved plan share code', '复制已保存方案分享码', '複製已儲存方案分享碼', '저장된 계획 공유 코드 복사')}
              disabled={locked() || neverSinkOpen()} onPress={copyPlanShareCode} />
            <Action label={t('Export saved plan ZIP', '导出已保存方案 ZIP', '匯出已儲存方案 ZIP', '저장된 계획 ZIP 내보내기')}
              disabled={locked() || neverSinkOpen()} onPress={exportZip} />
          </If>
          <Action label={t('Import share code', '导入分享码', '匯入分享碼', '공유 코드 가져오기')}
            disabled={locked() || neverSinkOpen()} onPress={openShareImport} />
          <If when={plan()?.local}>
            <Action label={t('Delete NSH plan…', '删除 NSH 方案…', '刪除 NSH 方案…', 'NSH 계획 삭제…')}
              disabled={locked() || neverSinkOpen()} onPress={openPlanDeletion} />
          </If>
          <If when={edited()}>
            <If when={edited()?.plan.local}>
              <Action label={t('Save plan changes…', '保存方案修改…', '儲存方案修改…', '계획 변경 사항 저장…')}
                disabled={locked() || neverSinkOpen()} onPress={() => openDraftSave('update')} />
            </If>
            <Action label={t('Save draft as NSH plan…', '将草稿另存为 NSH 方案…', '將草稿另存為 NSH 方案…', '초안을 NSH 계획으로 저장…')}
              disabled={locked() || neverSinkOpen()} onPress={() => openDraftSave('copy')} />
          </If>
        </View>
        <View style={{ flex: 1, gap: 8 }}>
          <If when={!plan()}><Caption value={t('No filter plans found for this realm.', '本区没有过滤器方案。', '本區沒有過濾器方案。', '이 서버에 필터 계획이 없습니다.')} /></If>
          <If when={plan()}>
            <If when={plan()?.local}><Caption value={t('Saved in NSH.', '已保存在 NSH。', '已儲存在 NSH。', 'NSH에 저장되었습니다.')} /></If>
            <Caption value={t('Base filter: ', '基础过滤器：', '基礎過濾器：', '기본 필터: ') + (replacement()?.name ?? plan()?.baseName ?? '—')} />
            <View style={row}>
              <Action label={t('Choose base .filter…', '选择基础 .filter…', '選擇基礎 .filter…', '기본 .filter 선택…')} disabled={locked() || neverSinkOpen()} onPress={pickBase} />
              <Action label={t('Download NeverSink base', '下载 NeverSink 底滤', '下載 NeverSink 底濾', 'NeverSink 기본 필터 다운로드')}
                disabled={locked() || neverSinkOpen()} onPress={() => neverSinkPlan.set(plan() ?? null)} />
              <If when={replacement()}>
                <Action label={t('Use saved base', '使用已保存的底滤', '使用已儲存的底濾', '저장된 기본 필터 사용')} disabled={locked() || neverSinkOpen()} onPress={() => { override.set(null); resetPreview() }} />
              </If>
              <Action label={t('Edit rules', '编辑规则', '編輯規則', '규칙 편집')} disabled={locked() || neverSinkOpen() || (editorOpen() && !!edited())} onPress={editRules} />
               <If when={edited()}>
                 <Action label={t('Discard rule draft', '取消规则草稿', '取消規則草稿', '규칙 초안 취소')} disabled={locked() || neverSinkOpen()} onPress={discardRules} />
               </If>
              <Action label={t('Generate filter preview', '生成过滤器预览', '產生過濾器預覽', '필터 미리보기 생성')} disabled={locked() || neverSinkOpen()} onPress={generate} />
            </View>
            <If when={neverSinkOpen()}>
              <NeverSinkPicker t={t} language={props.language} locked={locked()} onClose={() => neverSinkPlan.set(null)}
                onUse={base => {
                  const current = neverSinkPlan()
                  if (current) usePreviewBase(current, base)
                  neverSinkPlan.set(null)
                }} />
            </If>
            <If when={edited()}>
              <Caption value={t('Rule draft in memory. Switching plans or reloading discards it.', '规则草稿仅存在内存，切换方案或重新读取会丢弃。', '規則草稿僅存在記憶體，切換方案或重新讀取會捨棄。', '규칙 초안은 메모리에만 보관되며 계획 전환이나 다시 읽기 시 사라집니다.')} />
            </If>
            <If when={!neverSinkOpen() && editorOpen() && edited()}>
              <LiveFilterRuleEditor rules={edited()!.value.rules} catalog={edited()!.catalog}
                base={editorBase()?.text ?? null} onChange={changeRules} t={t} locked={locked()} />
            </If>
            <If when={!neverSinkOpen() && !editorOpen() && preview()}>
              <View style={row}>
                <Caption value={t('Matched quotes: ', '匹配报价：', '匹配報價：', '일치하는 시세: ') + preview()?.matched} />
                <Caption value={preview()?.quotedAt ?? ''} />
                <Action label={t('Copy filter preview', '复制生成文本', '複製產生的文字', '생성한 필터 복사')}
                  disabled={locked() || !!preview()?.planPreview.unsafe.length} onPress={copy} />
                <Action label={t('Choose folder and install…', '选择文件夹并安装…', '選擇資料夾並安裝…', '폴더 선택 및 설치…')}
                  disabled={locked() || !installable()} onPress={prepareInstall} />
              </View>
              <If when={preview()?.planPreview.sounds.length}>
                <Caption value={t('Installation asks for the referenced audio files. Price refresh keeps these files unchanged.', '安装时需选择指令引用的音效文件。行情刷新不会修改这些文件。', '安裝時需選擇指令引用的音效檔案。行情更新不會修改這些檔案。', '설치할 때 참조된 소리 파일을 선택합니다. 시세 갱신은 이 파일들을 수정하지 않습니다.')} />
              </If>
              <If when={edited() || replacement()}>
                <Caption value={t('Installation uses a preview of the saved plan and its saved base.', '安装使用已保存方案及其已保存底滤的预览。', '安裝使用已儲存方案及其已儲存底濾的預覽。', '설치는 저장된 계획과 기본 필터의 미리보기를 사용합니다.')} />
              </If>
              <If when={copied()}><Caption value={t('Filter preview copied.', '已复制过滤器预览。', '已複製過濾器預覽。', '필터 미리보기를 복사했습니다.')} /></If>
              <If when={detail().length}>
                <Caption value={t('Rules and diagnostics', '规则与诊断', '規則與診斷', '규칙 및 진단')} />
                <List each={detail().map((text, index) => ({ text, index }))} keyExtractor={(item: { index: number }) => item.index.toString()} estimatedItemSize={24} style={{ height: 96 }}>
                  {(item: () => { text: string }) => <Caption value={item().text} />}
                </List>
              </If>
              <Caption value={t('Generated text (first 200 lines)', '生成文本（前 200 行）', '產生的文字（前 200 行）', '생성한 텍스트 (처음 200줄)')} />
              <List each={lines()} keyExtractor={(item: { index: number }) => item.index.toString()} estimatedItemSize={22} style={{ flex: 1 }}>
                {(item: () => { text: string }) => <Caption value={item().text} />}
              </List>
            </If>
          </If>
        </View>
      </View>
    </If>
  </View>
}
