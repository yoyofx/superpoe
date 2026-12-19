import { cleanup, computed, effect, host, nativeComponent, Scroll, signal, Text, View, type JSX } from 'nsh'
import type { PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import type { AllocMode } from '@/engine/passiveAllocation'
import { isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import { Button, Input } from 'nsh/base'
import { Command, focusRing, Icon } from './WorkbenchShell'
import { EquipmentReplacementPicker } from './EquipmentReplacementPicker'
import type { MarketRealm } from '@/types/market'
import { CharacterSummary, type EquipmentCalculation } from './EquipmentSummary'
import { loadGameTranslations } from './plannerAsset'
import { getAttributeNodeDisplay } from '@/engine/attributeNodes'
import { translateClassName } from '@/i18n/classNames'
import { getLocalizedNodeDisplay, isTranslationLoaded, type Language, type PassiveLookup } from '@/i18n/translationLoader'
import type { TreeData } from '@/types/tree'
import type { JewelRadiusSnapshot } from '@/types/jewelRadius'
import type { TreeCanvasMessage, TreeRenderSnapshot } from '../tree/protocol'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { ascendancyEdit, classEdit, createTreeSnapshot, isJewelSocket, jewelEdit, searchTreeNodes, treeEdit } from './treeEdits'

const Canvas = nativeComponent<{ snapshot: TreeRenderSnapshot }, { action: TreeCanvasMessage; status: string }>(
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
  const loaded = signal<{ version: string; data: TreeData } | null>(null)
  const status = signal('')
  const query = signal('')
  const mode = signal<AllocMode>(0)
  const selection = signal<string | null>(null)
  const jewelPicker = signal(false)
  const radiusOptions = signal(false)
  const radiusChoice = signal<number | null>(null)
  const radiusDrawn = signal<Extract<TreeCanvasMessage, { type: 'tree.radiusDrawn' }> | null>(null)
  const radiusStatus = signal('')
  const inspectedRadius = signal<{ session: ActiveBuildSession; revision: number; data: JewelRadiusSnapshot } | null>(null)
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
    status.set(active ? t('Loading passive tree…', '正在加载天赋树…', '正在載入天賦樹…', '패시브 트리 불러오는 중…')
      : t('No passive tree spec', '此构筑没有天赋方案', '此構築沒有天賦方案', '패시브 트리 없음'))
    if (!active) return
    void host.call<string>('tree.data', { version: active }).then((value) => {
      if (request === loading) loaded.set({ version: active, data: parseTreeDataResource(JSON.parse(value), active) })
    }).catch((error: unknown) => {
      if (request === loading) status.set(String(error))
    })
  })

  const selectedNode = () => loaded()?.data.nodes[selection() ?? '']
  const socket = () => isJewelSocket(selectedNode()) ? selection() : null
  const radiusEligible = computed(() => !props.hidden && jewelPicker() && isJewelRadiusSocket(selectedNode()))
  const radiusData = computed(() => {
    const result = inspectedRadius()
    return radiusEligible() && result?.session === props.session && result.revision === props.revision ? result.data : undefined
  })
  const radiusPreview = computed(() => {
    const nodeId = socket()
    const radiusIndex = radiusChoice()
    return nodeId && radiusIndex !== null && radiusData()?.definitions.some((item) => item.index === radiusIndex)
      ? { nodeId, radiusIndex } : undefined
  })
  effect(() => {
    const request = ++radiusRequest
    if (!radiusEligible() || radiusData()) return
    const session = props.session
    const revision = props.revision
    radiusStatus.set(props.t('Reading PoB jewel radii…', '正在读取 PoB 珠宝半径…', '正在讀取 PoB 珠寶半徑…', 'PoB 주얼 반경을 읽는 중…'))
    void host.call<JewelRadiusSnapshot>('tree.jewelRadius', { xml: session.object.toXml() }, { timeout: 0 }).then((data) => {
      if (request === radiusRequest) inspectedRadius.set({ session, revision, data })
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
  const projection = computed(() => {
    props.revision
    const current = loaded()
    if (!current || current.version !== version()) return null
    try { return createTreeSnapshot(props.session, sessionId, current.data, props.language, mode(), '') }
    catch (error) { props.reject(error); return null }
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
  const noAscendancy = () => props.t('No ascendancy', '未选择升华', '未選擇昇華', '전직 없음')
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
        jewelMessage.set(t('This jewel is archived. Restore it before removing.', '此珠宝已归档，请先恢复收藏再取出。', '此珠寶已封存，請先還原收藏再取出。', '보관된 주얼입니다. 복원한 뒤 제거하세요.'))
        return
      }
      savedJewel.set(true)
      collecting.set(false)
      if (remove) changeJewel()
    } catch {
      if (request === jewelRequest) jewelMessage.set(t('Could not save the jewel. It remains socketed.', '珠宝收藏失败，已保留镶嵌。', '珠寶收藏失敗，已保留鑲嵌。', '주얼을 저장하지 못해 장착 상태를 유지합니다.'))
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
      else props.reject(props.t('This socket is not reachable.', '无法分配这个插槽。', '無法分配這個插槽。', '이 홈에 도달할 수 없습니다.'))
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
  const display = computed(() => {
    const node = selectedNode()
    if (!node) return null
    const attribute = getAttributeNodeDisplay(node, snapshot()?.nodeAttributeSelections[selection() ?? ''])
    return getLocalizedNodeDisplay({ ...node, name: attribute.name, stats: attribute.stats }, props.language, preview())
  })
  const detail = () => jewelPicker() || !!selectedNode()
  const stats = () => (showStats() ?? width() >= 1000) && (!detail() || width() >= 1050)
  const searchLabel = () => t('Search passive tree', '搜索天赋', '搜尋天賦', '패시브 검색')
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
      <Command compact icon="PanelLeft" label={t('Character stats', '人物属性', '人物屬性', '캐릭터 능력치')} primary={stats()}
        onPress={() => { const next = !stats(); if (next && width() < 1050) select(null); showStats.set(next) }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, width: width() < 880 ? 148 : 186,
        borderWidth: 1, borderColor: '#333333', backgroundColor: '#101010', height: 30 }}>
        <Icon name="Search" size={14} />
        <Input accessibilityLabel={searchLabel()} placeholder={searchLabel()} value={query()} onChange={({ value }) => query.set(value)}
          onSubmit={nextMatch} disabled={props.hidden} style={{ flex: 1, minWidth: 0, fontSize: 13, color: '#e9d9b8' }} />
        <If when={query()}>
          <Button accessibilityLabel={t('Next match', '下一项', '下一項', '다음 결과')} onPress={nextMatch} focusVisibleStyle={focusRing}>
            <Text style={{ color: '#e0bd78', fontSize: 12 }}>{String(matches().length)}</Text>
          </Button>
          <Button accessibilityLabel={t('Clear search', '清空搜索', '清空搜尋', '검색 지우기')} onPress={() => query.set('')} focusVisibleStyle={focusRing}><Icon name="X" size={13} /></Button>
        </If>
      </View>
      {choose('spec', t('Spec ', '方案 ', '方案 ', '세트 ') + (specs()?.activeSpecIndex ?? 1))}
      {choose('class', className(player()?.displayName || player()?.name) || t('Class', '职业', '職業', '직업'))}
      {choose('ascendancy', className(ascendancy()?.displayName || ascendancy()?.name) || noAscendancy())}
      <Command compact icon="Pencil" primary={editing()} label={t('Edit tree', '编辑天赋', '編輯天賦', '트리 편집')} disabled={props.hidden} onPress={() => editing.set(!editing())} />
      <View style={{ flexDirection: 'row', gap: 1 }}>
        {([0, 1, 2] as const).map(value => <Button accessibilityLabel={value === 0 ? 'All weapons' : 'Weapon ' + value}
          selected={editing() && mode() === value} disabled={props.hidden || !editing()} onPress={() => mode.set(value)} focusVisibleStyle={focusRing}
          style={{ height: 30, minWidth: 30, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
            borderColor: editing() && mode() === value ? ['#b9954f', '#d74350', '#32c56c'][value] : '#494236',
            backgroundColor: editing() && mode() === value ? ['#3a3020', '#a82734', '#196b3e'][value] : '#161616' }}>
          <Text style={{ color: editing() && mode() === value ? '#fff2d7' : ['#c4b38e', '#df6670', '#55ca87'][value], fontSize: 13 }}>{value === 0 ? t('All', '通用', '通用', '공통') : value === 1 ? 'I' : 'II'}</Text>
        </Button>)}
      </View>
      <View style={{ flexGrow: 1 }} />
      <Command compact icon="Undo2" label={t('Undo tree edit', '撤销天赋编辑', '復原天賦編輯', '패시브 편집 실행 취소')} onPress={() => restoreTreeEdit('past')} disabled={props.hidden || !history()?.past.length} />
      <Command compact icon="Redo2" label={t('Redo tree edit', '重做天赋编辑', '重做天賦編輯', '패시브 편집 다시 실행')} onPress={() => restoreTreeEdit('future')} disabled={props.hidden || !history()?.future.length} />
      <Command compact icon="ZoomOut" label={t('Zoom out', '缩小', '縮小', '축소')} onPress={() => move('out')} />
      <View tooltip={t('Reset view', '复位视角', '重設視角', '시점 초기화')}>
        <Command label={Math.round(zoom() * 100) + '%'} accessibilityLabel={t('Reset view', '复位视角', '重設視角', '시점 초기화')} onPress={() => move('reset')} />
      </View>
      <Command compact icon="Maximize" label={t('Fit tree', '适配全树', '顯示全樹', '전체 트리 보기')} onPress={() => move('fit')} />
      <Command compact icon="ZoomIn" label={t('Zoom in', '放大', '放大', '확대')} onPress={() => move('in')} />
      <Command compact icon="Gem" label={t('Jewel sockets', '珠宝插槽', '珠寶插槽', '주얼 홈')} primary={jewelPicker()}
        onPress={() => { const next = !jewelPicker(); select(null); jewelPicker.set(next) }} disabled={props.hidden || !snapshot()} />
    </View>
  }
  return <View style={{ flex: 1, minHeight: 0 }} onLayout={({ bounds }) => width.set(bounds.size.width)}>
    <Header tools={TreeTools} />
    <If when={picker()}>
      <Scroll style={{ maxHeight: '30%', flexShrink: 1 }} contentStyle={toolbar}>
        <If when={picker() === 'spec'}>
          {specs()?.specs.map((_, index) => <Action label={'Spec ' + (index + 1)} selected={specs()?.activeSpecIndex === index + 1}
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
          <Caption color="#e0b06b" value={className(classes()[pendingClass()?.id ?? '']?.name) + ' · ' + t('Change class and reset passives and sockets in this spec?', '切换职业会重置当前方案的天赋和珠宝插槽，是否继续？', '切換職業會重設目前方案的天賦和珠寶插槽，是否繼續？', '직업을 변경하고 현재 트리와 주얼 홈을 초기화할까요?')} />
          <Action label={t('Cancel', '取消', '取消', '취소')} onPress={() => pendingClass.set(null)} />
          <Action label={t('Change class', '确认切换职业', '確認切換職業', '직업 변경')} disabled={props.hidden || pendingClass()?.revision !== props.revision} onPress={confirmClass} />
        </If>
      </Scroll>
    </If>
    <View style={{ flexDirection: 'row', flex: 1, minHeight: 0 }}>
      <If when={stats()}><Scroll style={{ width: Math.min(256, width() * 0.4), backgroundColor: '#0a0a0a', borderRightWidth: 1, borderColor: '#333333' }}>
        <CharacterSummary t={t} locked={props.locked} result={props.result} calculating={props.calculating} calculate={props.calculate} />
      </Scroll></If>
      <If when={snapshot() && !props.hidden} else={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Caption value={status()} /></View>}>
        <Canvas snapshot={snapshot()!} onAction={onAction} onStatus={status.set} style={{ flex: 1, minWidth: 0 }} />
      </If>
      <If when={detail()}>
        <Scroll style={{ width: Math.min(310, width() * 0.46), backgroundColor: '#10110f', borderLeftWidth: 1, borderColor: '#514535' }} contentStyle={{ padding: 12, gap: 10 }}>
          <View style={row}>
            <Text style={{ color: '#eacf91', fontSize: 16, flex: 1 }}>{display()?.name || t('Jewel sockets', '珠宝插槽', '珠寶插槽', '주얼 홈')}</Text>
            <Command compact icon="X" label={t('Close details', '关闭详情', '關閉詳情', '상세 닫기')} onPress={() => select(null)} />
          </View>
          {display()?.stats.map(line => <Caption value={line} />)}
          {display()?.reminderText?.map(line => <Caption color="#8da5bd" value={line} />)}
          {display()?.flavourText?.map(line => <Caption color="#ae956f" value={line} />)}
          <If when={jewelPicker() && !sockets().length && !socket()}><Caption value={t('Select a socket on the tree.', '请在天赋树上选择插槽。', '請在天賦樹上選擇插槽。', '트리에서 홈을 선택하세요.')} /></If>
          <If when={jewelPicker()}>
            <View style={{ gap: 6 }}>
              <View style={row}>
                {sockets().map((id) => <Action label={props.t('Socket ', '插槽 ', '插槽 ', '홈 ') + id}
                  onPress={() => { select(id); move('focus', id) }} selected={socket() === id} disabled={props.hidden} />)}
              </View>
              <If when={socket()}>
                <Caption value={socketJewel()?.name || props.t('Empty jewel socket', '空珠宝插槽', '空珠寶插槽', '빈 주얼 홈')} />
                <If when={socketJewel()}>
                  <Caption color="#bba574" value={socketJewel()?.baseType ?? ''} />
                  {jewelLines().map(line => <Caption color="#9bb0df" value={line} />)}
                </If>
                <If when={jewelMessage()}><Caption color="#e0b06b" value={jewelMessage()} /></If>
                <View style={row}>
                  <If when={props.realm && enabledSocket(socket() ?? '')}>
                    <Action label={socketJewel() ? t('Replace jewel', '替换珠宝', '替換珠寶', '주얼 교체') : t('Bind jewel', '绑定珠宝', '綁定珠寶', '주얼 장착')}
                      disabled={jewelLocked()} selected={binding()} onPress={() => { editingJewel.set(false); binding.set(!binding()) }} />
                  </If>
                  <If when={props.realm && socketJewel()}>
                    <Action label={savedJewel() ? t('Saved', '已收藏', '已收藏', '저장됨') : t('Save jewel', '收藏珠宝', '收藏珠寶', '주얼 저장')}
                      disabled={jewelLocked() || savedJewel()} onPress={() => void saveJewel(false)} />
                    <Action label={t('Save and unbind', '收藏并取出', '收藏並取出', '저장 후 해제')} disabled={jewelLocked()} onPress={() => void saveJewel(true)} />
                  </If>
                  <If when={socketJewel()}>
                    <Action label={props.t('Remove jewel', '取出珠宝', '取出珠寶', '주얼 제거')} onPress={() => changeJewel()} disabled={jewelLocked()} />
                  </If>
                  <If when={enabledSocket(socket() ?? '')}>
                    <Action label={props.t('Edit jewel text', '编辑珠宝文本', '編輯珠寶文字', '주얼 텍스트 편집')}
                      disabled={jewelLocked()} selected={editingJewel()} onPress={() => { binding.set(false); editingJewel.set(!editingJewel()) }} />
                  </If>
                  <If when={currentPaint()}>
                    <Caption value={(currentPaint()?.jewelDrawn
                      ? props.t('Jewel drawn on tree', '画布已绘制珠宝', '畫布已繪製珠寶', '트리에 주얼 표시됨')
                      : props.t('No jewel drawn on tree', '画布未绘制珠宝', '畫布未繪製珠寶', '트리에 주얼 없음')) + ' · ' + currentPaint()?.revision} />
                  </If>
                </View>
                <If when={binding() && props.realm && enabledSocket(socket() ?? '')}>
                  <EquipmentReplacementPicker t={t} slot={socket()!} locked={jewelLocked()} close={() => binding.set(false)}
                    context={{ session: props.session, name: props.buildName, realm: props.realm!, onBindJewel: changeJewel }} />
                </If>
                <If when={radiusEligible()}>
                  <If when={radiusData()} else={<Caption value={radiusStatus()} />}>
                    <View style={row}>
                      <Action label={props.t('Radius options', '半径选项', '半徑選項', '반경 옵션')} selected={radiusOptions()}
                        onPress={() => radiusOptions.set(!radiusOptions())} />
                      <If when={radiusLabel()}><Caption value={props.t('Socketed radius: ', '已镶嵌半径：', '已鑲嵌半徑：', '장착한 반경: ') + radiusLabel()} /></If>
                      <If when={radiusPreview()}>
                        <Action label={props.t('Hide radius preview', '隐藏半径预览', '隱藏半徑預覽', '반경 미리보기 숨기기')}
                          onPress={() => { radiusChoice.set(null); radiusDrawn.set(null) }} />
                      </If>
                      <If when={currentRadiusDrawn()}>
                        <Caption value={props.t('Pixi radius: ', '画布半径：', '畫布半徑：', '트리 반경: ')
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
                  <Action label={props.t('Allocate jewel socket', '分配珠宝插槽', '分配珠寶插槽', '주얼 홈 할당')}
                    onPress={allocateSelectedSocket} disabled={props.hidden} />
                </If>
                <If when={editingJewel() && enabledSocket(socket() ?? '')}>
                  <Field label={props.t('PoB jewel text', 'PoB 珠宝文本', 'PoB 珠寶文字', 'PoB 주얼 텍스트')}
                    multiline value={raw()} onChange={raw.set} disabled={props.hidden} />
                  <Action label={props.t('Insert jewel', '插入珠宝', '插入珠寶', '주얼 장착')}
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
        <Text style={{ color: '#cdb783', fontSize: 12 }}>{t('Passives: ', '已分配天赋：', '已分配天賦：', '패시브: ') + snapshot()?.allocatedNodes.length}</Text>
        <Text style={{ color: '#928972', fontSize: 12 }}>{className(currentPaint()?.projectedAscendancy) || noAscendancy()}</Text>
        <View style={{ flexGrow: 1 }} />
        <If when={props.language !== 'en' && !translations() && !isTranslationLoaded(props.language)}>
          <Text style={{ color: '#b49d72', fontSize: 12 }}>{t('Loading passive names…', '正在加载天赋译名…', '正在載入天賦譯名…', '패시브 이름 불러오는 중…')}</Text>
        </If>
        <Text style={{ color: '#928972', fontSize: 12 }}>{t('Scroll to zoom · Drag to pan', '滚轮缩放 · 拖动平移', '滾輪縮放 · 拖曳平移', '휠로 확대 · 드래그로 이동')}</Text>
      </View>
    </If>
  </View>
}
