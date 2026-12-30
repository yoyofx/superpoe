import { cleanup, computed, effect, host, nativeComponent, Scroll, signal, Text, View, type JSX } from 'nsh'
import type { PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import type { AllocMode } from '@/engine/passiveAllocation'
import { isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { Button, Input, Tooltip } from 'nsh/base'
import { NativeTreeCanvas } from './NativeTreeCanvas'
import { treeGraphics, type TreeGraphics } from './nativeTree'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { EquipmentReplacementPicker } from './EquipmentReplacementPicker'
import type { MarketRealm } from '@/types/market'
import { CharacterSummary, type EquipmentCalculation } from './EquipmentSummary'
import { loadGameTranslations } from './plannerAsset'
import { getPassiveNodeDisplay } from '@/engine/attributeNodes'
import { translateClassName } from '@/i18n/classNames'
import { getLocalizedNodeDisplay, isTranslationLoaded, type Language, type PassiveLookup } from '@/i18n/translationLoader'
import type { TreeData } from '@/types/tree'
import type { JewelRadiusSnapshot } from '@/types/jewelRadius'
import type { TreeCanvasMessage, TreeRenderSnapshot } from '../tree/protocol'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'
import { ascendancyEdit, classEdit, createTreeSnapshot, isJewelSocket, jewelEdit, jewelRadiusKey, searchTreeNodes, treeEdit } from './treeEdits'

const WebTreeCanvas = nativeComponent<{ snapshot: TreeRenderSnapshot }, { action: TreeCanvasMessage; status: string }>(
  'superpoe.passive-tree', { props: ['snapshot'], events: ['action', 'status'] },
)

interface TreeHistory {
  session: ActiveBuildSession
  revision: number
  past: string[]
  future: string[]
}

function limitHistory(past: string[], future: string[], keepNext = past) {
  let size = [...past, ...future].reduce((length, xml) => length + xml.length, 0)
  while (past.length + future.length > 50 || (past.length + future.length > 1 && size > 16_000_000)) {
    let stack = past.length >= future.length ? past : future
    if (stack.length === 1 && stack === keepNext) stack = stack === past ? future : past
    size -= stack.shift()!.length
  }
  return { past, future }
}

export function TreePage(props: EquipmentCalculation & {
  header: (props: { tools?: () => JSX.Element }) => JSX.Element
  locked: boolean; realm?: MarketRealm; buildName: string
  focusNode?: { id: string }
  session: ActiveBuildSession; revision: number; language: Language; hidden: boolean;
  apply: (command: PobBuildCommand) => boolean; restore: (xml: string) => boolean; reject: (error: unknown) => void; t: Translate;
}) {
  const { t, header: Header } = props
  const zoom = signal(0.2)
  const className = (value?: string | null) => value ? translateClassName(value, props.language) : ''
  const width = signal(1000)
  const showStats = signal<boolean | null>(null)
  const editing = signal(true)
  const picker = signal<'class' | 'ascendancy' | 'spec' | null>(null)
  const pendingClass = signal<{ id: string; revision: number } | null>(null)
  const camera = signal<TreeRenderSnapshot['camera']>(undefined)
  let serial = 0
  function move(type: NonNullable<TreeRenderSnapshot['camera']>['type'], nodeId?: string) {
    camera.set({ serial: ++serial, type, nodeId })
  }
  const sessionId = crypto.randomUUID()
  const specs = computed(() => {
    props.revision
    try { return props.session.object.getTreeSpecStates() } catch { return null }
  })
  const version = computed(() => specs()?.specs[specs()!.activeSpecIndex - 1].treeVersion || '')
  const loaded = signal<{ version: string; data: TreeData; graphics: TreeGraphics | null } | null>(null)
  const status = signal('')
  const query = signal('')
  const mode = signal<AllocMode>(0)
  const selection = signal<string | null>(null)
  const jewelPicker = signal(false)
  const radiusOptions = signal(false)
  const radiusChoice = signal<number | null>(null)
  const radiusDrawn = signal<Extract<TreeCanvasMessage, { type: 'tree.radiusDrawn' }> | null>(null)
  const radiusStatus = signal('')
  const inspectedRadius = signal<{ session: ActiveBuildSession; key: string; data: JewelRadiusSnapshot } | null>(null)
  const raw = signal('')
  const editingJewel = signal(false)
  const binding = signal(false)
  const collecting = signal(false)
  const savedJewel = signal(false)
  const jewelMessage = signal('')
  const jewelLocked = () => props.hidden || props.locked || collecting()
  let jewelRequest = 0
  cleanup(() => { jewelRequest++ })
  const treeHistory = signal<TreeHistory | null>(null)
  const paint = signal<Extract<TreeCanvasMessage, { type: 'tree.rendered' }> | null>(null)
  const sync = signal(0)
  let loading = 0
  let radiusRequest = 0
  cleanup(() => { loading += 1; radiusRequest += 1 })

  effect(() => {
    const active = version()
    const request = ++loading
    loaded.set(null)
    status.set(active ? t('build.loadingPassiveTreeProgress')
      : t('build.noPassiveTreeSpec'))
    if (!active) return
    void Promise.all([
      host.call<string>('tree.data', { version: active }),
      host.call<{ index: string; aliases: string } | null>('tree.graphics', { version: active }),
    ]).then(([value, graphics]) => {
      if (request === loading) loaded.set({ version: active, data: parseTreeDataResource(JSON.parse(value), active),
        graphics: graphics ? treeGraphics(graphics.index, graphics.aliases) : null })
    }).catch((error: unknown) => {
      if (request === loading) status.set(String(error))
    })
  })

  const projection = computed(() => {
    props.revision
    const current = loaded()
    if (!current || current.version !== version()) return null
    try { return createTreeSnapshot(props.session, sessionId, current.data, props.language, mode(), '') }
    catch (error) { props.reject(error); return null }
  })
  const selectedNode = () => loaded()?.data.nodes[selection() ?? '']
  const socket = () => isJewelSocket(selectedNode()) ? selection() : null
  const radiusEligible = computed(() => !props.hidden && jewelPicker() && isJewelRadiusSocket(selectedNode()))
  const radiusKey = computed(() => {
    if (props.hidden) return null
    const state = projection()
    return state && jewelRadiusKey(loaded()!.data, state, specs()!.activeSpecIndex, radiusEligible())
  })
  const radiusData = computed(() => {
    const result = inspectedRadius()
    return result?.session === props.session && result.key === radiusKey() ? result.data : undefined
  })
  const radiusPreview = computed(() => {
    if (!radiusEligible()) return undefined
    const nodeId = socket()
    const radiusIndex = radiusChoice()
    return nodeId && radiusIndex !== null && radiusData()?.definitions.some((item) => item.index === radiusIndex)
      ? { nodeId, radiusIndex } : undefined
  })
  effect(() => {
    const request = ++radiusRequest
    const key = radiusKey()
    if (!key || radiusData()) return
    const session = props.session
    radiusStatus.set(props.t('build.readingPoBJewelRadiiProgress'))
    void host.call<JewelRadiusSnapshot>('tree.jewelRadius', { xml: session.object.toXml() }, { timeout: 0 }).then((data) => {
      if (request === radiusRequest) inspectedRadius.set({ session, key, data })
    }).catch((error: unknown) => {
      if (request === radiusRequest) radiusStatus.set(String(error))
    })
  })

  const translations = signal<{ language: Language; preview?: PassiveLookup } | null>(null)
  const preview = () => translations()?.language === props.language ? translations()?.preview : undefined
  effect(() => {
    const language = props.language
    translations.set(null)
    if (language === 'en' || isTranslationLoaded(language)) return
    let active = true
    cleanup(() => { active = false })
    const request = loadGameTranslations(language)
    void request.passives.then(lookup => {
      if (active && lookup) translations.set({ language, preview: lookup })
    })
    void request.ready.then(() => {
      if (active) translations.set({ language })
    }).catch(error => { if (active) props.reject(error) })
  })
  const matches = computed(() => {
    const data = loaded()?.data
    return data ? searchTreeNodes(data, props.language, query(), preview()) : []
  })
  const snapshot = computed(() => {
    sync()
    const state = projection()
    return state && { ...state, searchMatchIds: matches(), selectedNodeId: selection(), camera: camera(),
      editEnabled: editing(), jewelRadiusData: radiusData(), jewelRadiusPreview: radiusPreview() }
  })

  const socketJewel = () => snapshot()?.jewels[socket() ?? '']
  const jewelLines = () => socketJewel()?.lines.filter(line => !/^(Unique ID|Item Level|LevelReq|Quality|Implicits):/i.test(line)).slice(0, 6) ?? []
  effect(() => {
    props.session; props.revision; props.realm; selection()
    jewelRequest++
    collecting.set(false)
    binding.set(false)
    savedJewel.set(false)
    jewelMessage.set('')
  })
  const enabledSocket = (id: string) => snapshot()?.allocatedNodes.includes(id) || snapshot()?.dynamicJewelSockets.includes(id)
  const sockets = computed(() => {
    const state = snapshot()
    const nodes = loaded()?.data.nodes
    return nodes && state ? [...new Set([...state.allocatedNodes, ...state.dynamicJewelSockets, ...Object.keys(state.jewels)])]
      .filter((id) => isJewelSocket(nodes[id])) : []
  })
  const history = computed(() => {
    const entry = treeHistory()
    return entry?.session === props.session && entry.revision === props.revision ? entry : null
  })
  const currentPaint = computed(() => {
    const entry = paint()
    return entry?.revision === props.revision && entry.socketId === selection() ? entry : null
  })
  const ascendancies = computed(() => loaded()?.data.constants.classes[snapshot()?.classId ?? '']?.ascendancies ?? [])
  const noAscendancy = () => props.t('build.noAscendancy')
  const socketRadius = () => radiusData()?.effects.find((item) => item.socketNodeId === socket())
  const radiusLabel = () => radiusData()?.definitions.find((item) => item.index === socketRadius()?.radiusIndex)?.label ?? socketRadius()?.label
  const currentRadiusDrawn = computed(() => {
    const draw = radiusDrawn(), preview = radiusPreview()
    return draw?.revision === props.revision && draw.nodeId === preview?.nodeId && draw.radiusIndex === preview.radiusIndex ? draw : null
  })

  function select(id: string | null) {
    if (id !== selection()) { raw.set(''); editingJewel.set(false); radiusChoice.set(null); radiusOptions.set(false) }
    jewelPicker.set(isJewelSocket(loaded()?.data.nodes[id ?? '']))
    selection.set(id)
  }

  let focused: { id: string } | undefined
  effect(() => {
    const focus = props.focusNode
    if (focus && focus !== focused && loaded()?.data.nodes[focus.id]) {
      focused = focus
      select(focus.id); move('focus', focus.id)
    }
  })

  function applyTreeEdit(command: PobBuildCommand) {
    const session = props.session
    // Keep exact XML, including Items created by raw jewel imports.
    const past = [...history()?.past ?? [], session.object.toXml()]
    if (!props.apply(command)) return false
    treeHistory.set({ session, revision: session.revision, ...limitHistory(past, []) })
    return true
  }

  function changeAscendancy(id: string) {
    const resource = loaded()
    if (props.hidden || !resource) return
    try {
      const command = ascendancyEdit(props.session, resource.data, id, props.revision)
      if (command && applyTreeEdit(command)) select(null)
    } catch (error) { props.reject(error) }
  }

  function restoreTreeEdit(direction: 'past' | 'future') {
    const entry = history()
    if (props.hidden || !entry?.[direction].length) return
    const past = [...entry.past]
    const future = [...entry.future]
    const source = direction === 'past' ? past : future
    const destination = direction === 'past' ? future : past
    const currentXml = entry.session.object.toXml()
    if (!props.restore(source.pop()!)) return
    destination.push(currentXml)
    treeHistory.set({ session: entry.session, revision: entry.session.revision, ...limitHistory(past, future, destination) })
  }

  function changeJewel(text?: string) {
    const id = socket()
    const resource = loaded()
    if (jewelLocked() || !id || !resource || resource.version !== version()) return false
    try {
      const command = jewelEdit(props.session, resource.data, id, props.revision, text)
      if (!command || !applyTreeEdit(command)) return false
      editingJewel.set(false)
      radiusChoice.set(null)
      radiusDrawn.set(null)
      return true
    } catch (error) {
      jewelMessage.set(error instanceof Error ? error.message : String(error))
      return false
    }
  }

  async function saveJewel(remove: boolean) {
    const id = socket(), session = props.session, revision = props.revision
    if (jewelLocked() || !props.realm || !id || session.revision !== revision) return
    const request = ++jewelRequest
    collecting.set(true)
    jewelMessage.set('')
    try {
      const jewel = session.object.getPassiveJewelRaw(id)
      if (!jewel) throw new Error('Missing jewel')
      const result = await host.call<{ status: string; archived: boolean }>('equipment.build.favoriteJewel', {
        id: crypto.randomUUID(), raw: jewel.raw, source: { kind: 'pob-import', buildId: session.buildId, pobItemId: jewel.itemId },
      }, { timeout: 0 })
      if (request !== jewelRequest || props.session !== session || session.revision !== revision || socket() !== id) return
      const current = session.object.getPassiveJewelRaw(id)
      if (current?.itemId !== jewel.itemId || current.raw !== jewel.raw) return
      if (!['saved', 'source-added', 'unchanged'].includes(result.status)) throw new Error('Jewel not saved')
      if (result.archived) {
        jewelMessage.set(t('build.thisJewelIsArchivedRestoreItBeforeRemoving'))
        return
      }
      savedJewel.set(true)
      collecting.set(false)
      if (remove) changeJewel()
    } catch {
      if (request === jewelRequest) jewelMessage.set(t('build.couldNotSaveTheJewelItRemainsSocketed'))
    } finally { if (request === jewelRequest) collecting.set(false) }
  }

  function allocateSelectedSocket() {
    const nodeId = socket()
    const resource = loaded()
    if (props.hidden || !nodeId || !resource) return
    try {
      const state = treeEdit(props.session, sessionId, resource.data, 0,
        { type: 'tree.toggle', nodeId, sessionId, revision: props.revision }, true)
      if (state) applyTreeEdit({ type: 'replace-tree-state', state, section: 'tree' })
      else props.reject(props.t('build.thisSocketIsNotReachable'))
    } catch (error) { props.reject(error) }
  }

  function onAction(action: TreeCanvasMessage) {
    if (props.hidden || action.type === 'tree.ready') return
    const session = props.session
    if (action.sessionId !== sessionId || action.revision !== session.revision) {
      sync.update((value) => value + 1)
      return
    }
    const resource = loaded()
    if (!resource || resource.version !== version()) return
    if (action.type === 'tree.rendered') { paint.set(action); return }
    if (action.type === 'tree.radiusDrawn') { radiusDrawn.set(action); return }
    if (action.type === 'tree.viewport') return
    if (action.type === 'tree.zoom') { zoom.set(action.zoom); return }
    if (action.type === 'tree.undo' || action.type === 'tree.redo') {
      if (editing()) restoreTreeEdit(action.type === 'tree.undo' ? 'past' : 'future')
      return
    }
    if (action.type === 'tree.select') {
      select(action.nodeId && resource.data.nodes[action.nodeId] ? action.nodeId : null)
      return
    }
    if (!editing()) return
    try {
      const next = treeEdit(session, sessionId, resource.data, mode(), action)
      if (next) applyTreeEdit({ type: 'replace-tree-state', section: 'tree', state: next })
    } catch (error) { props.reject(error) }
  }

  const classes = computed(() => loaded()?.data.constants.classes ?? {})
  const player = () => classes()[snapshot()?.classId ?? '']
  const ascendancy = () => ascendancies().find(asc => (asc.id || asc.name) === snapshot()?.ascendancyId)
  function describe(id: string) {
    const node = loaded()?.data.nodes[id]
    if (!node) return null
    const state = projection()
    const display = getPassiveNodeDisplay(node, state?.nodeAttributeSelections[id], classes()[state?.classId ?? '']?.name)
    return getLocalizedNodeDisplay({ ...node, ...display }, props.language, preview())
  }
  const display = computed(() => describe(selection() ?? ''))
  const detail = () => jewelPicker() || !!selectedNode()
  const stats = () => (showStats() ?? width() >= 1000) && (!detail() || width() >= 1050)
  const searchLabel = () => t('build.searchPassiveTree')
  function nextMatch() {
    const ids = matches()
    if (!ids.length) return
    const id = ids[(ids.indexOf(selection() ?? '') + 1) % ids.length]
    select(id); move('focus', id)
  }
  function confirmClass() {
    const pending = pendingClass(), resource = loaded()
    if (!pending || !resource || props.hidden) return
    try {
      const command = classEdit(props.session, resource.data, pending.id, pending.revision)
      if (command && applyTreeEdit(command)) { select(null); mode.set(0); move('reset') }
    } catch (error) { props.reject(error) }
    pendingClass.set(null); picker.set(null)
  }
  const choose = (key: 'class' | 'ascendancy' | 'spec', label: string) => <Button accessibilityLabel={label}
    disabled={props.hidden || !snapshot()} focusVisibleStyle={focusRing} hoverStyle={{ borderColor: '#af9053' }}
    onPress={() => { pendingClass.set(null); picker.set(picker() === key ? null : key) }}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, height: 30, maxWidth: 148,
      borderWidth: 1, borderColor: picker() === key ? '#b99650' : '#333333', backgroundColor: '#101010' }}>
    <Text style={{ color: '#ddcaa5', fontSize: 13, flexShrink: 1, numberOfLines: 1 }}>{label}</Text><Icon name="ChevronDown" size={12} />
  </Button>
  const toolbar = { ...row, paddingHorizontal: 10, paddingVertical: 6, gap: 5, backgroundColor: '#101010', borderBottomWidth: 1, borderColor: '#423b2f' } as const
  function TreeTools() {
    return <View style={{ ...row, flexGrow: 1, flexBasis: width() >= 1620 ? 910 : '100%', paddingVertical: 3, gap: 4 }}>
      <Command compact icon="PanelLeft" label={t('common.characterStats')} primary={stats()}
        onPress={() => { const next = !stats(); if (next && width() < 1050) select(null); showStats.set(next) }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, width: width() < 880 ? 148 : 186,
        borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010', height: 30 }}>
        <Icon name="Search" size={14} />
        <Input accessibilityLabel={searchLabel()} placeholder={searchLabel()} value={query()} onChange={({ value }) => query.set(value)}
          onSubmit={nextMatch} disabled={props.hidden} style={{ flex: 1, minWidth: 0, fontSize: 13, color: '#e9d9b8' }} />
        <If when={query()}>
          <Button accessibilityLabel={t('build.nextMatch')} onPress={nextMatch} focusVisibleStyle={focusRing}>
            <Text style={{ color: '#e0bd78', fontSize: 12 }}>{String(matches().length)}</Text>
          </Button>
          <Button accessibilityLabel={t('build.clearSearch')} onPress={() => query.set('')} focusVisibleStyle={focusRing}><Icon name="X" size={13} /></Button>
        </If>
      </View>
      {choose('spec', t('build.specPrefix') + (specs()?.activeSpecIndex ?? 1))}
      {choose('class', className(player()?.displayName || player()?.name) || t('stats.class'))}
      {choose('ascendancy', className(ascendancy()?.displayName || ascendancy()?.name) || noAscendancy())}
      <Command compact icon="Pencil" primary={editing()} label={t('build.editTree')} disabled={props.hidden} onPress={() => editing.set(!editing())} />
      <View style={{ flexDirection: 'row', gap: 1 }}>
        {([0, 1, 2] as const).map(value => <Button accessibilityLabel={value === 0 ? t('build.allWeapons') : t('build.weaponNumber', { number: value })}
          selected={editing() && mode() === value} disabled={props.hidden || !editing()} onPress={() => mode.set(value)} focusVisibleStyle={focusRing}
          style={{ height: 30, minWidth: 30, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
            borderColor: editing() && mode() === value ? ['#b9954f', '#d74350', '#32c56c'][value] : '#494236',
            backgroundColor: editing() && mode() === value ? ['#3a3020', '#a82734', '#196b3e'][value] : '#161616' }}>
          <Text style={{ color: editing() && mode() === value ? '#fff2d7' : ['#c4b38e', '#df6670', '#55ca87'][value], fontSize: 13 }}>{value === 0 ? t('build.all') : value === 1 ? 'I' : 'II'}</Text>
        </Button>)}
      </View>
      <View style={{ flexGrow: 1 }} />
      <Command compact icon="Undo2" label={t('build.undoTreeEdit')} onPress={() => restoreTreeEdit('past')} disabled={props.hidden || !history()?.past.length} />
      <Command compact icon="Redo2" label={t('build.redoTreeEdit')} onPress={() => restoreTreeEdit('future')} disabled={props.hidden || !history()?.future.length} />
      <Command compact icon="ZoomOut" label={t('toolbar.zoomOut')} onPress={() => move('out')} />
      <View tooltip={<Tooltip>{t('build.resetView')}</Tooltip>}>
        <Command label={Math.round(zoom() * 100) + '%'} accessibilityLabel={t('build.resetView')} onPress={() => move('reset')} />
      </View>
      <Command compact icon="Maximize" label={t('build.fitTree')} onPress={() => move('fit')} />
      <Command compact icon="ZoomIn" label={t('toolbar.zoomIn')} onPress={() => move('in')} />
      <Command compact icon="Gem" label={t('build.jewelSockets')} primary={jewelPicker()}
        onPress={() => { const next = !jewelPicker(); select(null); jewelPicker.set(next) }} disabled={props.hidden || !snapshot()} />
    </View>
  }
  return <View style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <Header tools={TreeTools} />
    <If when={picker()}>
      <Scroll style={{ maxHeight: '30%', flexShrink: 1 }} contentStyle={toolbar}>
        <If when={picker() === 'spec'}>
          {specs()?.specs.map((_, index) => <Action label={t('build.specPrefix') + (index + 1)} selected={specs()?.activeSpecIndex === index + 1}
            disabled={props.hidden} onPress={() => {
              if (props.apply({ type: 'set-active-tree-spec', specIndex: index + 1, section: 'tree' })) {
                treeHistory.set(null); select(null); move('reset')
              }
              picker.set(null)
            }} />)}
        </If>
        <If when={picker() === 'ascendancy'}>
          <Action label={noAscendancy()} selected={!snapshot()?.ascendancyId} disabled={props.hidden}
            onPress={() => { changeAscendancy(''); picker.set(null) }} />
          {ascendancies().map(asc => <Action label={className(asc.displayName || asc.name)} selected={snapshot()?.ascendancyId === (asc.id || asc.name)}
            disabled={props.hidden} onPress={() => { changeAscendancy(asc.id || asc.name); picker.set(null) }} />)}
        </If>
        <If when={picker() === 'class' && !pendingClass()}>
          {Object.entries(classes()).map(([id, cls]) => <Action label={className(cls.displayName || cls.name)} selected={snapshot()?.classId === id}
            disabled={props.hidden || !cls.startNodeId} onPress={() => {
              if (id === snapshot()?.classId) picker.set(null)
              else pendingClass.set({ id, revision: props.revision })
            }} />)}
        </If>
        <If when={pendingClass()}>
          <Caption color="#e0b06b" value={className(classes()[pendingClass()?.id ?? '']?.name) + ' · ' + t('build.changeClassAndResetPassivesAndSocketsInThisSpec')} />
          <Action label={t('common.cancel')} onPress={() => pendingClass.set(null)} />
          <Action label={t('build.changeClass')} disabled={props.hidden || pendingClass()?.revision !== props.revision} onPress={confirmClass} />
        </If>
      </Scroll>
    </If>
    <View style={{ flexDirection: 'row', flex: 1, minHeight: 0 }}>
      <If when={stats()}><Scroll style={{ width: Math.min(256, width() * 0.4), backgroundColor: '#0a0a0a', borderRightWidth: 1, borderColor: '#333333' }}>
        <CharacterSummary t={t} locked={props.locked} result={props.result} calculating={props.calculating} calculate={props.calculate} />
      </Scroll></If>
      <If when={snapshot() && !props.hidden} else={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Caption value={status()} /></View>}>
        <If when={loaded()?.graphics} else={<WebTreeCanvas snapshot={snapshot()!} onAction={onAction} onStatus={status.set} style={{ flex: 1, minWidth: 0 }} />}>
          <NativeTreeCanvas tree={loaded()!.data} assets={loaded()!.graphics!} projection={projection()!}
            snapshot={snapshot()!} t={t} describe={describe} onAction={onAction} />
        </If>
      </If>
      <If when={detail()}>
        <Scroll style={{ width: Math.min(310, width() * 0.46), backgroundColor: '#10110f', borderLeftWidth: 1, borderColor: '#514535' }} contentStyle={{ padding: 12, gap: 10 }}>
          <View style={row}>
            <Text style={{ color: '#eacf91', fontSize: 16, flex: 1 }}>{display()?.name || t('build.jewelSockets')}</Text>
            <Command compact icon="X" label={t('build.closeDetails')} onPress={() => select(null)} />
          </View>
          {display()?.stats.map(line => <Caption value={line} />)}
          {display()?.reminderText?.map(line => <Caption color="#8da5bd" value={line} />)}
          {display()?.flavourText?.map(line => <Caption color="#ae956f" value={line} />)}
          <If when={jewelPicker() && !sockets().length && !socket()}><Caption value={t('build.selectASocketOnTheTree')} /></If>
          <If when={jewelPicker()}>
            <View style={{ gap: 6 }}>
              <View style={row}>
                {sockets().map((id) => <Action label={props.t('build.socketPrefix') + id}
                  onPress={() => { select(id); move('focus', id) }} selected={socket() === id} disabled={props.hidden} />)}
              </View>
              <If when={socket()}>
                <Caption value={socketJewel()?.name || props.t('build.emptyJewelSocket')} />
                <If when={socketJewel()}>
                  <Caption color="#bba574" value={socketJewel()?.baseType ?? ''} />
                  {jewelLines().map(line => <Caption color="#9bb0df" value={line} />)}
                </If>
                <If when={jewelMessage()}><Caption color="#e0b06b" value={jewelMessage()} /></If>
                <View style={row}>
                  <If when={props.realm && enabledSocket(socket() ?? '')}>
                    <Action label={socketJewel() ? t('build.replaceJewel') : t('build.bindJewel')}
                      disabled={jewelLocked()} selected={binding()} onPress={() => { editingJewel.set(false); binding.set(!binding()) }} />
                  </If>
                  <If when={props.realm && socketJewel()}>
                    <Action label={savedJewel() ? t('build.saved') : t('build.saveJewel')}
                      disabled={jewelLocked() || savedJewel()} onPress={() => void saveJewel(false)} />
                    <Action label={t('build.saveAndUnbind')} disabled={jewelLocked()} onPress={() => void saveJewel(true)} />
                  </If>
                  <If when={socketJewel()}>
                    <Action label={props.t('build.removeJewel')} onPress={() => changeJewel()} disabled={jewelLocked()} />
                  </If>
                  <If when={enabledSocket(socket() ?? '')}>
                    <Action label={props.t('build.editJewelText')}
                      disabled={jewelLocked()} selected={editingJewel()} onPress={() => { binding.set(false); editingJewel.set(!editingJewel()) }} />
                  </If>
                  <If when={currentPaint()}>
                    <Caption value={(currentPaint()?.jewelDrawn
                      ? props.t('build.jewelDrawnOnTree')
                      : props.t('build.noJewelDrawnOnTree')) + ' · ' + currentPaint()?.revision} />
                  </If>
                </View>
                <If when={binding() && props.realm && enabledSocket(socket() ?? '')}>
                  <EquipmentReplacementPicker t={t} slot={socket()!} locked={jewelLocked()} close={() => binding.set(false)}
                    context={{ session: props.session, name: props.buildName, realm: props.realm!, onBindJewel: changeJewel }} />
                </If>
                <If when={radiusEligible()}>
                  <If when={radiusData()} else={<Caption value={radiusStatus()} />}>
                    <View style={row}>
                      <Action label={props.t('build.radiusOptions')} selected={radiusOptions()}
                        onPress={() => radiusOptions.set(!radiusOptions())} />
                      <If when={radiusLabel()}><Caption value={props.t('build.socketedRadiusLabel') + radiusLabel()} /></If>
                      <If when={radiusPreview()}>
                        <Action label={props.t('build.hideRadiusPreview')}
                          onPress={() => { radiusChoice.set(null); radiusDrawn.set(null) }} />
                      </If>
                      <If when={currentRadiusDrawn()}>
                        <Caption value={props.t('build.pixiRadiusLabel')
                          + currentRadiusDrawn()?.inner.toFixed(2) + ' / ' + currentRadiusDrawn()?.outer.toFixed(2)} />
                      </If>
                    </View>
                    <If when={radiusOptions()}>
                      <View style={row}>
                        {radiusData()?.definitions.map((item) => <Action label={item.label} selected={radiusChoice() === item.index}
                          onPress={() => {
                            if (radiusChoice() !== item.index) { radiusDrawn.set(null); radiusChoice.set(item.index) }
                            radiusOptions.set(false)
                          }} />)}
                      </View>
                    </If>
                  </If>
                </If>
                <If when={!enabledSocket(socket() ?? '') && !isSinisterJewelSocket(selectedNode())}>
                  <Action label={props.t('build.allocateJewelSocket')}
                    onPress={allocateSelectedSocket} disabled={props.hidden} />
                </If>
                <If when={editingJewel() && enabledSocket(socket() ?? '')}>
                  <Field label={props.t('build.pobJewelText')}
                    multiline value={raw()} onChange={raw.set} disabled={props.hidden} />
                  <Action label={props.t('build.insertJewel')}
                    onPress={() => changeJewel(raw())} disabled={jewelLocked() || !raw().trim()} />
                </If>
              </If>
            </View>
          </If>
        </Scroll>
      </If>
    </View>
    <If when={snapshot()}>
      <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 4, backgroundColor: '#101010', borderTopWidth: 1, borderColor: '#393528' }}>
        <Text style={{ color: '#cdb783', fontSize: 12 }}>{t('build.passivesLabel') + snapshot()?.allocatedNodes.length}</Text>
        <Text style={{ color: '#928972', fontSize: 12 }}>{className(currentPaint()?.projectedAscendancy) || noAscendancy()}</Text>
        <View style={{ flexGrow: 1 }} />
        <If when={props.language !== 'en' && !translations() && !isTranslationLoaded(props.language)}>
          <Text style={{ color: '#b49d72', fontSize: 12 }}>{t('build.loadingPassiveNamesProgress')}</Text>
        </If>
        <Text style={{ color: '#928972', fontSize: 12 }}>{t('build.scrollToZoomDragToPan')}</Text>
      </View>
    </If>
  </View>
}
