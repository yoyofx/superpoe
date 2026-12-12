import { cleanup, computed, effect, host, nativeComponent, Scroll, signal, View } from 'nsh'
import type { PobBuildCommand } from '@/engine/pobBuildObject'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import { isJewelRadiusSocket } from '@/engine/jewelRadius'
import type { AllocMode } from '@/engine/passiveAllocation'
import { isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import { parseTreeDataResource } from '@/engine/treeDataResource'
import type { Language } from '@/i18n/translationLoader'
import type { TreeData } from '@/types/tree'
import type { JewelRadiusSnapshot } from '@/types/jewelRadius'
import type { TreeCanvasMessage, TreeRenderSnapshot } from '../tree/protocol'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { ascendancyEdit, createTreeSnapshot, isJewelSocket, jewelEdit, treeEdit } from './treeEdits'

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

export function TreePage(props: {
  focusNode?: { id: string }
  session: ActiveBuildSession; revision: number; language: Language; hidden: boolean;
  apply: (command: PobBuildCommand) => boolean; restore: (xml: string) => boolean; reject: (error: unknown) => void; t: Translate;
}) {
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
    status.set(active ? 'Loading passive tree…' : 'This build has no passive tree spec')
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

  const snapshot = computed(() => {
    props.revision; sync()
    const current = loaded()
    if (!current || current.version !== version()) return null
    try { return { ...createTreeSnapshot(props.session, sessionId, current.data, props.language, mode(), query(), selection()),
      jewelRadiusData: radiusData(), jewelRadiusPreview: radiusPreview() } }
    catch (error) { props.reject(error); return null }
  })

  const socketJewel = () => snapshot()?.jewels[socket() ?? '']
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
    if (isJewelSocket(loaded()?.data.nodes[id ?? ''])) jewelPicker.set(true)
    selection.set(id)
  }

  let focused: { id: string } | undefined
  effect(() => {
    const focus = props.focusNode
    if (focus && focus !== focused && loaded()?.data.nodes[focus.id]) {
      focused = focus
      select(focus.id)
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
    if (props.hidden || !id || !resource || resource.version !== version()) return
    try {
      const command = jewelEdit(props.session, resource.data, id, props.revision, text)
      if (command && applyTreeEdit(command) && text !== undefined) editingJewel.set(false)
    } catch (error) { props.reject(error) }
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
    if (action.type === 'tree.undo') { restoreTreeEdit('past'); return }
    if (action.type === 'tree.select') {
      select(action.nodeId && resource.data.nodes[action.nodeId] ? action.nodeId : null)
      return
    }
    try {
      const next = treeEdit(session, sessionId, resource.data, mode(), action)
      if (next) applyTreeEdit({ type: 'replace-tree-state', section: 'tree', state: next })
    } catch (error) { props.reject(error) }
  }

  return <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <Scroll style={{ maxHeight: '65%', flexShrink: 1 }} contentStyle={{ gap: 8 }}>
      <View style={row}>
        <Field label={props.t('Search passive tree', '搜索天赋', '搜尋天賦', '패시브 검색')} value={query()} onChange={query.set} disabled={props.hidden} />
        {([0, 1, 2] as const).map((value) => <Action label={value === 0 ? 'All weapons' : 'Weapon ' + value}
          selected={mode() === value} disabled={props.hidden} onPress={() => mode.set(value)} />)}
        <Action label={props.t('Undo tree edit', '撤销天赋编辑', '復原天賦編輯', '패시브 편집 실행 취소')}
          onPress={() => restoreTreeEdit('past')} disabled={props.hidden || !history()?.past.length} />
        <Action label={props.t('Redo tree edit', '重做天赋编辑', '重做天賦編輯', '패시브 편집 다시 실행')}
          onPress={() => restoreTreeEdit('future')} disabled={props.hidden || !history()?.future.length} />
        <Action label={props.t('Jewel sockets', '珠宝插槽', '珠寶插槽', '주얼 홈')} selected={jewelPicker()}
          onPress={() => jewelPicker.set(!jewelPicker())} disabled={props.hidden || !snapshot()} />
      </View>
      <View style={row}>
        {specs()?.specs.map((_, index) => <Action label={'Spec ' + String(index + 1)} selected={specs()?.activeSpecIndex === index + 1}
          disabled={props.hidden} onPress={() => {
            if (props.apply({ type: 'set-active-tree-spec', specIndex: index + 1, section: 'tree' })) {
              treeHistory.set(null); select(null)
            }
          }} />)}
        <Caption value={selectedNode()?.name || status()} />
        <If when={snapshot()}><Caption value={'Passives: ' + snapshot()?.allocatedNodes.length + ' · revision ' + snapshot()?.revision} /></If>
      </View>
      <If when={ascendancies().length}>
        <View style={row}>
          <Action label={noAscendancy()} selected={!snapshot()?.ascendancyId} disabled={props.hidden || !snapshot()?.ascendancyId}
            onPress={() => changeAscendancy('')} />
          {ascendancies().map((asc) => <Action label={asc.displayName || asc.name} selected={snapshot()?.ascendancyId === (asc.id || asc.name)}
            disabled={props.hidden || snapshot()?.ascendancyId === (asc.id || asc.name)} onPress={() => changeAscendancy(asc.id || asc.name)} />)}
          <If when={currentPaint()}>
            <Caption value={props.t('Canvas ascendancy: ', '画布升华：', '畫布昇華：', '트리 전직: ')
              + (currentPaint()?.projectedAscendancy ?? noAscendancy()) + ' · ' + currentPaint()?.revision} />
          </If>
        </View>
      </If>
      <If when={jewelPicker()}>
        <View style={{ gap: 6 }}>
          <View style={row}>
            {sockets().map((id) => <Action label={props.t('Socket ', '插槽 ', '插槽 ', '홈 ') + id}
              onPress={() => select(id)} selected={socket() === id} disabled={props.hidden} />)}
          </View>
          <If when={socket()}>
            <View style={row}>
              <Caption value={socketJewel()?.name || props.t('Empty jewel socket', '空珠宝插槽', '空珠寶插槽', '빈 주얼 홈')} />
              <Action label={props.t('Remove jewel', '取出珠宝', '取出珠寶', '주얼 제거')}
                onPress={() => changeJewel()} disabled={props.hidden || !socketJewel()} />
              <If when={enabledSocket(socket() ?? '')}>
                <Action label={props.t('Edit jewel text', '编辑珠宝文本', '編輯珠寶文字', '주얼 텍스트 편집')}
                  disabled={props.hidden} selected={editingJewel()} onPress={() => editingJewel.set(!editingJewel())} />
              </If>
              <If when={currentPaint()}>
                <Caption value={(currentPaint()?.jewelDrawn
                  ? props.t('Jewel drawn on tree', '画布已绘制珠宝', '畫布已繪製珠寶', '트리에 주얼 표시됨')
                  : props.t('No jewel drawn on tree', '画布未绘制珠宝', '畫布未繪製珠寶', '트리에 주얼 없음')) + ' · ' + currentPaint()?.revision} />
              </If>
            </View>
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
                onPress={() => changeJewel(raw())} disabled={props.hidden || !raw().trim()} />
            </If>
          </If>
        </View>
      </If>
    </Scroll>
    <If when={snapshot() && !props.hidden}>
      <Canvas snapshot={snapshot()!} onAction={onAction} onStatus={status.set} style={{ flex: 1 }} />
    </If>
  </View>
}
