import { cleanup, effect, host, Scroll, signal, untracked, View, type ViewRef } from 'nsh'
import { Button } from 'nsh/base'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { SUPERPOE_GAME_VERSION } from '@/engine/appVersion'
import { InterfaceDialog as Dialog } from './interfaceScale'
import { Action, Caption, row } from './controls'
import { SettingsSection } from './SettingsLayout'
import type { Translate } from '@/i18n/desktop'

type Runtime = 'foreground' | 'background' | 'starting' | 'stopped' | 'unknown'
type Realm = 'cn' | 'global'
type Operation = 'read' | 'detect' | 'choose' | 'clear' | 'useLog'
interface Installation {
  realm: Realm
  folder: string | null
  source: 'saved' | 'running-client' | 'manual' | 'registry' | 'steam-library' | 'known-location'
  valid: boolean
  log: string | null
  watching: boolean
  elevated: boolean
}

export function createGameLaunch(t: Translate, realm: () => Realm | null) {
  const state = signal<Runtime>('unknown')
  let generation = 0
  let launching = false
  effect(() => {
    const selected = realm()
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh() {
      const request = generation
      const next = await host.call<Runtime>('desktop.runtime', selected).catch(() => 'unknown' as const)
      if (!active) return
      if (!launching && request === generation) state.set(next)
      timer = setTimeout(() => void refresh(), 2000)
    }
    cleanup(() => { active = false; if (timer) clearTimeout(timer) })
    void refresh()
  })
  async function launch() {
    if (launching || state() === 'starting') return
    launching = true
    generation++
    state.set('starting')
    try {
      const result = await host.call<Runtime>('desktop.launchGlobal', null, { timeout: 0 })
      state.set(result)
      const text = result === 'starting'
        ? t('app.globalGameLaunched')
        : t('app.gameIsAlreadyRunning')
      return { text, missing: false }
    } catch (reason) {
      state.set('unknown')
      const code = reason instanceof Error ? reason.message : String(reason)
      const missing = code === 'desktop-not-found' || code === 'desktop-settings'
      const text = missing
        ? t('app.gameDirectoryNotFoundChooseTheGlobalGameFolder')
        : t('app.couldNotLaunchPoE2CheckTheGlobalGameFolder')
      return { text, missing }
    } finally { generation++; launching = false }
  }
  return { state, launch }
}

type GameLaunch = ReturnType<typeof createGameLaunch>

export function GameIndicator(props: { t: Translate; realm: Realm | null; game: GameLaunch; locked: boolean; configure: () => void; report: (text: string) => void }) {
  const { t, game } = props
  const state = game.state
  const launchable = () => props.realm === 'global'
  const running = () => state() === 'foreground' || state() === 'background'
  async function launch() {
    if (props.locked || !launchable()) return
    const result = await game.launch()
    if (result?.missing) props.configure()
    else if (result) props.report(result.text)
  }
  const label = () => {
    if (running()) {
      const detail = state() === 'foreground'
        ? t('app.gameRunningForeground')
        : t('app.gameRunningBackground')
      return launchable() ? detail + ' · ' + t('app.clickToFocusTheGame') : detail
    }
    if (state() === 'starting') return t('app.startingTheGlobalClientProgress')
    if (launchable()) return t('app.launchTheGlobalClient')
    if (props.realm === 'cn') return t('app.tencentCnOnlyShowsRunningStatus')
    return state() === 'unknown' ? t('app.checkingGameStatus')
      : t('app.gameNotRunning')
  }
  return <View tooltip={label()}>
    <Button accessibilityLabel={label()} disabled={props.locked || !launchable() || state() === 'starting'} onPress={() => void launch()}
      style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16,
        borderWidth: 1, borderColor: '#333333', backgroundImage: 'linear-gradient(#202020, #101010)' }}
      hoverStyle={{ borderColor: '#909090', backgroundImage: 'linear-gradient(#292929, #202020)' }} focusVisibleStyle={focusRing}>
      <Icon name={state() === 'starting' ? 'LoaderCircle' : state() !== 'stopped' ? 'Activity' : launchable() ? 'Play' : 'CircleStop'} size={16} />
      <View style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 3,
        borderWidth: 1, borderColor: '#161616', backgroundColor: running() ? '#52c879' : state() === 'stopped' ? '#a35b51' : '#aa935e' }} />
    </Button>
  </View>
}

export function DesktopSettings(props: {
  t: Translate; realm: Realm; game: GameLaunch; version: string; locked: boolean
  close: () => void; restart: () => void; embedded?: boolean; forLaunch?: boolean; onBusyChange?: (busy: boolean) => void
}) {
  const { t } = props
  const realm = signal(props.realm)
  const saved = signal<Installation | null>(null)
  const notice = signal('')
  const noticeSection = signal<'directory' | 'association'>('directory')
  const busy = signal(false)
  const damaged = signal(false)
  const confirmingSpoe = signal(false)
  const locked = () => busy() || props.locked
  let close: ViewRef | undefined
  let disposed = false
  cleanup(() => { disposed = true; if (busy()) props.onBusyChange?.(false) })
  const setBusy = (value: boolean) => { busy.set(value); props.onBusyChange?.(value) }
  const source = (key: Installation['source']) => ({
    'running-client': t('app.runningClient'),
    registry: t('app.windowsRegistry'),
    'steam-library': t('app.steamLibrary'),
    'known-location': t('app.knownLocation'),
    manual: t('app.manualSelection'),
    saved: t('app.savedFolder'),
  })[key]
  async function change(action: Operation, next = realm()) {
    if (busy() || (props.locked && action !== 'read')) return
    setBusy(true)
    notice.set('')
    noticeSection.set('directory')
    if (realm() !== next) { saved.set(null); damaged.set(false); realm.set(next) }
    try {
      const result = await host.call<Installation | null>('desktop.directory', { action, realm: next }, { timeout: 0 })
      if (!disposed && result && result.realm === realm()) {
        damaged.set(false)
        saved.set(result)
      }
    } catch (reason) {
      if (disposed) return
      const code = reason instanceof Error ? reason.message : String(reason)
      if (code === 'desktop-settings') damaged.set(true)
      notice.set(code === 'desktop-not-found'
        ? t('app.noMatchingPoE2InstallationFound')
        : code === 'desktop-no-log'
        ? t('app.clientTxtIsUnavailableRefreshTheFolder')
        : t('app.couldNotUpdateTheGameFolder'))
    } finally { if (!disposed) setBusy(false) }
  }
  async function registerSpoe() {
    if (locked() || !confirmingSpoe()) return
    setBusy(true)
    notice.set('')
    noticeSection.set('association')
    try {
      await host.call('desktop.registerSpoe', { confirmed: true })
      if (!disposed) notice.set(t('app.registeredChooseSpoeInWindowsDefaultAppsTo'))
    } catch (reason) {
      if (!disposed) {
        const code = reason instanceof Error ? reason.message : String(reason)
        notice.set(code === 'desktop-spoe-path'
          ? t('app.cannotRegisterThisExecutablePathMoveItToA')
          : t('app.registrationFailedSomeEntriesMayHaveBeen'))
      }
    } finally { if (!disposed) { confirmingSpoe.set(false); setBusy(false) } }
  }
  async function openDefaultApps() {
    if (locked()) return
    setBusy(true)
    notice.set('')
    noticeSection.set('association')
    try {
      await host.call('desktop.openDefaultApps')
      if (!disposed) notice.set(t('app.inWindowsSettingsSearchForSpoeAndChooseSuper'))
    } catch {
      if (!disposed) notice.set(t('app.couldNotOpenWindowsDefaultAppsOpenItManually'))
    } finally { if (!disposed) setBusy(false) }
  }
  async function launch() {
    if (locked() || props.realm !== 'global' || realm() !== 'global') return
    setBusy(true)
    const result = await props.game.launch()
    if (disposed) return
    setBusy(false)
    if (!result) return
    await change('read')
    if (!disposed) notice.set(result.text)
  }
  effect(() => {
    const selected = props.realm
    untracked(() => void change('read', selected))
  })
  function Content() {
    return <View>
      <SettingsSection icon="FolderOpen" title={t('app.gameDirectory')}>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <If when={props.forLaunch && realm() === 'global' && !saved()?.valid}>
            <Caption color="#fed394" value={t('app.selectTheGlobalPoE2FolderToEnableQuickLaunch')} />
          </If>
          <View style={row}>
            <Action label={t('app.globalFolder')} selected={realm() === 'global'} disabled={locked()} onPress={() => void change('read', 'global')} />
            <Action label={t('app.chinaFolder')} selected={realm() === 'cn'} disabled={locked()} onPress={() => void change('read', 'cn')} />
          </View>
          <Caption value={saved()?.folder ? source(saved()!.source) + ': ' + saved()!.folder
            : t('app.noGameFolderSelected')} />
          <View style={row}>
            <If when={props.realm === 'global' && realm() === 'global'}>
              <Command icon={props.game.state() === 'starting' ? 'LoaderCircle' : 'Play'}
                label={props.game.state() === 'starting' ? t('app.launchingProgress') : t('app.launchGlobalGame')}
                disabled={locked() || props.game.state() === 'starting'} onPress={() => void launch()} />
            </If>
            <Action label={t('app.detectGameFolder')} disabled={locked()} onPress={() => void change('detect')} />
            <Action label={t('app.chooseGameFolderProgress')} disabled={locked()} onPress={() => void change('choose')} />
            <Action label={t('app.refreshFolder')} disabled={locked()} onPress={() => void change('read')} />
            <Action label={t('app.forgetGameFolder')} disabled={locked() || (!saved()?.folder && !damaged())} onPress={() => void change('clear')} />
          </View>
          <If when={saved()?.folder}>
            <Caption value={!saved()?.valid ? t('app.gameFolderUnavailable')
              : saved()?.log ?? t('app.noLogsClientTxtFound')} />
            <Action label={saved()?.watching ? t('app.timersUseThisLog')
              : t('app.useClientTxtForTimers')}
              disabled={locked() || !saved()?.log || saved()?.watching} onPress={() => void change('useLog')} />
          </If>
          <If when={noticeSection() === 'directory' && notice()}><Caption value={notice()} color="#fed394" /></If>
        </View>
      </SettingsSection>
      <SettingsSection icon="Settings" title={t('app.administratorPermissions')}>
        <Action label={saved()?.elevated ? t('app.runningAsAdministrator')
          : t('app.restartAsAdministrator')}
          disabled={locked() || !saved() || saved()?.elevated} onPress={props.restart} />
      </SettingsSection>
      <SettingsSection icon="FileInput" title={t('app.fileAssociations')}>
        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
          <Caption value={t('app.spoeBuildFiles')} />
          <View style={row}>
            <Action label={t('app.registerSpoeOpenerProgress')} disabled={locked() || confirmingSpoe()}
              onPress={() => { notice.set(''); noticeSection.set('association'); confirmingSpoe.set(true) }} />
            <Action label={t('app.windowsDefaultApps')} disabled={locked()} onPress={() => void openDefaultApps()} />
          </View>
          <If when={confirmingSpoe()}>
            <Caption value={t('app.addTheCurrentExecutableToYourWindowsAccount')} color="#fed394" />
            <View style={row}>
              <Action label={t('app.confirmRegistration')} disabled={locked()} onPress={() => void registerSpoe()} />
              <Action label={t('common.cancel')} disabled={locked()} onPress={() => confirmingSpoe.set(false)} />
            </View>
          </If>
          <If when={noticeSection() === 'association' && notice()}><Caption value={notice()} color="#fed394" /></If>
        </View>
      </SettingsSection>
      <SettingsSection icon="Info" title={t('app.about')}>
        <View style={{ gap: 6 }}>
          <Caption value={t('app.aboutSuperPoE2') + ' · NSH Preview ' + props.version} color="#e5d4ac" />
          <Caption value={'Windows x64 · PoE2 ' + SUPERPOE_GAME_VERSION + ' · PoB Lua Runtime'} />
          <Caption value={t('app.anonymousUsageReportingIsOffInThisPreview')} />
        </View>
      </SettingsSection>
    </View>
  }
  if (props.embedded) return <Content />
  return <Dialog open role="dialog" accessibilityLabel={t('app.desktopAbout')} animation="none" closeOnBackdropPress={false}
    closeOnEscape={!busy()} onOpenChange={({ open }) => { if (!open && !busy()) props.close() }} onOpen={() => close?.focus()}
    backdropStyle={{ backgroundColor: '#000000bb' }} style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: 710, maxHeight: '100%', borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010' }}>
      <Scroll style={{ flexShrink: 1 }}><Content /></Scroll>
      <View style={{ ...row, paddingHorizontal: 18, paddingVertical: 12 }}>
        <Action label={t('app.closeDesktopSettings')} disabled={busy()} buttonRef={button => { close = button }} onPress={props.close} />
      </View>
    </View>
  </Dialog>
}
