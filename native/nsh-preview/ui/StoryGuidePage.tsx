import { batch, cleanup, computed, effect, host, Image, List, Scroll, signal, Text, untracked, View, type ViewRef } from 'nsh'
import { Button, Menu, MenuItem } from 'nsh/base'
import { createStoryNode, deleteStoryNode, filterStoryNodes, findStoryArea, isValidStoryChapterId, setStoryFlow, storyNodeName } from '@/engine/storyGuide'
import type { MarketRealm } from '@/types/market'
import type { StoryArea, StoryChapter, StoryMap, StoryNode } from '@/types/storyGuide'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { ChooseClientLog } from './TimerWindow'
import { FolderOrder } from './FolderOrder'
import { interfacePoint } from './interfaceScale'
import { StoryGuideStatistics } from './StoryGuideStatistics'

declare const __SUPERPOE_NSH_WINDOWS__: boolean

interface GuideImageSummary { hasImage: boolean; caption?: string }
type CatalogNode = StoryNode & { guideImages?: GuideImageSummary[] }
type Chapter = Pick<StoryChapter, 'id' | 'title' | 'flowOrder'> & { nodes: CatalogNode[]; maps: Pick<StoryMap, 'id' | 'title'>[] }
type ChapterMap = Chapter['maps'][number]
type AreaChoice = Pick<StoryArea, 'areaId' | 'names'>
interface StoryCatalog { chapters: Chapter[]; revision: string; areas: AreaChoice[] }
interface RouteOrderDraft { chapterId: string; items: Array<{ id: string; name: string }> }
interface SuccessorDraft { chapterId: string; nodeId: string; original: string | null; next: string | null }
interface NodeTextDraft { chapterId: string; nodeId: string; field: 'title' | 'description' | 'hint' | 'rewards' | 'seasonReward' | 'badgeText' | 'areaId' | 'mapId'; original: string; value: string; useSnapshotNames?: boolean }
interface StoryTitleDraft { chapterId: string; mapId: string | null; original: string; title: string }
type MapImageDraft = { chapterId: string; image: string | null } & ({ mapId: string } | { mapId: null; title: string })
type ListedImageKind = 'step' | 'guide'
type NodeImageDraft = { chapterId: string; nodeId: string; image?: string | null }
  & ({ kind: 'cover' } | { kind: 'step'; index: number } | { kind: 'guide'; index: number | null })
type ListedTextField = 'title' | 'body' | 'caption'
interface ListedTextDraft { chapterId: string; nodeId: string; field: ListedTextField; index: number; label: string; original: string; value: string }
interface StepAddition { chapterId: string; nodeId: string; title: string; body: string }
type NodeNames = NonNullable<StoryNode['names']>
interface NodeNamesDraft { chapterId: string; nodeId: string; original: NodeNames; names: NodeNames }
interface SideNodeDraft { chapterId: string; mapId: string; title: string }
interface SideNodeTarget { chapterId: string; nodeId: string; nodeName: string }
type RouteMembershipDraft = { chapterId: string; nodeId: string; nodeName: string } & (
  { kind: 'add'; lastName: string } | { kind: 'remove' }
)
interface StoryPosition { revision: number; areaId: string | null }

const markerSize = 24
const markerGap = 2
const minZoom = 100
const maxZoom = 250
const zoomStep = 25

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
type Point = { x: number; y: number }
type PositionDraft = Point & { nodeId: string }
type Camera = Point & { zoom: number }
type MapMarker = { entry: StoryNode; mark: string }
const centered: Camera = { zoom: minZoom, x: 0, y: 0 }

function GuideMap(props: {
  title: string; image: string; nodes: StoryNode[]; flowOrder: string[]; selectedId: string; locked: boolean;
  draft: PositionDraft | null; onMove: (point: Point) => void;
  nodeName: (node: StoryNode) => string; onSelect: (id: string) => void; t: Translate; height: number;
}) {
  const src = computed(() => props.image.replace(/^data:image\/[a-z]+;base64,/i, prefix => prefix.toLowerCase()))
  const decoded = signal<{ src: string; width: number; height: number } | null>(null)
  const failed = signal('')
  const viewport = signal({ width: 0, height: 0 })
  const camera = signal(centered)
  let drag: { origin: Point; view: Camera } | null = null
  const loadedImage = computed(() => decoded()?.src === src() ? decoded() : null)
  const fitted = computed(() => {
    const frame = viewport()
    const image = loadedImage()
    if (!image || !frame.width || !frame.height) return null
    const scale = Math.min(frame.width / image.width, frame.height / image.height)
    return { width: image.width * scale, height: image.height * scale }
  })

  function constrain(view: Camera): Camera {
    const frame = viewport()
    const base = fitted()
    if (!base) return view
    const maxX = Math.max(0, (base.width * view.zoom / 100 - frame.width) / 2)
    const maxY = Math.max(0, (base.height * view.zoom / 100 - frame.height) / 2)
    return { zoom: view.zoom, x: clamp(view.x, -maxX, maxX), y: clamp(view.y, -maxY, maxY) }
  }

  const imageBounds = computed(() => {
    const base = fitted()
    if (!base) return null
    const frame = viewport()
    const view = constrain(camera())
    const width = base.width * view.zoom / 100
    const height = base.height * view.zoom / 100
    return { left: (frame.width - width) / 2 + view.x, top: (frame.height - height) / 2 + view.y, width, height }
  })
  const editedId = computed(() => props.draft?.nodeId)
  const preview = signal<Point | null>(null)
  let nodeDrag: { origin: Point; start: Point; bounds: NonNullable<ReturnType<typeof imageBounds>> } | null = null

  function beginNodeDrag(x: number, y: number) {
    const bounds = imageBounds()
    const start = props.draft
    if (!props.locked && bounds && start) nodeDrag = { origin: interfacePoint(x, y), start, bounds }
  }

  function nodeDragPoint(x: number, y: number): Point | null {
    if (!nodeDrag || props.locked || !props.draft) return null
    const { origin, start, bounds } = nodeDrag
    const frame = viewport()
    const point = interfacePoint(x, y)
    // Stay in the visible portion of the image at the current zoom. Round to a tenth of a percent.
    return {
      x: clamp(Math.round((start.x + (point.x - origin.x) / bounds.width * 100) * 10) / 10,
        Math.max(0, Math.ceil(-bounds.left / bounds.width * 1000) / 10),
        Math.min(100, Math.floor((frame.width - bounds.left) / bounds.width * 1000) / 10)),
      y: clamp(Math.round((start.y + (point.y - origin.y) / bounds.height * 100) * 10) / 10,
        Math.max(0, Math.ceil(-bounds.top / bounds.height * 1000) / 10),
        Math.min(100, Math.floor((frame.height - bounds.top) / bounds.height * 1000) / 10)),
    }
  }

  function endNodeDrag() {
    nodeDrag = null
    preview.set(null)
  }

  function changeZoom(step: number, anchor?: Point) {
    const current = constrain(camera())
    const zoom = clamp(current.zoom + step, minZoom, maxZoom)
    if (props.locked || !fitted() || zoom === current.zoom) return
    const frame = viewport()
    const x = (anchor?.x ?? frame.width / 2) - frame.width / 2
    const y = (anchor?.y ?? frame.height / 2) - frame.height / 2
    const ratio = zoom / current.zoom
    drag = null
    endNodeDrag()
    camera.set(constrain({ zoom, x: x - (x - current.x) * ratio, y: y - (y - current.y) * ratio }))
  }

  const canPan = () => {
    const rect = imageBounds()
    const frame = viewport()
    return !props.locked && Boolean(rect && (rect.width > frame.width + 0.01 || rect.height > frame.height + 0.01))
  }
  function panTo(x: number, y: number) {
    if (!drag || props.locked) return
    const point = interfacePoint(x, y)
    camera.set(constrain({ zoom: drag.view.zoom, x: drag.view.x + point.x - drag.origin.x, y: drag.view.y + point.y - drag.origin.y }))
  }

  effect(() => {
    const selectedId = editedId() ?? props.selectedId
    const selected = props.nodes.find(entry => entry.id === selectedId)
    endNodeDrag()
    if (!selected) return
    // Zooming or dragging can hide the current node. Only a change of selection reveals it again.
    untracked(() => {
      const rect = imageBounds()
      if (!rect) return
      const frame = viewport()
      const x = rect.left + rect.width * selected.x / 100
      const y = rect.top + rect.height * selected.y / 100
      const dx = clamp(x, 0, frame.width) - x
      const dy = clamp(y, 0, frame.height) - y
      if (dx || dy) {
        const view = constrain(camera())
        camera.set(constrain({ zoom: view.zoom, x: view.x + dx, y: view.y + dy }))
      }
    })
  })

  const groups = computed(() => {
    const groupsByPoint = new Map<string, MapMarker[]>()
    const steps = new Map(props.flowOrder.map((id, index) => [id, String(index + 1)]))
    for (const entry of props.nodes) {
      const point = entry.id === editedId() ? 'editing' : `${entry.x}:${entry.y}`
      const marker = { entry, mark: steps.get(entry.id) ?? '+' }
      const group = groupsByPoint.get(point)
      if (group) group.push(marker)
      else groupsByPoint.set(point, [marker])
    }
    return [...groupsByPoint.values()]
  })
  function markerPosition(group: MapMarker[]) {
    const frame = viewport()
    const rect = imageBounds()
    if (!rect) return null
    const entry = group[0].entry
    const { x, y } = entry.id === editedId() ? preview() ?? props.draft! : entry
    const px = rect.left + rect.width * x / 100
    const py = rect.top + rect.height * y / 100
    // Give an edge node a clickable target; don't stack offscreen nodes against the border.
    if (px < -0.01 || px > frame.width + 0.01 || py < -0.01 || py > frame.height + 0.01) return null
    const stride = markerSize + markerGap
    const columns = Math.min(group.length, Math.max(1, Math.floor((frame.width + markerGap) / stride)))
    const width = columns * stride - markerGap
    const height = Math.ceil(group.length / columns) * stride - markerGap
    return { width, left: clamp(px - width / 2, 0, Math.max(0, frame.width - width)),
      top: clamp(py - height / 2, 0, Math.max(0, frame.height - height)) }
  }

  return <View style={{ flex: 1, minWidth: 0, gap: 6, backgroundColor: '#0a0a0a' }}>
    <View style={{ ...row, paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 1, borderColor: '#262626', backgroundColor: '#111510' }}>
      <Text style={{ color: '#d7c392', fontSize: 14, flexGrow: 1 }}>{props.title}</Text>
      <Action label="−" accessibilityLabel={props.t('Zoom map out', '缩小地图', '縮小地圖', '지도 축소')}
        disabled={props.locked || !loadedImage() || camera().zoom === minZoom} onPress={() => changeZoom(-zoomStep)} />
      <Action label={`${camera().zoom}%`} accessibilityLabel={props.t('Reset map zoom', '重置地图缩放', '重設地圖縮放', '지도 확대 초기화') + ` (${camera().zoom}%)`}
        disabled={props.locked || !loadedImage() || camera().zoom === minZoom}
        onPress={() => { drag = null; endNodeDrag(); camera.set(centered) }} />
      <Action label="+" accessibilityLabel={props.t('Zoom map in', '放大地图', '放大地圖', '지도 확대')}
        disabled={props.locked || !loadedImage() || camera().zoom === maxZoom} onPress={() => changeZoom(zoomStep)} />
    </View>
    <View role="group" accessibilityLabel={props.t('Story map viewport', '剧情地图视口', '劇情地圖視窗', '스토리 지도 영역')}
      style={{ height: props.height, minHeight: 220, overflow: 'hidden', backgroundColor: '#0a0a0a' }}
      onLayout={({ bounds }) => { endNodeDrag(); viewport.set(bounds.size); camera.set(constrain(camera())) }}
      onWheel={({ delta, position }) => { if (delta.y) changeZoom(-Math.sign(delta.y) * zoomStep, position) }}>
      <View style={{ width: '100%', height: '100%' }}
        panActivation={canPan() ? {} : undefined} onStartShouldSetResponder={canPan}
        onTouchStart={event => { drag = { origin: interfacePoint(event.pageX, event.pageY), view: constrain(camera()) } }}
        onResponderGrant={() => true} onResponderMove={event => panTo(event.pageX, event.pageY)}
        onResponderRelease={event => { panTo(event.pageX, event.pageY); drag = null }} onResponderTerminate={() => { drag = null }}>
        <Image src={src()} accessibilityLabel={props.title}
          style={{ position: 'absolute', width: '100%', height: '100%', ...imageBounds(), objectFit: 'contain' }}
          onLoad={({ size }) => { decoded.set({ src: src(), ...size }); failed.set('') }}
          onError={() => { decoded.set(null); failed.set(src()) }} />
      </View>
      {groups().map(group => {
        const position = computed(() => markerPosition(group))
        const editable = () => group[0].entry.id === editedId() && !props.locked
        return <If when={position() !== null}>
          <View style={{ position: 'absolute', ...position(), flexDirection: 'row', flexWrap: 'wrap', gap: markerGap }}
            panActivation={editable() ? {} : undefined} onStartShouldSetResponder={editable}
            onTouchStart={editable() ? event => beginNodeDrag(event.pageX, event.pageY) : undefined}
            onResponderGrant={() => true} onResponderMove={event => preview.set(nodeDragPoint(event.pageX, event.pageY))}
            onResponderRelease={event => {
              const next = nodeDragPoint(event.pageX, event.pageY)
              endNodeDrag()
              if (next) props.onMove(next)
            }} onResponderTerminate={endNodeDrag}>
            {group.map(({ entry, mark }) => {
              const label = () => `${props.t('Map node', '地图节点', '地圖節點', '지도 노드')} ${mark}: ${props.nodeName(entry)}`
              return <Button accessibilityLabel={label()} tooltip={label()} selected={props.selectedId === entry.id}
                disabled={props.locked || (!!props.draft && !editable())}
                onPress={() => { if (!props.draft) props.onSelect(entry.id) }}
                style={{ width: markerSize, height: markerSize, flexShrink: 0, borderRadius: markerSize / 2,
                  borderWidth: 1, borderColor: props.selectedId === entry.id ? '#fff0b5' : '#b89a5e', alignItems: 'center', justifyContent: 'center',
                  backgroundColor: props.selectedId === entry.id ? '#d6b568' : '#151912' }}>
                <Text style={{ color: props.selectedId === entry.id ? '#211606' : '#e9d29b', fontSize: 12, fontWeight: '700' }}>{mark}</Text>
              </Button>
            })}
          </View>
        </If>
      })}
    </View>
    <If when={failed() === src()}>
      <Caption value={props.t('Could not display the embedded map.', '无法显示内嵌地图。', '無法顯示內嵌地圖。', '포함된 지도를 표시할 수 없습니다.')} />
    </If>
    <Text style={{ color: '#8a8473', fontSize: 11, paddingHorizontal: 10, paddingVertical: 5 }}>
      {props.t('Drag the map · scroll to zoom · select an area', '拖动地图 · 滚轮缩放 · 点击区域查看攻略', '拖曳地圖 · 滾輪縮放 · 點擊區域查看攻略', '지도를 드래그 · 스크롤로 확대 · 지역을 선택하세요')}
    </Text>
  </View>
}

function StoryAreaPicker(props: {
  t: Translate; areas: AreaChoice[]; match: AreaChoice | undefined; useNames: boolean; locked: boolean;
  onSelect: (id: string) => void; onToggleNames: () => void;
}) {
  const query = signal('')
  const matches = computed(() => {
    const search = query().trim().toLowerCase()
    if (!search) return props.areas
    return props.areas.filter(({ areaId, names }) => [areaId, names.chinese, names.international]
      .some(text => text.toLowerCase().includes(search)))
  })
  const names = (area: AreaChoice) => area.names.chinese + ' / ' + area.names.international
  const t = props.t
  return <>
    <View style={row}>
      <Action label={props.useNames
        ? t('Keep existing names', '保留原名称', '保留原名稱', '기존 이름 유지')
        : t('Use snapshot names', '使用快照中的双服名称', '使用快照中的雙服名稱', '스냅샷의 양쪽 서버 이름 사용')}
        disabled={props.locked || !props.match} selected={props.useNames} onPress={props.onToggleNames} />
      <If when={props.match}>
        <Caption value={(props.useNames ? t('Names to save: ', '将保存的双服名称：', '將儲存的雙服名稱：', '저장할 이름: ')
          : t('Snapshot: ', '快照名称：', '快照名稱：', '스냅샷: ')) + names(props.match!)} />
      </If>
    </View>
    <View style={row}>
      <Field label={t('Search area ID or realm name', '搜索区域 ID 或双服名称', '搜尋區域 ID 或雙服名稱', '지역 ID 또는 서버별 이름 검색')}
        value={query()} onChange={query.set} disabled={props.locked} />
      <Caption value={t('Areas: ', '候选：', '候選：', '지역: ') + matches().length} />
    </View>
    <List each={matches()} keyExtractor={(entry: AreaChoice) => entry.areaId} estimatedItemSize={40} style={{ flex: 1 }}>
      {(entry: () => AreaChoice) => <View style={{ paddingBottom: 4 }}>
        <Action label={entry().areaId + ' · ' + names(entry())} selected={props.match?.areaId === entry().areaId}
          disabled={props.locked} onPress={() => props.onSelect(entry().areaId)} />
      </View>}
    </List>
  </>
}

function StoryMapPicker(props: {
  t: Translate; maps: ChapterMap[]; mapId: string; locked: boolean; onSelect: (mapId: string) => void;
}) {
  const mapChoiceName = (entry: ChapterMap) => `${entry.title} (${entry.id})`
  const selectedMapName = computed(() => {
    const selected = props.maps.find(entry => entry.id === props.mapId)
    return selected ? mapChoiceName(selected) : props.mapId
  })
  return <>
    <Caption value={props.t('Selected map: ', '所选地图：', '所選地圖：', '선택한 지도: ') + selectedMapName()} />
    <List each={props.maps} keyExtractor={(entry: ChapterMap) => entry.id} estimatedItemSize={40} style={{ flex: 1 }}>
      {(entry: () => ChapterMap) => <View style={{ paddingBottom: 4 }}>
        <Action label={props.t('Choose map: ', '选择地图：', '選擇地圖：', '지도 선택: ') + mapChoiceName(entry())}
          selected={props.mapId === entry().id} disabled={props.locked} onPress={() => props.onSelect(entry().id)} />
      </View>}
    </List>
  </>
}

export function StoryGuidePage(props: {
  openOverlays?: () => void
  openTimer?: () => void
  t: Translate; realm: MarketRealm; locked: boolean; runFileAction: (action: () => Promise<void>) => Promise<void>;
}) {
  const { t } = props
  const editorTools = signal(false)
  const chapterSettings = signal(false)
  const statsOpen = signal(false)
  const contentSize = signal({ width: 1000, height: 600 })
  const nameRealm = signal<'chinese' | 'international'>(props.realm === 'cn' ? 'chinese' : 'international')
  effect(() => { nameRealm.set(props.realm === 'cn' ? 'chinese' : 'international') })
  const chapters = signal<Chapter[]>([])
  const areaChoices = signal<AreaChoice[]>([])
  const revision = signal('')
  const draft = signal<PositionDraft | null>(null)
  const routeDraft = signal<RouteOrderDraft | null>(null)
  const routeMembership = signal<RouteMembershipDraft | null>(null)
  const successorDraft = signal<SuccessorDraft | null>(null)
  const nodeTextDraft = signal<NodeTextDraft | null>(null)
  const titleDraft = signal<StoryTitleDraft | null>(null)
  const chapterIdDraft = signal<{ chapterId: string; value: string } | null>(null)
  const chapterAddition = signal<{ sourceChapterId: string; title: string } | null>(null)
  const mapImageDraft = signal<MapImageDraft | null>(null)
  const nodeImageDraft = signal<NodeImageDraft | null>(null)
  const listedTextDraft = signal<ListedTextDraft | null>(null)
  const stepAddition = signal<StepAddition | null>(null)
  const stepImageDraft = () => {
    const current = nodeImageDraft()
    return current?.kind === 'step' ? current : null
  }
  const draftImage = computed(() => nodeImageDraft()?.image ?? mapImageDraft()?.image)
  const mapAddition = computed(() => {
    const current = mapImageDraft()
    return current?.mapId === null ? current : null
  })
  const imagePreviewSize = signal<{ width: number; height: number } | null>(null)
  const mapBrowserOpen = signal(false)
  const mapDeletion = signal<{ chapterId: string; map: ChapterMap } | null>(null)
  const listedDeletion = signal<{ chapterId: string; nodeId: string; kind: ListedImageKind; index: number; label: string } | null>(null)
  const chapterDeletion = signal<{ id: string; title: string } | null>(null)
  const nodeNamesDraft = signal<NodeNamesDraft | null>(null)
  const sideNodeDraft = signal<SideNodeDraft | null>(null)
  const nodeDeletion = signal<(SideNodeTarget & { mainRoute: boolean }) | null>(null)
  const sideNodeCopy = signal<SideNodeTarget | null>(null)
  const selection = signal<{ chapterId: string; nodeId: string; mapId?: string }>({ chapterId: '', nodeId: '' })
  const areaQuery = signal('')
  const position = signal<StoryPosition>({ revision: -1, areaId: null })
  const following = signal(true)
  const logStatus = signal('unconfigured')
  const loading = signal(true)
  const confirming = signal(false)
  const notice = signal('')
  const mapImage = signal<{ title: string; image: string } | null>(null)
  const mapLoading = signal(false)
  const mapError = signal('')
  const nodeCover = signal<string | null>(null)
  const nodeCoverSize = signal<{ width: number; height: number } | null>(null)
  const nodeCoverError = signal(false)
  const listedImageView = signal<{ kind: ListedImageKind; index: number; image?: string; failed?: boolean } | null>(null)
  const listedImageSize = signal<{ width: number; height: number } | null>(null)
  const locked = () => props.locked || loading()
  const detailEditorOpen = computed(() => routeDraft() !== null || successorDraft() !== null
    || nodeTextDraft() !== null || titleDraft() !== null || chapterIdDraft() !== null || chapterAddition() !== null || mapImageDraft() !== null
    || mapBrowserOpen() || nodeImageDraft() !== null || listedTextDraft() !== null || stepAddition() !== null
    || nodeNamesDraft() !== null || sideNodeDraft() !== null)
  const editing = computed(() => draft() !== null || routeMembership() !== null
    || nodeDeletion() !== null || mapDeletion() !== null || listedDeletion() !== null
    || chapterDeletion() !== null || sideNodeCopy() !== null || detailEditorOpen())
  let disposed = false
  cleanup(() => { disposed = true })

  const chapter = computed(() => chapters().find(entry => entry.id === selection().chapterId))
  const chapterId = computed(() => chapter()?.id)
  const nodes = computed(() => {
    const selected = chapter()
    if (!selected) return []
    const main = new Map(selected.flowOrder.map((id, index) => [id, index]))
    return selected.nodes.slice().sort((a, b) => (main.get(a.id) ?? main.size) - (main.get(b.id) ?? main.size))
  })
  const routeNodes = computed(() => filterStoryNodes(nodes(), nameRealm(), areaQuery()))
  const node = computed(() => nodes().find(entry => entry.id === selection().nodeId))
  const steps = computed(() => (node()?.steps ?? []).map((step, index) => ({
    step, index, label: step.title ? `${index + 1}. ${step.title}` : String(index + 1),
  })))
  const guideImages = computed(() => (node()?.guideImages ?? []).map((image, index) => ({
    ...image, index, label: image.caption ? `${index + 1}. ${image.caption}` : String(index + 1),
  })))
  const guideImageTarget = computed(() => {
    const current = nodeImageDraft()
    return current?.kind === 'guide' && current.index !== null ? guideImages()[current.index] : undefined
  })
  const addingGuideImage = computed(() => {
    const current = nodeImageDraft()
    return current?.kind === 'guide' && current.index === null
  })
  const coveredNodeId = computed(() => {
    const selected = node()
    return selected?.hasCoverImage === true ? selected.id : undefined
  })
  const onMainRoute = computed(() => chapter()?.flowOrder.includes(selection().nodeId) ?? false)
  const membershipCopy = computed(() => {
    const change = routeMembership()
    if (!change) return null
    const { nodeName: name } = change
    return change.kind === 'add' ? {
      prompt: t(
        `Add ${name} after ${change.lastName} as the last stop?`,
        `将「${name}」接在「${change.lastName}」之后作为主线末站？`,
        `將「${name}」接在「${change.lastName}」之後作為主線末站？`,
        `${name}을(를) ${change.lastName} 뒤에 마지막 지점으로 추가할까요?`,
      ),
      confirm: t('Confirm add to main route', '确认加入主线', '確認加入主線', '주 경로에 추가 확인'),
      cancel: t('Cancel adding node', '取消加入主线', '取消加入主線', '노드 추가 취소'),
      saved: t('Node added to the main route.', '节点已加入主线。', '節點已加入主線。', '노드를 주 경로에 추가했습니다.'),
      failed: t('Could not add the node to the main route: ', '无法将节点加入主线：', '無法將節點加入主線：', '노드를 주 경로에 추가할 수 없습니다: '),
    } : {
      prompt: t(
        `Remove ${name} from the main route and keep it as a side node?`,
        `将「${name}」移出主线并保留为支线节点？`,
        `將「${name}」移出主線並保留為支線節點？`,
        `${name}을(를) 주 경로에서 빼고 분기 노드로 유지할까요?`,
      ),
      confirm: t('Confirm remove from main route', '确认移出主线', '確認移出主線', '주 경로에서 빼기 확인'),
      cancel: t('Cancel removing node', '取消移出主线', '取消移出主線', '노드 빼기 취소'),
      saved: t('Node kept as a side node.', '节点已移出主线并保留为支线。', '節點已移出主線並保留為支線。', '노드를 분기 노드로 유지했습니다.'),
      failed: t('Could not remove the node from the main route: ', '无法将节点移出主线：', '無法將節點移出主線：', '노드를 주 경로에서 뺄 수 없습니다: '),
    }
  })
  const positionChanged = () => !!draft() && (draft()!.x !== node()?.x || draft()!.y !== node()?.y)
  const map = computed(() => {
    const mapId = selection().mapId ?? node()?.mapId
    return chapter()?.maps.find(entry => entry.id === mapId)
  })
  const mapNodes = computed(() => nodes().filter(entry => entry.mapId === map()?.id))
  const deletableMap = computed(() => {
    const current = chapter()
    const target = map()
    if (!current || !target || current.maps.length < 2 || mapNodes().length) return null
    return { chapterId: current.id, map: target }
  })
  const currentArea = computed(() => findStoryArea(chapters(), position().areaId ?? ''))
  const nodeName = (entry: StoryNode) => storyNodeName(entry, nameRealm())
  const successorChoices = computed(() => nodes().filter(entry => entry.id !== successorDraft()?.nodeId))
  const successorChanged = () => successorDraft()?.original !== successorDraft()?.next
  function successorName(id: string | null) {
    if (id === null) return t('None', '无', '無', '없음')
    const entry = nodes().find(node => node.id === id)
    return entry ? nodeName(entry) : id
  }
  let mapRequest = 0
  let coverRequest = 0
  let listedImageRequest = 0
  let routeList: ViewRef | undefined

  function selectNode(chapterId: string, nodeId: string) {
    chapterSettings.set(false)
    const current = untracked(selection)
    if (chapterId === current.chapterId && nodeId === current.nodeId && current.mapId === undefined) return
    if (chapterId !== current.chapterId) areaQuery.set('')
    closeListedImage()
    selection.set({ chapterId, nodeId })
  }

  function revealRouteNode(id: string, fallbackToFirst = false) {
    const visible = routeNodes()
    const index = visible.findIndex(entry => entry.id === id)
    if (index >= 0 || (fallbackToFirst && visible.length > 0)) {
      routeList?.scrollToIndex({ index: Math.max(0, index), viewPosition: 0.5, animated: false })
    }
  }

  function changeAreaQuery(value: string) {
    areaQuery.set(value)
    revealRouteNode(selection().nodeId, true)
  }

  function viewMap(chapterId: string, mapId: string) {
    if (!editorTools()) following.set(false)
    chapterSettings.set(editorTools())
    closeListedImage()
    selection.set({ chapterId, nodeId: '', mapId })
  }

  function browseToMap(mapId: string) {
    const current = chapter()
    if (!current || !mapBrowserOpen() || locked() || !current.maps.some(entry => entry.id === mapId)) return
    viewMap(current.id, mapId)
    mapBrowserOpen.set(false)
  }

  function selectMapNode(id: string) {
    if (locked() || confirming() || editing() || !nodes().some(entry => entry.id === id)) return
    selectNode(selection().chapterId, id)
    revealRouteNode(id)
  }

  function showLibrary({ chapters: entries, revision: version, areas }: StoryCatalog, preserveSelection = false) {
    const viewed = untracked(selection)
    const nextChapter = (preserveSelection && entries.find(entry => entry.id === viewed.chapterId)) || entries[0]
    const nextNode = nextChapter.nodes.find(entry => entry.id === viewed.nodeId && preserveSelection)
      ?? nextChapter.nodes.find(entry => entry.id === nextChapter.flowOrder[0]) ?? nextChapter.nodes[0]
    const nextMap = preserveSelection && !viewed.nodeId && nextChapter.maps.some(entry => entry.id === viewed.mapId)
      ? viewed.mapId : undefined
    batch(() => {
      areaChoices.set(areas)
      revision.set(version)
      areaQuery.set('')
      closeListedImage()
      chapters.set(entries)
      selection.set(nextMap ? { chapterId: nextChapter.id, nodeId: '', mapId: nextMap }
        : { chapterId: nextChapter.id, nodeId: nextNode.id })
    })
    // An unchanged ID can still refer to a replaced image in the newly read library.
    loadMapImage(chapterId(), map())
    loadNodeCover(chapterId(), coveredNodeId())
  }

  function receivePosition(update: StoryPosition) {
    if (!disposed && update.revision > position().revision) position.set(update)
  }
  cleanup(host.on('storyGuide.position', value => receivePosition(value as StoryPosition)))
  void host.call('storyGuide.position').then(value => receivePosition(value as StoryPosition)).catch(() => {})
  if (!__SUPERPOE_NSH_WINDOWS__) {
    let receivedStatus = false
    cleanup(host.on('storyGuide.logStatus', value => {
      receivedStatus = true
      logStatus.set(value as string)
    }))
    void host.call('storyGuide.logStatus').then(value => {
      if (!disposed && !receivedStatus) logStatus.set(value as string)
    }).catch(() => {})
  }

  effect(() => {
    const current = currentArea()
    if (following() && !editorTools() && !editing() && current) selectNode(current.chapter.id, current.node.id)
  })

  function loadMapImage(selectedChapter: string | undefined, selectedMap: ChapterMap | undefined) {
    const request = ++mapRequest
    mapImage.set(null)
    mapError.set('')
    mapLoading.set(Boolean(selectedChapter && selectedMap))
    if (!selectedChapter || !selectedMap) return
    const current = () => !disposed && request === mapRequest
    void host.call('storyGuide.map', { chapterId: selectedChapter, mapId: selectedMap.id })
      .then(image => { if (current()) mapImage.set({ title: selectedMap.title, image: image as string }) })
      .catch(error => { if (current()) mapError.set(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (current()) mapLoading.set(false) })
  }
  effect(() => { loadMapImage(chapterId(), map()) })

  function loadNodeCover(selectedChapter: string | undefined, selectedNode: string | undefined) {
    const request = ++coverRequest
    nodeCover.set(null)
    nodeCoverSize.set(null)
    nodeCoverError.set(false)
    if (!selectedChapter || !selectedNode) return
    const current = () => !disposed && request === coverRequest
    void host.call('storyGuide.nodeCover', { chapterId: selectedChapter, nodeId: selectedNode })
      .then(value => {
        if (!current()) return
        if (typeof value === 'string') nodeCover.set(value.replace(/^data:image\/[a-z]+;base64,/i, prefix => prefix.toLowerCase()))
      })
      .catch(() => { if (current()) nodeCoverError.set(true) })
  }
  effect(() => { loadNodeCover(chapterId(), coveredNodeId()) })

  function closeListedImage() {
    ++listedImageRequest
    listedImageSize.set(null)
    listedImageView.set(null)
  }

  function loadListedImage(chapterId: string, nodeId: string, kind: ListedImageKind, index: number) {
    const request = ++listedImageRequest
    listedImageSize.set(null)
    const view = { kind, index }
    listedImageView.set(view)
    const current = () => !disposed && request === listedImageRequest
    const result = kind === 'step'
      ? host.call('storyGuide.stepImage', { chapterId, nodeId, stepIndex: index })
      : host.call('storyGuide.guideImage', { chapterId, nodeId, imageIndex: index })
    void result
      .then(value => {
        if (!current()) return
        if (typeof value === 'string') listedImageView.set({ ...view, image: value.replace(/^data:image\/[a-z]+;base64,/i, prefix => prefix.toLowerCase()) })
        else listedImageView.set({ ...view, failed: true })
      })
      .catch(() => { if (current()) listedImageView.set({ ...view, failed: true }) })
  }

  function isListedImageOpen(kind: ListedImageKind, index: number) {
    const current = listedImageView()
    return current?.kind === kind && current.index === index
  }

  function toggleListedImage(kind: ListedImageKind, index: number) {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || confirming() || editing()) return
    if (isListedImageOpen(kind, index)) closeListedImage()
    else loadListedImage(current, selected.id, kind, index)
  }

  function renderListedImage(kind: ListedImageKind, index: number, label: string, sizeLabel: string, caption?: string) {
    return <If when={isListedImageOpen(kind, index)}>
      <If when={listedImageView()?.image}>
        <Image src={listedImageView()!.image!} accessibilityLabel={label}
          style={{ width: '100%', height: 132, objectFit: 'contain' }}
          onLoad={({ size }) => { if (isListedImageOpen(kind, index)) listedImageSize.set(size) }}
          onError={() => {
            if (!isListedImageOpen(kind, index)) return
            listedImageSize.set(null)
            listedImageView.set({ kind, index, failed: true })
          }} />
        <If when={listedImageSize()}>
          <Caption value={`${sizeLabel}${listedImageSize()!.width} × ${listedImageSize()!.height}`} />
          <If when={caption}><Caption value={caption!} /></If>
        </If>
      </If>
      <If when={listedImageView()?.failed}>
        <Caption value={t('Could not display the image.', '无法显示图片。', '無法顯示圖片。', '이미지를 표시할 수 없습니다.')} />
      </If>
    </If>
  }

  async function loadLibrary(reload = false) {
    if (reload && (loading() || props.locked || confirming() || editing())) return
    if (reload) {
      loading.set(true)
      notice.set('')
    }
    try {
      const entries = await host.call('storyGuide.read') as StoryCatalog
      if (!disposed) {
        showLibrary(entries, reload)
        if (reload) {
          const count = entries.chapters.reduce((total, entry) => total + entry.nodes.length, 0)
          notice.set(t(`Reloaded ${entries.chapters.length} chapters and ${count} areas.`,
            `已重新加载 ${entries.chapters.length} 个章节，${count} 个区域。`,
            `已重新載入 ${entries.chapters.length} 個章節，${count} 個區域。`,
            `${entries.chapters.length}개 장과 ${count}개 지역을 다시 불러왔습니다.`))
        }
      }
    } catch (error) {
      if (!disposed) notice.set((reload
        ? t('Reload failed; current content was retained: ', '重新加载失败，已保留当前内容：', '重新載入失敗，已保留目前內容：', '다시 불러오지 못해 현재 내용을 유지했습니다: ')
        : t('Could not read the story library: ', '读取剧情资源库失败：', '讀取劇情資源庫失敗：', '스토리 자료를 읽을 수 없습니다: '))
        + (error instanceof Error ? error.message : String(error)))
    } finally {
      if (!disposed) loading.set(false)
    }
  }
  void loadLibrary()

  function importLibrary() {
    confirming.set(false)
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const entries = await host.call('storyGuide.import', null, { timeout: 0 }) as StoryCatalog | null
        if (disposed || !entries) return
        showLibrary(entries)
        editorTools.set(true)
        statsOpen.set(false)
        chapterSettings.set(true)
        notice.set(t('Story library imported.', '剧情资源库已导入。', '劇情資源庫已匯入。', '스토리 자료를 가져왔습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Story import failed: ', '导入剧情资源库失败：', '匯入劇情資源庫失敗：', '스토리 자료 가져오기 실패: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function exportLibrary() {
    const version = revision()
    if (!version || locked() || confirming() || editing()) return
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const exported = await host.call('storyGuide.export', { revision: version }, { timeout: 0 })
        if (!disposed && exported) notice.set(t('Story library exported.', '剧情资源库已导出。', '劇情資源庫已匯出。', '스토리 자료를 내보냈습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Story export failed: ', '导出剧情资源失败：', '匯出劇情資源失敗：', '스토리 자료 내보내기 실패: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const titleChanged = () => {
    const current = titleDraft()
    return !!current && current.title !== current.original
  }
  const titleCopy = computed(() => titleDraft()?.mapId === null ? {
    field: t('Chapter title', '章节标题', '章節標題', '장 제목'),
    save: t('Save chapter title', '保存章节标题', '儲存章節標題', '장 제목 저장'),
    cancel: t('Cancel chapter rename', '取消章节重命名', '取消章節重新命名', '장 이름 바꾸기 취소'),
    saved: t('Chapter title saved.', '章节标题已保存。', '章節標題已儲存。', '장 제목을 저장했습니다.'),
    failed: t('Could not rename the chapter: ', '无法重命名章节：', '無法重新命名章節：', '장 이름을 바꿀 수 없습니다: '),
  } : {
    field: t('Map title', '地图标题', '地圖標題', '지도 제목'),
    save: t('Save map title', '保存地图标题', '儲存地圖標題', '지도 제목 저장'),
    cancel: t('Cancel map rename', '取消地图重命名', '取消地圖重新命名', '지도 이름 바꾸기 취소'),
    saved: t('Map title saved.', '地图标题已保存。', '地圖標題已儲存。', '지도 제목을 저장했습니다.'),
    failed: t('Could not rename the map: ', '无法重命名地图：', '無法重新命名地圖：', '지도 이름을 바꿀 수 없습니다: '),
  })

  function startChapterRename() {
    const current = chapter()
    if (!current || locked() || confirming() || editing()) return
    notice.set('')
    titleDraft.set({ chapterId: current.id, mapId: null, original: current.title, title: current.title })
  }

  function chooseMapToRename(mapId: string) {
    const current = chapter()
    const target = current?.maps.find(entry => entry.id === mapId)
    if (!current || !target || locked() || titleChanged()) return
    notice.set('')
    titleDraft.set({ chapterId: current.id, mapId, original: target.title, title: target.title })
  }

  function changeTitle(title: string) {
    const current = titleDraft()
    if (current && !locked()) titleDraft.set({ ...current, title })
  }

  function saveTitle() {
    const current = titleDraft()
    if (!current || !current.title.trim() || !titleChanged() || locked()) return
    const { chapterId, mapId, title } = current
    const copy = titleCopy()
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const args = { revision: revision(), chapterId, title }
        const version = (mapId === null
          ? await host.call('storyGuide.saveChapterTitle', args, { timeout: 0 })
          : await host.call('storyGuide.saveMapTitle', { ...args, mapId }, { timeout: 0 })) as string
        if (disposed) return
        revision.set(version)
        chapters.set(chapters().map(entry => {
          if (entry.id !== chapterId) return entry
          if (mapId === null) return { ...entry, title }
          return { ...entry, maps: entry.maps.map(item => item.id === mapId ? { ...item, title } : item) }
        }))
        titleDraft.set(null)
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const proposedChapterId = computed(() => chapterIdDraft()?.value.trim() ?? '')
  const chapterIdError = computed(() => {
    const edit = chapterIdDraft()
    if (!edit) return ''
    const id = proposedChapterId()
    if (!isValidStoryChapterId(id)) return t('Use only letters, digits, underscores, and hyphens for the chapter ID.',
      '章节 ID 只能包含英文字母、数字、下划线和短横线。', '章節 ID 只能包含英文字母、數字、底線和連字號。', '장 ID에는 영문자, 숫자, 밑줄, 하이픈만 사용할 수 있습니다.')
    if (chapters().some(entry => entry.id === id && entry.id !== edit.chapterId)) {
      return t('This chapter ID is already in use.', '这个章节 ID 已被其他章节使用。', '這個章節 ID 已被其他章節使用。', '이 장 ID는 이미 다른 장에서 사용 중입니다.')
    }
    return ''
  })
  const canSaveChapterId = () => {
    const edit = chapterIdDraft()
    return !!edit && !locked() && edit.chapterId === chapterId() && proposedChapterId() !== edit.chapterId && !chapterIdError()
  }

  function startChapterIdEdit() {
    const id = chapterId()
    if (!id || locked() || confirming() || editing()) return
    notice.set('')
    chapterIdDraft.set({ chapterId: id, value: id })
  }

  function changeChapterId(value: string) {
    const edit = chapterIdDraft()
    if (edit && !locked()) chapterIdDraft.set({ ...edit, value })
  }

  function saveChapterId() {
    const edit = chapterIdDraft()
    if (!edit || !canSaveChapterId()) return
    const id = proposedChapterId()
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.saveChapterId', {
          revision: revision(), chapterId: edit.chapterId, newChapterId: id,
        }, { timeout: 0 }) as string
        if (disposed) return
        revision.set(version)
        const viewed = selection()
        batch(() => {
          chapters.set(chapters().map(entry => entry.id === edit.chapterId ? { ...entry, id } : entry))
          if (viewed.chapterId === edit.chapterId) {
            closeListedImage()
            selection.set({ ...viewed, chapterId: id })
          }
        })
        chapterIdDraft.set(null)
        notice.set(t('Chapter ID saved.', '章节 ID 已保存。', '章節 ID 已儲存。', '장 ID를 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not save the chapter ID: ', '无法保存章节 ID：', '無法儲存章節 ID：', '장 ID를 저장할 수 없습니다: ')
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startChapterAddition() {
    const current = chapter()
    if (!current?.maps.length || locked() || confirming() || editing()) return
    notice.set('')
    chapterAddition.set({ sourceChapterId: current.id, title: '' })
  }

  function changeNewChapterTitle(title: string) {
    const current = chapterAddition()
    if (current && !locked()) chapterAddition.set({ ...current, title })
  }

  function saveNewChapter() {
    const current = chapterAddition()
    if (!current?.title.trim() || locked()) return
    const { sourceChapterId, title } = current
    const mapTitle = t(`${title} map`, `${title}地图`, `${title}地圖`, `${title} 지도`)
    const nodeTitle = t('Starting area', '起始区域', '起始區域', '시작 지역')
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const added = await host.call('storyGuide.addChapter', { revision: revision(), sourceChapterId, title, mapTitle, nodeTitle },
          { timeout: 0 }) as { revision: string; chapter: Chapter }
        if (disposed) return
        revision.set(added.revision)
        following.set(false)
        chapters.set([...chapters(), added.chapter])
        selectNode(added.chapter.id, added.chapter.flowOrder[0])
        chapterSettings.set(true)
        chapterAddition.set(null)
        notice.set(t('Chapter added.', '章节已新增。', '章節已新增。', '장을 추가했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not add the chapter: ', '无法新增章节：', '無法新增章節：', '장을 추가할 수 없습니다: ')
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startChapterDeletion() {
    const current = chapter()
    if (!current || chapters().length < 2 || locked() || confirming() || editing()) return
    notice.set('')
    chapterDeletion.set({ id: current.id, title: current.title })
  }

  function confirmChapterDeletion() {
    const deletion = chapterDeletion()
    const entries = chapters()
    if (!deletion || chapterId() !== deletion.id || entries.length < 2 || locked()) return
    const index = entries.findIndex(entry => entry.id === deletion.id)
    if (index < 0) return
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.deleteChapter', { revision: revision(), chapterId: deletion.id }, { timeout: 0 }) as string
        if (disposed) return
        const remaining = entries.filter(entry => entry.id !== deletion.id)
        const adjacent = remaining[Math.max(0, index - 1)]
        revision.set(version)
        following.set(false)
        selectNode(adjacent.id, adjacent.flowOrder[0])
        chapterSettings.set(true)
        chapters.set(remaining)
        chapterDeletion.set(null)
        routeList?.scrollToIndex({ index: 0, animated: false })
        notice.set(t('Chapter deleted.', '章节已删除。', '章節已刪除。', '장을 삭제했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not delete the chapter: ', '无法删除章节：', '無法刪除章節：', '장을 삭제할 수 없습니다: ')
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startMapImageEdit() {
    const currentChapter = chapterId()
    const currentMap = map()
    if (!currentChapter || !currentMap || locked() || confirming() || editing()) return
    notice.set('')
    mapImageDraft.set({ chapterId: currentChapter, mapId: currentMap.id, image: null })
  }

  function startMapAddition() {
    const currentChapter = chapterId()
    if (!currentChapter || locked() || confirming() || editing()) return
    notice.set('')
    mapImageDraft.set({ chapterId: currentChapter, mapId: null, title: '', image: null })
  }

  function changeNewMapTitle(title: string) {
    const current = mapImageDraft()
    if (current?.mapId === null && !locked()) mapImageDraft.set({ ...current, title })
  }

  function chooseMapForImage(mapId: string) {
    const current = mapImageDraft()
    if (!current || current.mapId === null || current.image || locked() || !chapter()?.maps.some(entry => entry.id === mapId)) return
    mapImageDraft.set({ ...current, mapId })
  }

  function chooseStoryImage() {
    const nodeEdit = nodeImageDraft()
    const mapEdit = mapImageDraft()
    if ((!nodeEdit && !mapEdit) || locked()) return
    void props.runFileAction(async () => {
      try {
        const image = await host.call('storyGuide.pickImage', null, { timeout: 0 }) as string | null
        if (disposed || !image || image === (nodeEdit ?? mapEdit)?.image) return
        notice.set('')
        imagePreviewSize.set(null)
        if (nodeEdit) nodeImageDraft.set({ ...nodeEdit, image })
        else if (mapEdit) mapImageDraft.set({ ...mapEdit, image })
      } catch (error) {
        if (!disposed) notice.set((nodeEdit
          ? nodeImageCopy().readFailed
          : t('Could not read the map image: ', '无法读取地图图片：', '無法讀取地圖圖片：', '지도 이미지를 읽을 수 없습니다: '))
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function closeMapImageEditor() {
    mapImageDraft.set(null)
    imagePreviewSize.set(null)
    notice.set('')
  }

  function canSaveMapImage() {
    const current = mapImageDraft()
    return !!current?.image && !!imagePreviewSize() && !locked() && (current.mapId !== null || !!current.title.trim())
  }

  function saveMapImage() {
    const current = mapImageDraft()
    if (!current || !canSaveMapImage()) return
    void props.runFileAction(async () => {
      notice.set('')
      try {
        if (current.mapId === null) {
          const { chapterId, title, image } = current
          const added = await host.call('storyGuide.addMap', { revision: revision(), chapterId, title, image }, { timeout: 0 }) as { revision: string; map: ChapterMap }
          if (disposed) return
          revision.set(added.revision)
          chapters.set(chapters().map(entry => entry.id === chapterId ? { ...entry, maps: [...entry.maps, added.map] } : entry))
          viewMap(chapterId, added.map.id)
          closeMapImageEditor()
          notice.set(t('Map added.', '地图已新增。', '地圖已新增。', '지도를 추가했습니다.'))
          return
        }
        const version = await host.call('storyGuide.saveMapImage', { revision: revision(), ...current }, { timeout: 0 }) as string
        if (disposed) return
        revision.set(version)
        const selected = map()
        if (chapterId() === current.chapterId && selected?.id === current.mapId) loadMapImage(current.chapterId, selected)
        closeMapImageEditor()
        notice.set(t('Map image saved.', '地图图片已保存。', '地圖圖片已儲存。', '지도 이미지를 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set((current.mapId === null
          ? t('Could not add the map: ', '无法新增地图：', '無法新增地圖：', '지도를 추가할 수 없습니다: ')
          : t('Could not replace the map image: ', '无法替换地图图片：', '無法替換地圖圖片：', '지도 이미지를 바꿀 수 없습니다: '))
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startCoverEdit() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    notice.set('')
    nodeImageDraft.set({ chapterId: current, nodeId: selected.id, kind: 'cover' })
  }

  function startStepImageEdit() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected?.steps?.length || locked() || editing() || confirming()) return
    notice.set('')
    const open = listedImageView()
    nodeImageDraft.set({ chapterId: current, nodeId: selected.id, kind: 'step', index: open?.kind === 'step' ? open.index : 0 })
  }

  function chooseStepForImage(index: number) {
    const current = stepImageDraft()
    if (!current || current.image !== undefined || locked() || !node()?.steps?.[index]) return
    nodeImageDraft.set({ ...current, index })
  }

  function startGuideImageEdit(index: number | null) {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    if (index !== null && !selected.guideImages?.[index]) return
    notice.set('')
    nodeImageDraft.set({ chapterId: current, nodeId: selected.id, kind: 'guide', index })
  }

  function hasEditedNodeImage() {
    const step = stepImageDraft()
    return step ? node()?.steps?.[step.index]?.hasImage === true : !!coveredNodeId()
  }

  const nodeImageCopy = computed(() => nodeImageDraft()?.kind === 'guide' ? {
    choose: t('Choose guide image…', '选择攻略图片…', '選擇攻略圖片…', '공략 이미지 선택…'),
    save: t('Save guide image', '保存攻略图片', '儲存攻略圖片', '공략 이미지 저장'),
    cancel: addingGuideImage()
      ? t('Cancel guide image addition', '取消添加攻略图片', '取消新增攻略圖片', '공략 이미지 추가 취소')
      : t('Cancel guide image replacement', '取消替换攻略图片', '取消替換攻略圖片', '공략 이미지 교체 취소'),
    preview: t('Guide image preview', '攻略图片预览', '攻略圖片預覽', '공략 이미지 미리 보기'),
    readFailed: t('Could not read the guide image: ', '无法读取攻略图片：', '無法讀取攻略圖片：', '공략 이미지를 읽을 수 없습니다: '),
    saved: t('Guide image saved.', '攻略图片已保存。', '攻略圖片已儲存。', '공략 이미지를 저장했습니다.'),
    saveFailed: t('Could not save the guide image: ', '无法保存攻略图片：', '無法儲存攻略圖片：', '공략 이미지를 저장할 수 없습니다: '),
  } : stepImageDraft() ? {
    choose: t('Choose step image…', '选择步骤图片…', '選擇步驟圖片…', '단계 이미지 선택…'),
    clear: t('Clear step image', '清除步骤图片', '清除步驟圖片', '단계 이미지 지우기'),
    save: t('Save step image', '保存步骤图片', '儲存步驟圖片', '단계 이미지 저장'),
    cancel: t('Cancel step image edit', '取消步骤图片编辑', '取消步驟圖片編輯', '단계 이미지 편집 취소'),
    cleared: t('The step image will be cleared on save.', '保存后将清除步骤图片。', '儲存後將清除步驟圖片。', '저장 시 단계 이미지가 지워집니다.'),
    preview: t('Step image preview', '步骤图片预览', '步驟圖片預覽', '단계 이미지 미리 보기'),
    readFailed: t('Could not read the step image: ', '无法读取步骤图片：', '無法讀取步驟圖片：', '단계 이미지를 읽을 수 없습니다: '),
    saved: t('Step image saved.', '步骤图片已保存。', '步驟圖片已儲存。', '단계 이미지를 저장했습니다.'),
    saveFailed: t('Could not save the step image: ', '无法保存步骤图片：', '無法儲存步驟圖片：', '단계 이미지를 저장할 수 없습니다: '),
  } : {
    choose: t('Choose cover image…', '选择封面图片…', '選擇封面圖片…', '표지 이미지 선택…'),
    clear: t('Clear cover', '清除封面', '清除封面', '표지 지우기'),
    save: t('Save node cover', '保存节点封面', '儲存節點封面', '노드 표지 저장'),
    cancel: t('Cancel cover edit', '取消封面编辑', '取消封面編輯', '표지 편집 취소'),
    cleared: t('The cover will be cleared on save.', '保存后将清除封面。', '儲存後將清除封面。', '저장 시 표지가 지워집니다.'),
    preview: t('Cover image preview', '封面图片预览', '封面圖片預覽', '표지 이미지 미리 보기'),
    readFailed: t('Could not read the cover image: ', '无法读取封面图片：', '無法讀取封面圖片：', '표지 이미지를 읽을 수 없습니다: '),
    saved: t('Node cover saved.', '节点封面已保存。', '節點封面已儲存。', '노드 표지를 저장했습니다.'),
    saveFailed: t('Could not save the node cover: ', '无法保存节点封面：', '無法儲存節點封面：', '노드 표지를 저장할 수 없습니다: '),
  })

  function clearNodeImageDraft() {
    const current = nodeImageDraft()
    if (!current || current.kind === 'guide' || !hasEditedNodeImage() || locked()) return
    nodeImageDraft.set({ ...current, image: null })
    imagePreviewSize.set(null)
    notice.set('')
  }

  function closeNodeImageEditor() {
    nodeImageDraft.set(null)
    imagePreviewSize.set(null)
    notice.set('')
  }

  function canSaveNodeImage() {
    const current = nodeImageDraft()
    return !locked() && (current?.image === null ? current.kind !== 'guide' : !!current?.image && !!imagePreviewSize())
  }

  function saveNodeImage() {
    const current = nodeImageDraft()
    if (!current || current.image === undefined || !canSaveNodeImage()) return
    const { chapterId, nodeId, image } = current
    const copy = nodeImageCopy()
    const hadCover = coveredNodeId() === nodeId
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const target = { revision: revision(), chapterId, nodeId }
        if (current.kind === 'cover') {
          const version = await host.call('storyGuide.saveNodeCover', { ...target, image }, { timeout: 0 }) as string
          if (disposed) return
          applyNodeEdit(chapterId, nodeId, version, item => ({ ...item, hasCoverImage: image !== null }))
          if (hadCover && image) loadNodeCover(chapterId, nodeId)
        } else if (current.kind === 'guide') {
          if (!image) return
          const imageIndex = current.index
          if (imageIndex === null) {
            const added = await host.call('storyGuide.addGuideImage', { ...target, image }, { timeout: 0 }) as { revision: string; imageIndex: number }
            if (disposed) return
            applyNodeEdit(chapterId, nodeId, added.revision, item => ({ ...item, guideImages: [...item.guideImages ?? [], { hasImage: true }] }))
            loadListedImage(chapterId, nodeId, 'guide', added.imageIndex)
          } else {
            const version = await host.call('storyGuide.replaceGuideImage', { ...target, imageIndex, image }, { timeout: 0 }) as string
            if (disposed) return
            applyNodeEdit(chapterId, nodeId, version, item => ({ ...item, guideImages: item.guideImages?.map((entry, index) =>
              index === imageIndex ? { ...entry, hasImage: true } : entry) }))
            loadListedImage(chapterId, nodeId, 'guide', imageIndex)
          }
        } else {
          const stepIndex = current.index
          const version = await host.call('storyGuide.saveStepImage', { ...target, stepIndex, image: image ?? '' }, { timeout: 0 }) as string
          if (disposed) return
          applyNodeEdit(chapterId, nodeId, version, item => ({ ...item, steps: item.steps?.map((step, index) =>
            index === stepIndex ? { ...step, hasImage: image !== null } : step) }))
          if (image) loadListedImage(chapterId, nodeId, 'step', stepIndex)
          else if (isListedImageOpen('step', stepIndex)) closeListedImage()
        }
        closeNodeImageEditor()
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.saveFailed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startStepAddition() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    notice.set('')
    stepAddition.set({ chapterId: current, nodeId: selected.id, title: t('New step', '新步骤', '新步驟', '새 단계'), body: '' })
  }

  function changeStepAddition(field: 'title' | 'body', value: string) {
    const current = stepAddition()
    if (current && !locked()) stepAddition.set({ ...current, [field]: value })
  }

  function saveStepAddition() {
    const current = stepAddition()
    if (!current || locked()) return
    const { chapterId, nodeId, title, body } = current
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.addStep', { revision: revision(), chapterId, nodeId, title, body }, { timeout: 0 }) as string
        if (disposed) return
        applyNodeEdit(chapterId, nodeId, version, item => ({ ...item, steps: [...item.steps ?? [], { title, body }] }))
        stepAddition.set(null)
        notice.set(t('Guide step added.', '攻略步骤已添加。', '攻略步驟已新增。', '공략 단계를 추가했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not add the guide step: ', '无法添加攻略步骤：', '無法新增攻略步驟：', '공략 단계를 추가할 수 없습니다: ')
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const listedTextCopy = computed(() => {
    switch (listedTextDraft()?.field) {
      case 'title': return {
        target: t('Editing step: ', '正在编辑攻略步骤：', '正在編輯攻略步驟：', '편집할 공략 단계: '),
        field: t('Step title', '步骤标题', '步驟標題', '단계 제목'),
        save: t('Save step title', '保存步骤标题', '儲存步驟標題', '단계 제목 저장'),
        cancel: t('Cancel step title edit', '取消编辑步骤标题', '取消編輯步驟標題', '단계 제목 편집 취소'),
        saved: t('Step title saved.', '步骤标题已保存。', '步驟標題已儲存。', '단계 제목을 저장했습니다.'),
        failed: t('Could not save the step title: ', '无法保存步骤标题：', '無法儲存步驟標題：', '단계 제목을 저장할 수 없습니다: '),
        command: 'storyGuide.saveStepTitle', multiline: false,
      }
      case 'body': return {
        target: t('Editing step body: ', '正在编辑步骤正文：', '正在編輯步驟正文：', '본문을 편집할 단계: '),
        field: t('Step body', '步骤正文', '步驟正文', '단계 본문'),
        save: t('Save step body', '保存步骤正文', '儲存步驟正文', '단계 본문 저장'),
        cancel: t('Cancel step body edit', '取消编辑步骤正文', '取消編輯步驟正文', '단계 본문 편집 취소'),
        saved: t('Step body saved.', '步骤正文已保存。', '步驟正文已儲存。', '단계 본문을 저장했습니다.'),
        failed: t('Could not save the step body: ', '无法保存步骤正文：', '無法儲存步驟正文：', '단계 본문을 저장할 수 없습니다: '),
        command: 'storyGuide.saveStepBody', multiline: true,
      }
      default: return {
        target: t('Editing guide image: ', '正在编辑攻略图片：', '正在編輯攻略圖片：', '편집할 공략 이미지: '),
        field: t('Image caption', '图片说明', '圖片說明', '이미지 설명'),
        save: t('Save image caption', '保存图片说明', '儲存圖片說明', '이미지 설명 저장'),
        cancel: t('Cancel image caption edit', '取消编辑图片说明', '取消編輯圖片說明', '이미지 설명 편집 취소'),
        saved: t('Image caption saved.', '图片说明已保存。', '圖片說明已儲存。', '이미지 설명을 저장했습니다.'),
        failed: t('Could not save the image caption: ', '无法保存图片说明：', '無法儲存圖片說明：', '이미지 설명을 저장할 수 없습니다: '),
        command: 'storyGuide.saveGuideImageCaption', multiline: true, minHeight: 72,
      }
    }
  })

  function startListedTextEdit(field: ListedTextField, index: number) {
    const current = chapterId()
    const selected = node()
    const step = field === 'caption' ? undefined : steps()[index]
    const image = field === 'caption' ? guideImages()[index] : undefined
    const item = step ?? image
    if (!current || !selected || !item || locked() || editing() || confirming()) return
    notice.set('')
    const original = (field === 'caption' ? image?.caption : step?.step[field]) ?? ''
    listedTextDraft.set({ chapterId: current, nodeId: selected.id, field, index, label: item.label, original, value: original })
  }

  function changeListedText(value: string) {
    const current = listedTextDraft()
    if (current && !locked()) listedTextDraft.set({ ...current, value })
  }

  function saveListedText() {
    const current = listedTextDraft()
    if (!current || current.value === current.original || locked()) return
    const { chapterId, nodeId, field, index, value } = current
    const copy = listedTextCopy()
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const edit = field === 'caption' ? { imageIndex: index, caption: value } : { stepIndex: index, [field]: value }
        const version = await host.call(copy.command, { revision: revision(), chapterId, nodeId, ...edit }, { timeout: 0 }) as string
        if (disposed) return
        applyNodeEdit(chapterId, nodeId, version, item => field === 'caption'
          ? { ...item, guideImages: item.guideImages?.map((entry, position) => position === index ? { ...entry, caption: value } : entry) }
          : { ...item, steps: item.steps?.map((entry, position) => position === index ? { ...entry, [field]: value } : entry) })
        listedTextDraft.set(null)
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const listedDeletionCopy = computed(() => {
    const deletion = listedDeletion()
    if (!deletion) return null
    const { label, kind } = deletion
    return kind === 'step' ? {
      command: 'storyGuide.deleteStep',
      prompt: t(`Delete guide step ${label}?`, `删除攻略步骤「${label}」？`, `刪除攻略步驟「${label}」？`, `공략 단계 ${label}을 삭제할까요?`),
      confirm: t('Confirm guide step deletion', '确认删除攻略步骤', '確認刪除攻略步驟', '공략 단계 삭제 확인'),
      cancel: t('Cancel guide step deletion', '取消删除攻略步骤', '取消刪除攻略步驟', '공략 단계 삭제 취소'),
      saved: t('Guide step deleted.', '攻略步骤已删除。', '攻略步驟已刪除。', '공략 단계를 삭제했습니다.'),
      failed: t('Could not delete the guide step: ', '无法删除攻略步骤：', '無法刪除攻略步驟：', '공략 단계를 삭제할 수 없습니다: '),
    } : {
      command: 'storyGuide.deleteGuideImage',
      prompt: t(`Delete guide image ${label}?`, `删除攻略图片「${label}」？`, `刪除攻略圖片「${label}」？`, `공략 이미지 ${label}을 삭제할까요?`),
      confirm: t('Confirm guide image deletion', '确认删除攻略图片', '確認刪除攻略圖片', '공략 이미지 삭제 확인'),
      cancel: t('Cancel guide image deletion', '取消删除攻略图片', '取消刪除攻略圖片', '공략 이미지 삭제 취소'),
      saved: t('Guide image deleted.', '攻略图片已删除。', '攻略圖片已刪除。', '공략 이미지를 삭제했습니다.'),
      failed: t('Could not delete the guide image: ', '无法删除攻略图片：', '無法刪除攻略圖片：', '공략 이미지를 삭제할 수 없습니다: '),
    }
  })

  function startListedDeletion(kind: ListedImageKind, index: number) {
    const current = chapterId()
    const selected = node()
    const item = kind === 'step' ? steps()[index] : guideImages()[index]
    if (!current || !selected || !item || locked() || editing() || confirming()) return
    notice.set('')
    listedDeletion.set({ chapterId: current, nodeId: selected.id, kind, index, label: item.label })
  }

  function confirmListedDeletion() {
    const deletion = listedDeletion()
    const copy = listedDeletionCopy()
    if (!deletion || !copy || locked()) return
    const { chapterId, nodeId, kind, index } = deletion
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const target = kind === 'step' ? { stepIndex: index } : { imageIndex: index }
        const version = await host.call(copy.command, { revision: revision(), chapterId, nodeId, ...target }, { timeout: 0 }) as string
        if (disposed) return
        const open = listedImageView()
        if (open?.kind === kind && open.index >= index) closeListedImage()
        applyNodeEdit(chapterId, nodeId, version, item => kind === 'step'
          ? { ...item, steps: item.steps?.filter((_, position) => position !== index) }
          : { ...item, guideImages: item.guideImages?.filter((_, position) => position !== index) })
        listedDeletion.set(null)
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startMapDeletion() {
    const target = deletableMap()
    if (!target || locked() || editing() || confirming()) return
    notice.set('')
    mapDeletion.set(target)
  }

  function confirmMapDeletion() {
    const deletion = mapDeletion()
    const target = deletableMap()
    const current = chapter()
    if (!deletion || !target || !current || locked() || target.chapterId !== deletion.chapterId || target.map.id !== deletion.map.id) return
    const { chapterId, map: { id: mapId } } = deletion
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.deleteMap', { revision: revision(), chapterId, mapId }, { timeout: 0 }) as string
        if (disposed) return
        const maps = current.maps.filter(entry => entry.id !== mapId)
        revision.set(version)
        viewMap(chapterId, maps[0].id)
        chapters.set(chapters().map(entry => entry.id === chapterId ? { ...entry, maps } : entry))
        mapDeletion.set(null)
        notice.set(t('Map deleted.', '地图已删除。', '地圖已刪除。', '지도를 삭제했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not delete the map: ', '无法删除地图：', '無法刪除地圖：', '지도를 삭제할 수 없습니다: ')
          + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function editPosition() {
    const current = node()
    if (!current || locked() || editing() || confirming() || !mapImage()) return
    notice.set('')
    draft.set({ nodeId: current.id, x: current.x, y: current.y })
  }

  function startRouteOrder() {
    const current = chapter()
    if (!current || current.flowOrder.length < 2 || locked() || editing() || confirming()) return
    const labels = new Map(current.nodes.map(entry => [entry.id, nodeName(entry)]))
    const items = current.flowOrder.map(id => ({ id, name: labels.get(id)! }))
    const counts = new Map<string, number>()
    for (const { name } of items) counts.set(name, (counts.get(name) ?? 0) + 1)
    notice.set('')
    // Some main routes visit the same named area twice; keep both occurrences distinguishable.
    routeDraft.set({ chapterId: current.id, items: items.map((item, index) =>
      (counts.get(item.name) ?? 0) > 1 ? { ...item, name: `${item.name} (#${index + 1})` } : item) })
  }

  async function saveRouteOrder(_beforeIds: string[], orderedIds: string[]) {
    const current = routeDraft()
    if (!current || locked()) return false
    let saved = false
    await props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.saveRouteOrder', {
          revision: revision(), chapterId: current.chapterId, orderedIds,
        }, { timeout: 0 }) as string
        saved = true
        if (disposed) return
        applyRoute(current.chapterId, orderedIds, version)
        routeDraft.set(null)
        notice.set(t('Main route order saved.', '主线路线顺序已保存。', '主線路線順序已儲存。', '주 경로 순서를 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(error instanceof Error ? error.message : String(error))
      }
    })
    return saved
  }

  function applyRoute(chapterId: string, orderedIds: string[], version: string) {
    revision.set(version)
    chapters.set(chapters().map(entry => entry.id === chapterId ? setStoryFlow(entry, orderedIds) : entry))
  }

  function startRouteMembership(kind: RouteMembershipDraft['kind']) {
    const current = chapter()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    const target = { chapterId: current.id, nodeId: selected.id, nodeName: nodeName(selected) }
    if (kind === 'remove') {
      if (!onMainRoute() || current.flowOrder.length < 2) return
      notice.set('')
      routeMembership.set({ ...target, kind })
      return
    }
    if (onMainRoute()) return
    const last = current.nodes.find(entry => entry.id === current.flowOrder.at(-1))
    if (!last) return
    notice.set('')
    routeMembership.set({ ...target, kind, lastName: nodeName(last) })
  }

  function confirmRouteMembership() {
    const change = routeMembership()
    const copy = membershipCopy()
    const current = chapter()
    if (!change || !copy || current?.id !== change.chapterId || locked()) return
    const { chapterId, nodeId, kind } = change
    const order = kind === 'add' ? [...current.flowOrder, nodeId] : current.flowOrder.filter(id => id !== nodeId)
    const command = kind === 'add' ? 'storyGuide.addRouteNode' : 'storyGuide.removeRouteNode'
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call(command, { revision: revision(), chapterId, nodeId }, { timeout: 0 }) as string
        if (disposed) return
        applyRoute(chapterId, order, version)
        routeMembership.set(null)
        if (selection().nodeId === nodeId) revealRouteNode(nodeId)
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function savePosition() {
    const edit = draft()
    const chapter = chapterId()
    const mapId = map()?.id
    if (!edit || !chapter || !mapId || !positionChanged() || locked()) return
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.saveNodePosition', { revision: revision(), chapterId: chapter, mapId, ...edit }, { timeout: 0 }) as string
        if (disposed) return
        revision.set(version)
        const { x, y } = edit
        chapters.set(chapters().map(entry => entry.id === chapter
          ? { ...entry, nodes: entry.nodes.map(item => item.id === edit.nodeId ? { ...item, x, y } : item) }
          : entry))
        draft.set(null)
        notice.set(t('Node position saved.', '节点坐标已保存。', '節點座標已儲存。', '노드 위치를 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not save node position: ', '保存节点坐标失败：', '儲存節點座標失敗：', '노드 위치를 저장할 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startSuccessorEdit() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || onMainRoute() || locked() || editing() || confirming()) return
    notice.set('')
    successorDraft.set({ chapterId: current, nodeId: selected.id, original: selected.next, next: selected.next })
  }

  function chooseSuccessor(next: string | null) {
    const current = successorDraft()
    if (current && !locked()) successorDraft.set({ ...current, next })
  }

  function saveSideSuccessor() {
    const current = successorDraft()
    if (!current || !successorChanged() || locked()) return
    const { chapterId, nodeId, next } = current
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.saveSideSuccessor', { revision: revision(), chapterId, nodeId, next }, { timeout: 0 }) as string
        if (disposed) return
        revision.set(version)
        chapters.set(chapters().map(entry => entry.id === chapterId
          ? { ...entry, nodes: entry.nodes.map(item => item.id === nodeId ? { ...item, next } : item) }
          : entry))
        successorDraft.set(null)
        notice.set(t('Side successor saved.', '支线后继已保存。', '支線後繼已儲存。', '분기 후속 노드를 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not save the side successor: ', '无法保存支线后继：', '無法儲存支線後繼：', '분기 후속 노드를 저장할 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const nodeTitleLabel = () => t('Node title', '节点标题', '節點標題', '노드 제목')
  const nodeTextCopy = computed(() => {
    switch (nodeTextDraft()?.field) {
      case 'title': return {
        command: 'storyGuide.saveNodeTitle',
        multiline: false,
        label: nodeTitleLabel(),
        save: t('Save node title', '保存节点标题', '儲存節點標題', '노드 제목 저장'),
        cancel: t('Cancel title edit', '取消标题编辑', '取消標題編輯', '제목 편집 취소'),
        saved: t('Node title saved.', '节点标题已保存。', '節點標題已儲存。', '노드 제목을 저장했습니다.'),
        failed: t('Could not save node title: ', '无法保存节点标题：', '無法儲存節點標題：', '노드 제목을 저장할 수 없습니다: '),
      }
      case 'hint': return {
        command: 'storyGuide.saveNodeHint',
        multiline: true,
        label: t('Route hint', '路线提示', '路線提示', '경로 힌트'),
        save: t('Save route hint', '保存路线提示', '儲存路線提示', '경로 힌트 저장'),
        cancel: t('Cancel route hint edit', '取消路线提示编辑', '取消路線提示編輯', '경로 힌트 편집 취소'),
        saved: t('Route hint saved.', '路线提示已保存。', '路線提示已儲存。', '경로 힌트를 저장했습니다.'),
        failed: t('Could not save route hint: ', '无法保存路线提示：', '無法儲存路線提示：', '경로 힌트를 저장할 수 없습니다: '),
      }
      case 'rewards': return {
        command: 'storyGuide.saveNodeRewards',
        multiline: false,
        label: t('Reward text', '奖励文本', '獎勵文字', '보상 문구'),
        save: t('Save reward text', '保存奖励文本', '儲存獎勵文字', '보상 문구 저장'),
        cancel: t('Cancel reward edit', '取消奖励编辑', '取消獎勵編輯', '보상 편집 취소'),
        saved: t('Reward text saved.', '奖励文本已保存。', '獎勵文字已儲存。', '보상 문구를 저장했습니다.'),
        failed: t('Could not save reward text: ', '无法保存奖励文本：', '無法儲存獎勵文字：', '보상 문구를 저장할 수 없습니다: '),
      }
      case 'seasonReward': return {
        command: 'storyGuide.saveNodeSeasonReward',
        multiline: false,
        label: t('Season reward', '赛季奖励', '賽季獎勵', '시즌 보상'),
        save: t('Save season reward', '保存赛季奖励', '儲存賽季獎勵', '시즌 보상 저장'),
        cancel: t('Cancel season reward edit', '取消赛季奖励编辑', '取消賽季獎勵編輯', '시즌 보상 편집 취소'),
        saved: t('Season reward saved.', '赛季奖励已保存。', '賽季獎勵已儲存。', '시즌 보상을 저장했습니다.'),
        failed: t('Could not save season reward: ', '无法保存赛季奖励：', '無法儲存賽季獎勵：', '시즌 보상을 저장할 수 없습니다: '),
      }
      case 'badgeText': return {
        command: 'storyGuide.saveNodeBadgeText',
        multiline: false,
        label: t('Node label', '节点标签', '節點標籤', '노드 라벨'),
        save: t('Save node label', '保存节点标签', '儲存節點標籤', '노드 라벨 저장'),
        cancel: t('Cancel node label edit', '取消节点标签编辑', '取消節點標籤編輯', '노드 라벨 편집 취소'),
        saved: t('Node label saved.', '节点标签已保存。', '節點標籤已儲存。', '노드 라벨을 저장했습니다.'),
        failed: t('Could not save node label: ', '无法保存节点标签：', '無法儲存節點標籤：', '노드 라벨을 저장할 수 없습니다: '),
      }
      case 'areaId': return {
        command: 'storyGuide.saveNodeAreaId',
        multiline: false,
        label: t('Area ID', '区域 ID', '區域 ID', '지역 ID'),
        save: t('Save area ID', '保存区域 ID', '儲存區域 ID', '지역 ID 저장'),
        cancel: t('Cancel area ID edit', '取消区域 ID 编辑', '取消區域 ID 編輯', '지역 ID 편집 취소'),
        saved: t('Area ID saved.', '区域 ID 已保存。', '區域 ID 已儲存。', '지역 ID를 저장했습니다.'),
        failed: t('Could not save area ID: ', '无法保存区域 ID：', '無法儲存區域 ID：', '지역 ID를 저장할 수 없습니다: '),
      }
      case 'mapId': return {
        command: 'storyGuide.saveNodeMap',
        multiline: false,
        label: t('Node map', '所属地图', '所屬地圖', '노드 지도'),
        save: t('Save node map', '保存所属地图', '儲存所屬地圖', '노드 지도 저장'),
        cancel: t('Cancel map change', '取消更换地图', '取消更換地圖', '지도 변경 취소'),
        saved: t('Node map saved.', '所属地图已保存。', '所屬地圖已儲存。', '노드 지도를 저장했습니다.'),
        failed: t('Could not save node map: ', '无法保存所属地图：', '無法儲存所屬地圖：', '노드 지도를 저장할 수 없습니다: '),
      }
      default: return {
        command: 'storyGuide.saveNodeDescription',
        multiline: true,
        label: t('Guide text', '攻略正文', '攻略正文', '공략 본문'),
        save: t('Save guide text', '保存攻略正文', '儲存攻略正文', '공략 본문 저장'),
        cancel: t('Cancel guide text edit', '取消正文编辑', '取消正文編輯', '본문 편집 취소'),
        saved: t('Guide text saved.', '攻略正文已保存。', '攻略正文已儲存。', '공략 본문을 저장했습니다.'),
        failed: t('Could not save guide text: ', '无法保存攻略正文：', '無法儲存攻略正文：', '공략 본문을 저장할 수 없습니다: '),
      }
    }
  })

  const nodeTextValue = (field: NodeTextDraft['field'], value: string) => field === 'areaId' ? value.trim() : value
  const snapshotArea = computed(() => {
    const current = nodeTextDraft()
    if (current?.field !== 'areaId') return undefined
    const id = current.value.trim()
    return areaChoices().find(area => area.areaId === id)
  })
  function toggleSnapshotNames() {
    const current = nodeTextDraft()
    if (!locked() && current && snapshotArea()) nodeTextDraft.set({ ...current, useSnapshotNames: !current.useSnapshotNames })
  }
  const canSaveNodeText = computed(() => {
    const current = nodeTextDraft()
    if (!current) return false
    const value = nodeTextValue(current.field, current.value)
    if (current.useSnapshotNames) {
      const names = snapshotArea()?.names
      const old = node()?.names
      return !!names && (value !== current.original || names.international !== old?.international || names.chinese !== old?.chinese)
    }
    if (value === current.original) return false
    if (current.field === 'areaId') return value === '' || /^[A-Za-z][A-Za-z0-9_]*$/.test(value)
    if (current.field === 'mapId') return chapter()?.maps.some(entry => entry.id === value) ?? false
    return current.field !== 'title' || !!value.trim()
  })

  function startNodeTextEdit(field: NodeTextDraft['field']) {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    notice.set('')
    const value = nodeTextValue(field, (field === 'badgeText' ? selected.badge?.text : selected[field]) ?? '')
    nodeTextDraft.set({ chapterId: current, nodeId: selected.id, field, original: value, value })
  }

  function changeNodeText(value: string) {
    const current = nodeTextDraft()
    if (!current || locked()) return
    const keepNames = current.useSnapshotNames && value.trim() === current.value.trim()
    nodeTextDraft.set({ ...current, value, useSnapshotNames: keepNames })
  }

  function applyNodeEdit(chapterId: string, nodeId: string, version: string, update: (entry: CatalogNode) => CatalogNode) {
    revision.set(version)
    chapters.set(chapters().map(entry => entry.id === chapterId
      ? { ...entry, nodes: entry.nodes.map(item => item.id === nodeId ? update(item) : item) }
      : entry))
  }

  function saveNodeText() {
    const current = nodeTextDraft()
    if (!current || !canSaveNodeText() || locked()) return
    const { chapterId, nodeId, field } = current
    const value = nodeTextValue(field, current.value)
    const copy = nodeTextCopy()
    const names = current.useSnapshotNames ? snapshotArea()?.names : undefined
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call(copy.command, { revision: revision(), chapterId, nodeId, [field]: value,
          ...(names ? { useSnapshotNames: true } : {}) }, { timeout: 0 }) as string
        if (disposed) return
        applyNodeEdit(chapterId, nodeId, version, item => field === 'badgeText'
          ? { ...item, badge: { ...item.badge, text: value } }
          : { ...item, [field]: value, ...(names ? { names: { ...item.names, ...names } } : {}) })
        nodeTextDraft.set(null)
        notice.set(names ? t('Area ID and realm names saved.', '区域 ID 与双服名称已保存。', '區域 ID 與雙服名稱已儲存。', '지역 ID와 서버별 이름을 저장했습니다.') : copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const boundArea = computed(() => {
    const id = node()?.areaId?.trim()
    return id ? areaChoices().find(area => area.areaId === id) : undefined
  })
  const canSaveNodeNames = computed(() => {
    const current = nodeNamesDraft()
    return !!current && (current.names.international !== current.original.international || current.names.chinese !== current.original.chinese)
  })

  function startNodeNamesEdit() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    const { international = '', chinese = '' } = selected.names ?? {}
    const names = { international, chinese }
    notice.set('')
    nodeNamesDraft.set({ chapterId: current, nodeId: selected.id, original: names, names })
  }

  function changeNodeName(realm: keyof NodeNames, value: string) {
    const current = nodeNamesDraft()
    if (current && !locked()) nodeNamesDraft.set({ ...current, names: { ...current.names, [realm]: value } })
  }

  function saveNodeNames() {
    const current = nodeNamesDraft()
    if (!current || !canSaveNodeNames() || locked()) return
    const { chapterId, nodeId, names } = current
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.saveNodeNames', { revision: revision(), chapterId, nodeId, names }, { timeout: 0 }) as string
        if (disposed) return
        applyNodeEdit(chapterId, nodeId, version, item => ({ ...item, names: { ...item.names, ...names } }))
        nodeNamesDraft.set(null)
        notice.set(t('Realm names saved.', '双服名称已保存。', '雙服名稱已儲存。', '서버별 이름을 저장했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not save realm names: ', '无法保存双服名称：', '無法儲存雙服名稱：', '서버별 이름을 저장할 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startSideNode() {
    const current = chapter()
    const currentMap = map()
    if (!current || !currentMap || locked() || editing() || confirming()) return
    notice.set('')
    sideNodeDraft.set({ chapterId: current.id, mapId: currentMap.id, title: '' })
  }

  function updateSideNode(patch: Partial<Pick<SideNodeDraft, 'mapId' | 'title'>>) {
    const current = sideNodeDraft()
    if (current && !locked()) sideNodeDraft.set({ ...current, ...patch })
  }

  function showAddedSideNode(chapterId: string, added: StoryNode, version: string) {
    revision.set(version)
    chapters.set(chapters().map(entry => entry.id === chapterId ? { ...entry, nodes: [...entry.nodes, added] } : entry))
    selectNode(chapterId, added.id)
    revealRouteNode(added.id)
  }

  function saveSideNode() {
    const current = chapter()
    const addition = sideNodeDraft()
    if (!addition || current?.id !== addition.chapterId || !addition.title.trim() || locked()) return
    const { chapterId, mapId, title } = addition
    const added = { ...createStoryNode(current, mapId), title: title.trim() }
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call('storyGuide.addSideNode', { revision: revision(), chapterId, node: added }, { timeout: 0 }) as string
        if (disposed) return
        showAddedSideNode(chapterId, added, version)
        sideNodeDraft.set(null)
        notice.set(t('Side node added.', '支线节点已新增。', '支線節點已新增。', '분기 노드를 추가했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not add the side node: ', '无法新增支线节点：', '無法新增支線節點：', '분기 노드를 추가할 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  function startSideNodeCopy() {
    const current = chapterId()
    const selected = node()
    if (!current || !selected || locked() || editing() || confirming()) return
    notice.set('')
    sideNodeCopy.set({ chapterId: current, nodeId: selected.id, nodeName: nodeName(selected) })
  }

  function confirmSideNodeCopy() {
    const copy = sideNodeCopy()
    const current = chapter()
    if (!copy || current?.id !== copy.chapterId || locked()) return
    const source = current.nodes.find(entry => entry.id === copy.nodeId)
    if (!source) return
    const { chapterId } = copy
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const added = createStoryNode(current, source.mapId, source)
        const version = await host.call('storyGuide.copySideNode', {
          revision: revision(), chapterId, sourceId: source.id, nodeId: added.id, title: added.title, x: added.x, y: added.y,
        }, { timeout: 0 }) as string
        if (disposed) return
        showAddedSideNode(chapterId, added, version)
        sideNodeCopy.set(null)
        notice.set(t('Node copied as a side node.', '已复制为支线节点。', '已複製為支線節點。', '노드를 분기 노드로 복사했습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Could not copy the node: ', '无法复制节点：', '無法複製節點：', '노드를 복사할 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  const deletionCopy = computed(() => {
    const deletion = nodeDeletion()
    if (!deletion) return null
    const name = deletion.nodeName
    return deletion.mainRoute ? {
      command: 'storyGuide.deleteMainRouteNode',
      prompt: t(
        `Delete ${name} from the guide? The remaining main route and incoming side links will be reconnected.`,
        `从攻略中删除「${name}」？剩余主线和指向它的支线将重新衔接。`,
        `從攻略中刪除「${name}」？剩餘主線和指向它的支線將重新銜接。`,
        `${name} 노드를 공략에서 삭제할까요? 남은 주 경로와 이 노드를 가리키는 분기 경로를 다시 연결합니다.`,
      ),
      confirm: t('Confirm main-route node deletion', '确认删除主线节点', '確認刪除主線節點', '주 경로 노드 삭제 확인'),
      cancel: t('Cancel main-route node deletion', '取消删除主线节点', '取消刪除主線節點', '주 경로 노드 삭제 취소'),
      saved: t('Main-route node deleted.', '主线节点已删除。', '主線節點已刪除。', '주 경로 노드를 삭제했습니다.'),
      failed: t('Could not delete the main-route node: ', '无法删除主线节点：', '無法刪除主線節點：', '주 경로 노드를 삭제할 수 없습니다: '),
    } : {
      command: 'storyGuide.deleteSideNode',
      prompt: t(
        `Delete ${name}? Other side nodes pointing here will use its successor when possible.`,
        `删除「${name}」？指向它的支线会在可能时改指它的后继。`,
        `刪除「${name}」？指向它的支線會在可能時改指它的後繼。`,
        `${name} 노드를 삭제할까요? 이 노드를 가리키는 분기 노드는 가능한 경우 그 후속 노드로 연결됩니다.`,
      ),
      confirm: t('Confirm side node deletion', '确认删除支线节点', '確認刪除支線節點', '분기 노드 삭제 확인'),
      cancel: t('Cancel side node deletion', '取消删除支线节点', '取消刪除支線節點', '분기 노드 삭제 취소'),
      saved: t('Side node deleted.', '支线节点已删除。', '支線節點已刪除。', '분기 노드를 삭제했습니다.'),
      failed: t('Could not delete the side node: ', '无法删除支线节点：', '無法刪除支線節點：', '분기 노드를 삭제할 수 없습니다: '),
    }
  })

  function startNodeDeletion() {
    const current = chapter()
    const selected = node()
    const mainRoute = onMainRoute()
    if (!current || !selected || locked() || editing() || confirming()) return
    if (mainRoute && current.flowOrder.length < 2) return
    notice.set('')
    nodeDeletion.set({ chapterId: current.id, nodeId: selected.id, nodeName: nodeName(selected), mainRoute })
  }

  function confirmNodeDeletion() {
    const deletion = nodeDeletion()
    const copy = deletionCopy()
    const current = chapter()
    if (!deletion || !copy || current?.id !== deletion.chapterId || locked()) return
    const { chapterId, nodeId } = deletion
    void props.runFileAction(async () => {
      notice.set('')
      try {
        const version = await host.call(copy.command, { revision: revision(), chapterId, nodeId }, { timeout: 0 }) as string
        if (disposed) return
        const updated = deleteStoryNode(current, nodeId)
        revision.set(version)
        selectNode(chapterId, updated.flowOrder[0])
        chapters.set(chapters().map(entry => entry.id === chapterId ? updated : entry))
        nodeDeletion.set(null)
        revealRouteNode(updated.flowOrder[0], true)
        notice.set(copy.saved)
      } catch (error) {
        if (!disposed) notice.set(copy.failed + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  return <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', borderWidth: 1, borderRadius: 18, borderColor: '#262626', backgroundColor: '#0a0a0a' }}>
    <View style={{ ...row, justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 12,
      backgroundColor: '#111311', borderBottomWidth: 1, borderColor: '#262626' }}>
      <View style={{ gap: 3, flexGrow: 1 }}>
        <Text style={{ color: '#8b8069', fontSize: 10 }}>SUPERPOE2 · CAMPAIGN RACING</Text>
        <Text style={{ color: '#e4d5b4', fontSize: 23, fontFamily: 'Georgia' }}>{t('Campaign racing', '剧情竞速', '劇情競速', '캠페인 레이싱')}</Text>
      </View>
      <Action label={statsOpen() ? t('Return to route', '返回路线', '返回路線', '경로로 돌아가기') : t('Campaign statistics', '竞速统计', '競速統計', '캠페인 통계')}
        selected={statsOpen()} disabled={locked() || confirming() || editing()} onPress={() => statsOpen.set(!statsOpen())} />
      <If when={props.openTimer}><Action label={t('Campaign timer', '计时竞速', '計時競速', '캠페인 타이머')}
        disabled={locked() || confirming() || editing()} onPress={() => props.openTimer?.()} /></If>
      <Menu align="end" offset={4} popupStyle={{ backgroundColor: '#211f18', borderRadius: 2, padding: 4 }}
        trigger={<Button accessibilityLabel={t('Area name version', '区域名称版本', '區域名稱版本', '지역 이름 버전')}
          disabled={locked() || confirming() || editing()}
          style={{ paddingHorizontal: 10, paddingVertical: 6, borderWidth: 1, borderColor: '#333333', backgroundColor: '#161616' }}>
          <Text style={{ color: '#d2d2d2', fontSize: 13 }}>{nameRealm() === 'chinese'
            ? t('China realm names ▾', '国服名称 ▾', '國服名稱 ▾', '중국 서버 이름 ▾')
            : t('Global realm names ▾', '国际服名称 ▾', '國際服名稱 ▾', '글로벌 서버 이름 ▾')}</Text>
        </Button>}>
        <MenuItem style={{ paddingHorizontal: 12, paddingVertical: 7 }} hoverStyle={{ backgroundColor: '#393122' }}
          focusVisibleStyle={{ backgroundColor: '#393122' }} onSelect={() => nameRealm.set('chinese')}>
          <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('China realm names', '国服名称', '國服名稱', '중국 서버 이름')}</Text>
        </MenuItem>
        <MenuItem style={{ paddingHorizontal: 12, paddingVertical: 7 }} hoverStyle={{ backgroundColor: '#393122' }}
          focusVisibleStyle={{ backgroundColor: '#393122' }} onSelect={() => nameRealm.set('international')}>
          <Text style={{ color: '#ffffff', fontSize: 14 }}>{t('Global realm names', '国际服名称', '國際服名稱', '글로벌 서버 이름')}</Text>
        </MenuItem>
      </Menu>
      <Action label={loading() ? t('Loading…', '正在加载…', '正在載入…', '불러오는 중…') : t('Reload data', '重新加载数据', '重新載入資料', '데이터 다시 불러오기')}
        disabled={locked() || confirming() || editing()} onPress={() => void loadLibrary(true)} />
      <Action label={editorTools() ? t('Return to route', '返回路线', '返回路線', '경로로 돌아가기') : t('Edit content', '编辑内容', '編輯內容', '내용 편집')}
        selected={editorTools()} disabled={locked() || confirming() || editing()} onPress={() => { statsOpen.set(false); editorTools.set(!editorTools()); chapterSettings.set(false); notice.set('') }} />
    </View>
    <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#16160f', borderBottomWidth: 1, borderColor: '#262626' }}>
      <ChooseClientLog t={t} locked={locked() || confirming() || editing()}
        command={__SUPERPOE_NSH_WINDOWS__ ? undefined : 'storyGuide.pickLog'} />
      <If when={!__SUPERPOE_NSH_WINDOWS__ && logStatus() === 'unavailable'}>
        <Caption value={t('Client.txt is temporarily unavailable.', '暂时无法读取 Client.txt。', '暫時無法讀取 Client.txt。', '일시적으로 Client.txt를 읽을 수 없습니다.')} />
      </If>
      <If when={loading()}><Caption value={t('Reading story resources…', '正在读取剧情资源…', '正在讀取劇情資源…', '스토리 자료를 읽는 중…')} /></If>
      <If when={notice()}><Caption value={notice()} /></If>
    </View>
    <If when={confirming()}>
      <View style={row}>
        <Caption value={t('Import a story resource file? It will replace any previously imported library.', '导入剧情资源文件？这会替换之前导入的资源库。', '匯入劇情資源檔案？這會取代先前匯入的資源庫。', '스토리 자료 파일을 가져올까요? 이전에 가져온 자료를 교체합니다.')} />
        <Action label={t('Confirm story import', '确认导入剧情资源', '確認匯入劇情資源', '스토리 자료 가져오기 확인')}
          disabled={locked()} onPress={importLibrary} />
        <Action label={t('Cancel', '取消', '取消', '취소')} onPress={() => confirming.set(false)} />
      </View>
    </If>
    <If when={membershipCopy()}>
      <View style={row}>
        <Caption value={membershipCopy()!.prompt} />
        <Action label={membershipCopy()!.confirm} disabled={locked()} onPress={confirmRouteMembership} />
        <Action label={membershipCopy()!.cancel} disabled={locked()} onPress={() => { routeMembership.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={deletionCopy() !== null}>
      <View style={row}>
        <Caption value={deletionCopy()!.prompt} />
        <Action label={deletionCopy()!.confirm} disabled={locked()} onPress={confirmNodeDeletion} />
        <Action label={deletionCopy()!.cancel}
          disabled={locked()} onPress={() => { nodeDeletion.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={mapDeletion()}>
      <View style={row}>
        <Caption value={t(
          `Delete ${mapDeletion()!.map.title} from this chapter?`,
          `从本章删除「${mapDeletion()!.map.title}」？`,
          `從本章刪除「${mapDeletion()!.map.title}」？`,
          `이 장에서 ${mapDeletion()!.map.title} 지도를 삭제할까요?`,
        )} />
        <Action label={t('Confirm map deletion', '确认删除地图', '確認刪除地圖', '지도 삭제 확인')}
          disabled={locked()} onPress={confirmMapDeletion} />
        <Action label={t('Cancel map deletion', '取消删除地图', '取消刪除地圖', '지도 삭제 취소')}
          disabled={locked()} onPress={() => { mapDeletion.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={listedDeletionCopy()}>
      <View style={row}>
        <Caption value={listedDeletionCopy()!.prompt} />
        <Action label={listedDeletionCopy()!.confirm} disabled={locked()} onPress={confirmListedDeletion} />
        <Action label={listedDeletionCopy()!.cancel} disabled={locked()} onPress={() => { listedDeletion.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={chapterDeletion()}>
      <View style={row}>
        <Caption value={t(
          `Delete ${chapterDeletion()!.title}? Its maps, nodes and guide text will be removed.`,
          `删除「${chapterDeletion()!.title}」？该章节的地图、节点和攻略内容将一并删除。`,
          `刪除「${chapterDeletion()!.title}」？該章節的地圖、節點和攻略內容將一併刪除。`,
          `${chapterDeletion()!.title} 장을 삭제할까요? 이 장의 지도, 노드와 공략 문구가 삭제됩니다.`,
        )} />
        <Action label={t('Confirm chapter deletion', '确认删除章节', '確認刪除章節', '장 삭제 확인')}
          disabled={locked()} onPress={confirmChapterDeletion} />
        <Action label={t('Cancel chapter deletion', '取消删除章节', '取消刪除章節', '장 삭제 취소')}
          disabled={locked()} onPress={() => { chapterDeletion.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={sideNodeCopy() !== null}>
      <View style={row}>
        <Caption value={t(
          `Copy ${sideNodeCopy()!.nodeName} as a side node? The copy has no area ID or successor.`,
          `将「${sideNodeCopy()!.nodeName}」复制为支线节点？副本没有区域 ID 和后继。`,
          `將「${sideNodeCopy()!.nodeName}」複製為支線節點？副本沒有區域 ID 和後繼。`,
          `${sideNodeCopy()!.nodeName} 노드를 분기 노드로 복사할까요? 복사본에는 지역 ID와 후속 노드가 없습니다.`,
        )} />
        <Action label={t('Confirm copy as side node', '确认复制为支线节点', '確認複製為支線節點', '분기 노드 복사 확인')}
          disabled={locked()} onPress={confirmSideNodeCopy} />
        <Action label={t('Cancel node copy', '取消复制节点', '取消複製節點', '노드 복사 취소')}
          disabled={locked()} onPress={() => { sideNodeCopy.set(null); notice.set('') }} />
      </View>
    </If>
    <If when={!chapters().length && !loading()}>
      <Caption value={t('Choose a library.json or .spoe-story file from Electron.', '请选择 Electron 的 library.json 或 .spoe-story 文件。', '請選擇 Electron 的 library.json 或 .spoe-story 檔案。', 'Electron의 library.json 또는 .spoe-story 파일을 선택하세요.')} />
      <Action label={t('Import story resources…', '导入剧情资源…', '匯入劇情資源…', '스토리 자료 가져오기…')}
        disabled={locked() || confirming() || editing()} onPress={() => confirming.set(true)} />
    </If>
    <If when={statsOpen()}><StoryGuideStatistics t={t} /></If>
    <If when={!statsOpen() && chapters().length > 0}>
      <View style={{ ...row, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: '#16160f', borderBottomWidth: 1, borderColor: '#262626' }}>
        <Action label={following()
          ? t('Pause automatic follow', '暂停自动跟随', '暫停自動跟隨', '자동 따라가기 일시 중지')
          : t('Resume automatic follow', '恢复自动跟随', '恢復自動跟隨', '자동 따라가기 재개')}
          selected={following() && !editorTools() && !editing()} disabled={locked() || confirming() || editing() || editorTools()} onPress={() => following.set(!following())} />
        <If when={!!props.openOverlays}><Action label={t('Map radar', '地图雷达', '地圖雷達', '지도 레이더')} disabled={locked()} onPress={() => props.openOverlays?.()} /></If>
        <Caption value={!following() ? t('Manual browsing', '手动浏览', '手動瀏覽', '수동 탐색')
          : editorTools() || editing() ? t('Following paused while editing', '编辑时暂停跟随', '編輯時暫停跟隨', '편집 중 따라가기 일시 중지')
          : currentArea() ? t('Following', '正在跟随', '正在跟隨', '따라가는 중')
          : t('Waiting for area log', '等待游戏区域日志', '等待遊戲區域日誌', '지역 로그 대기 중')} />
        <Caption value={currentArea()
          ? t('Current game area: ', '游戏当前区域：', '遊戲目前區域：', '현재 게임 지역: ') + currentArea()!.chapter.title + ' · ' + nodeName(currentArea()!.node)
          : t('No matched game area yet.', '尚未匹配到游戏区域。', '尚未配對到遊戲區域。', '아직 일치하는 게임 지역이 없습니다.')} />
      </View>
      <If when={editorTools()}>
        <Scroll style={{ maxHeight: 130, flexShrink: 0 }} contentStyle={{ ...row, padding: 8, backgroundColor: '#181a13', borderBottomWidth: 1, borderColor: '#262626' }}>
        <Action label={t('Add chapter…', '新增章节…', '新增章節…', '장 추가…')}
          disabled={locked() || confirming() || editing() || !chapter()?.maps.length} onPress={startChapterAddition} />
        <Action label={t('Delete current chapter…', '删除当前章节…', '刪除目前章節…', '현재 장 삭제…')}
          disabled={locked() || confirming() || editing() || !chapter() || chapters().length < 2} onPress={startChapterDeletion} />
        <Action label={t('Import story resources…', '导入剧情资源…', '匯入劇情資源…', '스토리 자료 가져오기…')}
          disabled={locked() || confirming() || editing()} onPress={() => confirming.set(true)} />
        <Action label={t('Export story library…', '导出剧情资源库…', '匯出劇情資源庫…', '스토리 자료 내보내기…')}
          disabled={locked() || confirming() || editing() || !revision()} onPress={exportLibrary} />
        <Action label={t('Reorder main route…', '调整主线路线…', '調整主線路線…', '주 경로 순서 바꾸기…')}
          disabled={locked() || confirming() || editing() || (chapter()?.flowOrder.length ?? 0) < 2} onPress={startRouteOrder} />
        <Action label={t('Add side node…', '新增支线节点…', '新增支線節點…', '분기 노드 추가…')}
          disabled={locked() || confirming() || editing() || !map()} onPress={startSideNode} />
        <Action label={t('Rename map…', '重命名地图…', '重新命名地圖…', '지도 이름 바꾸기…')}
          disabled={locked() || confirming() || editing() || !map()} onPress={() => {
            const current = map()
            if (current) chooseMapToRename(current.id)
          }} />
        <Action label={t('Replace map image…', '替换地图图片…', '替換地圖圖片…', '지도 이미지 바꾸기…')}
          disabled={locked() || confirming() || editing() || !map()} onPress={startMapImageEdit} />
        <Action label={t('Add map…', '新增地图…', '新增地圖…', '지도 추가…')}
          disabled={locked() || confirming() || editing() || !chapter()} onPress={startMapAddition} />
        <Action label={t('Delete map…', '删除地图…', '刪除地圖…', '지도 삭제…')}
          disabled={locked() || confirming() || editing() || !deletableMap()} onPress={startMapDeletion} />
        <If when={node()}>
          <Action label={t('Copy as side node…', '复制为支线节点…', '複製為支線節點…', '분기 노드로 복사…')}
            disabled={locked() || confirming() || editing()} onPress={startSideNodeCopy} />
          <If when={onMainRoute()} else={<>
            <Action label={t('Add to main route…', '加入主线…', '加入主線…', '주 경로에 추가…')}
              disabled={locked() || confirming() || editing()} onPress={() => startRouteMembership('add')} />
            <Action label={t('Edit side successor…', '编辑支线后继…', '編輯支線後繼…', '분기 후속 노드 편집…')}
              disabled={locked() || confirming() || editing()} onPress={startSuccessorEdit} />
            <Action label={t('Delete side node…', '删除支线节点…', '刪除支線節點…', '분기 노드 삭제…')}
              disabled={locked() || confirming() || editing()} onPress={startNodeDeletion} />
          </>}>
            <Action label={t('Remove from main route…', '移出主线…', '移出主線…', '주 경로에서 빼기…')}
              disabled={locked() || confirming() || editing() || (chapter()?.flowOrder.length ?? 0) < 2}
              onPress={() => startRouteMembership('remove')} />
            <Action label={t('Delete main-route node…', '删除主线节点…', '刪除主線節點…', '주 경로 노드 삭제…')}
              disabled={locked() || confirming() || editing() || (chapter()?.flowOrder.length ?? 0) < 2}
              onPress={startNodeDeletion} />
          </If>
        </If>
        <If when={node()}>
          <Action label={t('Edit node title…', '编辑节点标题…', '編輯節點標題…', '노드 제목 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('title')} />
          <Action label={t('Edit realm names…', '编辑双服名称…', '編輯雙服名稱…', '서버별 이름 편집…')}
            disabled={locked() || confirming() || editing()} onPress={startNodeNamesEdit} />
          <Action label={t('Edit area ID…', '编辑区域 ID…', '編輯區域 ID…', '지역 ID 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('areaId')} />
          <Action label={t('Change node map…', '更换所属地图…', '更換所屬地圖…', '노드 지도 변경…')}
            disabled={locked() || confirming() || editing() || (chapter()?.maps.length ?? 0) < 2}
            onPress={() => startNodeTextEdit('mapId')} />
          <Action label={t('Edit node cover…', '编辑节点封面…', '編輯節點封面…', '노드 표지 편집…')}
            disabled={locked() || confirming() || editing()} onPress={startCoverEdit} />
          <Action label={t('Edit step image…', '编辑步骤图片…', '編輯步驟圖片…', '단계 이미지 편집…')}
            disabled={locked() || confirming() || editing() || !steps().length} onPress={startStepImageEdit} />
          <Action label={t('Edit guide text…', '编辑攻略正文…', '編輯攻略正文…', '공략 본문 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('description')} />
          <Action label={t('Edit route hint…', '编辑路线提示…', '編輯路線提示…', '경로 힌트 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('hint')} />
          <Action label={t('Edit reward text…', '编辑奖励文本…', '編輯獎勵文字…', '보상 문구 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('rewards')} />
          <Action label={t('Edit season reward…', '编辑赛季奖励…', '編輯賽季獎勵…', '시즌 보상 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('seasonReward')} />
          <Action label={t('Edit node label…', '编辑节点标签…', '編輯節點標籤…', '노드 라벨 편집…')}
            disabled={locked() || confirming() || editing()} onPress={() => startNodeTextEdit('badgeText')} />
        </If>
        <If when={draft()} else={<Action label={t('Edit node position', '编辑节点坐标', '編輯節點座標', '노드 위치 편집')}
          disabled={locked() || confirming() || editing() || !node() || !mapImage()} onPress={editPosition} />}>
          <Action label={t('Save node position', '保存节点坐标', '儲存節點座標', '노드 위치 저장')}
            disabled={locked() || !positionChanged()} onPress={savePosition} />
          <Action label={t('Cancel position edit', '取消坐标编辑', '取消座標編輯', '위치 편집 취소')}
            disabled={locked()} onPress={() => { draft.set(null); notice.set('') }} />
          <Caption value={t('Drag the selected map marker: ', '拖动已选地图标记：', '拖曳所選地圖標記：', '선택한 지도 표시를 끄세요: ') + `${draft()!.x}%, ${draft()!.y}%`} />
        </If>
        </Scroll>
      </If>
      <View onLayout={({ bounds }) => {
        if (bounds.size.width !== contentSize().width || bounds.size.height !== contentSize().height) contentSize.set(bounds.size)
      }} style={{ flex: 1, minHeight: 0, flexDirection: 'row' }}>
        <View role="group" accessibilityLabel={t('Route areas', '路线区域', '路線區域', '경로 지역')}
          style={{ width: contentSize().width >= 1100 ? 205 : 165, minHeight: 0, borderRightWidth: 1, borderColor: '#262626', backgroundColor: '#101010' }}>
          <View style={{ ...row, padding: 8, gap: 4, borderBottomWidth: 1, borderColor: '#262626' }}>
            {chapters().map(entry => <Action label={entry.title} selected={selection().chapterId === entry.id} disabled={locked() || mapLoading() || editing()}
              onPress={() => { selectNode(entry.id, entry.flowOrder[0]); if (editorTools()) chapterSettings.set(true) }} />)}
          </View>
          <View style={{ ...row, paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: '#262626' }}>
            <Text style={{ color: '#c5b48e', fontSize: 12, flexGrow: 1 }}>{t('Route', '路线', '路線', '경로')}</Text>
            <Text style={{ color: '#8c877d', fontSize: 11 }}>{String(routeNodes().length)}</Text>
          </View>
          <View style={{ padding: 6 }}>
          <Field label={t('Find area', '查找区域', '查找區域', '지역 찾기')}
            placeholder={t('Area name or ID', '区域名称或 ID', '區域名稱或 ID', '지역 이름 또는 ID')}
            value={areaQuery()} onChange={changeAreaQuery} disabled={locked() || confirming() || editing()} />
          </View>
          <If when={areaQuery()}>
            <Action label={t('Clear area search', '清除区域搜索', '清除區域搜尋', '지역 검색 지우기')}
              disabled={locked() || confirming() || editing()} onPress={() => changeAreaQuery('')} />
          </If>
          <If when={!routeNodes().length}>
            <Caption value={t('No matching areas in this chapter.', '本章没有匹配的区域。', '本章沒有符合的區域。', '이 장에 일치하는 지역이 없습니다.')} />
          </If>
          <List ref={list => { routeList = list }} each={routeNodes()} keyExtractor={(entry: StoryNode) => entry.id}
            estimatedItemSize={44} style={{ flex: 1 }}>
            {(entry: () => StoryNode) => <View style={{ paddingHorizontal: 6, paddingBottom: 4 }}>
              <Action label={nodeName(entry())} selected={selection().nodeId === entry().id} disabled={locked() || mapLoading() || editing()}
                onPress={() => selectNode(selection().chapterId, entry().id)} />
            </View>}
          </List>
        </View>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: contentSize().width >= 880 ? 'row' : 'column' }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, backgroundColor: '#0a0a0a' }}>
          <If when={chapter()}>
            <View style={{ ...row, paddingHorizontal: 10, paddingTop: 6 }}>
              <Action label={t('Browse maps…', '浏览地图…', '瀏覽地圖…', '지도 둘러보기…')}
                disabled={locked() || confirming() || editing() || !chapter()} onPress={() => mapBrowserOpen.set(true)} />
            </View>
          </If>
          <If when={mapLoading()}><Caption value={t('Reading embedded map…', '正在读取内嵌地图…', '正在讀取內嵌地圖…', '포함된 지도를 읽는 중…')} /></If>
          <If when={mapError()}><Caption value={mapError()} /></If>
          <If when={mapImage()}><GuideMap title={mapImage()!.title} image={mapImage()!.image} t={t}
            height={Math.max(220, contentSize().height / (contentSize().width >= 880 ? 1 : 2) - 95)}
            nodes={mapNodes()} flowOrder={chapter()!.flowOrder} selectedId={selection().nodeId} nodeName={nodeName}
            draft={draft()} onMove={point => { if (draft()) draft.set({ nodeId: draft()!.nodeId, ...point }) }}
            locked={locked() || confirming() || (editing() && !draft())} onSelect={selectMapNode} /></If>
          <If when={mapImage() && !mapNodes().length}>
            <Caption value={t('This map has no nodes.', '此地图暂无节点。', '此地圖暫無節點。', '이 지도에는 노드가 없습니다.')} />
          </If>
        </View>
        <If when={detailEditorOpen()} else={<Scroll style={{ width: contentSize().width >= 880 ? 310 : '100%', flex: contentSize().width >= 880 ? undefined : 1,
          minWidth: 0, minHeight: 0, backgroundColor: '#101010', borderLeftWidth: 1, borderColor: '#262626' }}
          contentStyle={{ gap: 10, padding: 16 }}>
          <If when={editorTools() && chapterSettings() && chapter()}>
            <Text style={{ color: '#e5d3a7', fontSize: 20 }}>{t('Chapter and maps', '章节与地图', '章節與地圖', '장 및 지도')}</Text>
            <Caption value={t('Chapter title: ', '章节标题：', '章節標題：', '장 제목: ') + chapter()!.title} />
            <Action label={t('Rename chapter…', '重命名章节…', '重新命名章節…', '장 이름 바꾸기…')}
              disabled={locked() || confirming() || editing()} onPress={startChapterRename} />
            <Caption value={t('Chapter ID: ', '章节 ID：', '章節 ID：', '장 ID: ') + chapter()!.id} />
            <Action label={t('Edit chapter ID…', '编辑章节 ID…', '編輯章節 ID…', '장 ID 편집…')}
              disabled={locked() || confirming() || editing()} onPress={startChapterIdEdit} />
            <Caption value={t('Chapter maps', '地图清单', '地圖清單', '장 지도')} />
            {chapter()!.maps.map(entry => <Action label={entry.title} selected={map()?.id === entry.id}
              disabled={locked() || confirming() || editing()} onPress={() => viewMap(chapter()!.id, entry.id)} />)}
            <Action label={t('Rename map…', '重命名地图…', '重新命名地圖…', '지도 이름 바꾸기…')}
              disabled={locked() || confirming() || editing() || !map()} onPress={() => { if (map()) chooseMapToRename(map()!.id) }} />
            <Action label={t('Replace map image…', '替换地图图片…', '替換地圖圖片…', '지도 이미지 바꾸기…')}
              disabled={locked() || confirming() || editing() || !map()} onPress={startMapImageEdit} />
            <Action label={t('Add map…', '新增地图…', '新增地圖…', '지도 추가…')}
              disabled={locked() || confirming() || editing()} onPress={startMapAddition} />
            <Action label={t('Delete map…', '删除地图…', '刪除地圖…', '지도 삭제…')}
              disabled={locked() || confirming() || editing() || !deletableMap()} onPress={startMapDeletion} />
            <Action label={t('Return to node', '返回节点', '返回節點', '노드로 돌아가기')}
              disabled={locked() || confirming() || editing()} onPress={() => {
                const current = chapter()!
                selectNode(current.id, selection().nodeId || current.flowOrder[0])
              }} />
          </If>
          <If when={node() && !(editorTools() && chapterSettings())}>
            <Text style={{ color: '#9b8c68', fontSize: 11 }}>{chapter()!.title + ' / ' + (onMainRoute()
              ? t('Main route ', '主线 ', '主線 ', '주 경로 ') + String(chapter()!.flowOrder.indexOf(selection().nodeId) + 1)
              : t('Optional', '可选支线', '可選支線', '선택 분기'))}</Text>
            <Text style={{ color: '#e5d3a7', fontFamily: 'Georgia', fontSize: 23 }}>{nodeName(node()!)}</Text>
            <If when={nodeName(node()!) !== node()!.title}>
              <Caption value={nodeTitleLabel() + ': ' + node()!.title} />
            </If>
            <If when={node()!.badge?.text}>
              <Caption value={t('Node label: ', '节点标签：', '節點標籤：', '노드 라벨: ') + node()!.badge!.text} />
            </If>
            <If when={editorTools() && node()!.areaId?.trim()}>
              <Caption value={t('Area ID: ', '区域 ID：', '區域 ID：', '지역 ID: ') + node()!.areaId} />
            </If>
            <If when={!onMainRoute()}>
              <Caption value={t('Side successor: ', '支线后继：', '支線後繼：', '분기 후속 노드: ') + successorName(node()!.next)} />
            </If>
            <If when={node()!.description}><Caption value={node()!.description} /></If>
            <If when={nodeCover()}>
              <Image src={nodeCover()!} accessibilityLabel={t('Node cover', '节点封面', '節點封面', '노드 표지')}
                style={{ width: '100%', height: 132, objectFit: 'contain' }}
                onLoad={({ size }) => { nodeCoverSize.set(size); nodeCoverError.set(false) }}
                onError={() => { nodeCoverSize.set(null); nodeCoverError.set(true) }} />
              <If when={nodeCoverSize()}>
                <Caption value={t('Node cover: ', '节点封面：', '節點封面：', '노드 표지: ') + `${nodeCoverSize()!.width} × ${nodeCoverSize()!.height}`} />
              </If>
            </If>
            <If when={nodeCoverError()}>
              <Caption value={t('Could not display the node cover.', '无法显示节点封面。', '無法顯示節點封面。', '노드 표지를 표시할 수 없습니다.')} />
            </If>
            <If when={node()!.hint}><View style={{ padding: 9, backgroundColor: '#222319', borderLeftWidth: 2, borderColor: '#ac8c4f' }}><Caption value={node()!.hint!} color="#b9aa88" /></View></If>
            <If when={node()!.rewards}><View style={{ padding: 7, backgroundColor: '#33301b' }}><Caption color="#cbbb84" value={t('Rewards: ', '奖励：', '獎勵：', '보상: ') + node()!.rewards} /></View></If>
            <If when={node()!.seasonReward}><View style={{ padding: 7, backgroundColor: '#1b3027' }}><Caption color="#9ec5b4" value={t('Season reward: ', '赛季奖励：', '賽季獎勵：', '시즌 보상: ') + node()!.seasonReward} /></View></If>
            <View style={row}>
              <Caption value={t('Guide steps', '攻略步骤', '攻略步驟', '공략 단계')} />
              <If when={editorTools()}><Action label={t('Add guide step…', '添加攻略步骤…', '新增攻略步驟…', '공략 단계 추가…')}
                disabled={locked() || confirming() || editing()} onPress={startStepAddition} /></If>
            </View>
            {steps().map(({ step, index, label }) => <View style={{ gap: 4 }}>
              <Text style={{ color: '#cdbb8e', fontSize: 14 }}>{label}</Text>
              <If when={step.body}><Caption value={step.body!} /></If>
              <View style={row}>
                <If when={step.hasImage === true}>
                  <Action label={(isListedImageOpen('step', index)
                    ? t('Hide step image: ', '隐藏步骤图片：', '隱藏步驟圖片：', '단계 이미지 숨기기: ')
                    : t('View step image: ', '查看步骤图片：', '查看步驟圖片：', '단계 이미지 보기: ')) + label}
                    disabled={locked() || confirming() || editing()} onPress={() => toggleListedImage('step', index)} />
                </If>
                <If when={editorTools()}><Action label={t('Edit step title: ', '编辑步骤标题：', '編輯步驟標題：', '단계 제목 편집: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startListedTextEdit('title', index)} />
                <Action label={t('Edit step body: ', '编辑步骤正文：', '編輯步驟正文：', '단계 본문 편집: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startListedTextEdit('body', index)} />
                <Action label={t('Delete guide step: ', '删除攻略步骤：', '刪除攻略步驟：', '공략 단계 삭제: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startListedDeletion('step', index)} /></If>
              </View>
              <If when={step.hasImage === true}>
                {renderListedImage('step', index, t('Step image: ', '步骤图片：', '步驟圖片：', '단계 이미지: ') + label,
                  t(`Step ${index + 1} image: `, `步骤 ${index + 1} 图片：`, `步驟 ${index + 1} 圖片：`, `단계 ${index + 1} 이미지: `))}
              </If>
            </View>)}
            <If when={guideImages().length || editorTools()}><View style={row}>
              <Caption value={t('Guide images', '攻略图片', '攻略圖片', '공략 이미지')} />
              <If when={editorTools()}><Action label={t('Add guide image…', '添加攻略图片…', '新增攻略圖片…', '공략 이미지 추가…')}
                disabled={locked() || confirming() || editing()} onPress={() => startGuideImageEdit(null)} /></If>
            </View></If>
            {guideImages().map(({ index, hasImage, label, caption }) => <View style={{ gap: 4 }}>
              <View style={row}>
                <If when={hasImage}>
                  <Action label={(isListedImageOpen('guide', index)
                    ? t('Hide guide image: ', '隐藏攻略图片：', '隱藏攻略圖片：', '공략 이미지 숨기기: ')
                    : t('View guide image: ', '查看攻略图片：', '查看攻略圖片：', '공략 이미지 보기: ')) + label}
                    disabled={locked() || confirming() || editing()} onPress={() => toggleListedImage('guide', index)} />
                </If>
                <If when={editorTools()}><Action label={t('Replace guide image: ', '替换攻略图片：', '替換攻略圖片：', '공략 이미지 교체: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startGuideImageEdit(index)} />
                <Action label={t('Edit image caption: ', '编辑图片说明：', '編輯圖片說明：', '이미지 설명 편집: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startListedTextEdit('caption', index)} />
                <Action label={t('Delete guide image: ', '删除攻略图片：', '刪除攻略圖片：', '공략 이미지 삭제: ') + label}
                  disabled={locked() || confirming() || editing()} onPress={() => startListedDeletion('guide', index)} /></If>
              </View>
              {renderListedImage('guide', index, t('Guide image: ', '攻略图片：', '攻略圖片：', '공략 이미지: ') + label,
                t(`Guide image ${index + 1}: `, `攻略图片 ${index + 1}：`, `攻略圖片 ${index + 1}：`, `공략 이미지 ${index + 1}: `), caption)}
            </View>)}
            <View style={{ ...row, justifyContent: 'space-between', paddingTop: 12, borderTopWidth: 1, borderColor: '#262626' }}>
              <Action label={t('Previous area', '上一区域', '上一區域', '이전 지역')}
                disabled={locked() || confirming() || editing() || chapter()!.flowOrder.indexOf(selection().nodeId) <= 0}
                onPress={() => selectNode(chapter()!.id, chapter()!.flowOrder[chapter()!.flowOrder.indexOf(selection().nodeId) - 1])} />
              <Action label={t('Next area', '下一区域', '下一區域', '다음 지역')}
                disabled={locked() || confirming() || editing() || !node()!.next || !chapter()!.nodes.some(item => item.id === node()!.next)}
                onPress={() => selectNode(chapter()!.id, node()!.next!)} />
            </View>
          </If>
        </Scroll>}>
          <Scroll style={{ width: contentSize().width >= 880 ? 310 : '100%', flex: contentSize().width >= 880 ? undefined : 1,
            minWidth: 0, minHeight: 0, backgroundColor: '#101010', borderLeftWidth: 1, borderColor: '#262626' }} contentStyle={{ gap: 8, padding: 16 }}>
            <Caption value={chapter()?.title ?? ''} />
            <If when={chapterAddition()}>
              <Caption value={t(
                'The first map in the current chapter will be copied, with a starting node at its center.',
                '新章节会复制本章第一张地图，并在图中央放置起始节点。',
                '新章節會複製本章第一張地圖，並在圖中央放置起始節點。',
                '현재 장의 첫 지도를 복사하고 중앙에 시작 노드를 배치합니다.',
              )} />
              <Field label={t('New chapter title', '新章节标题', '新章節標題', '새 장 제목')}
                value={chapterAddition()?.title ?? ''} disabled={locked()} onChange={changeNewChapterTitle} />
              <View style={row}>
                <Action label={t('Save new chapter', '保存新章节', '儲存新章節', '새 장 저장')}
                  disabled={locked() || !chapterAddition()?.title.trim()} onPress={saveNewChapter} />
                <Action label={t('Cancel new chapter', '取消新增章节', '取消新增章節', '새 장 취소')}
                  disabled={locked()} onPress={() => { chapterAddition.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={mapBrowserOpen()}>
              <Action label={t('Close map browser', '关闭地图浏览', '關閉地圖瀏覽', '지도 탐색 닫기')}
                disabled={locked()} onPress={() => mapBrowserOpen.set(false)} />
              <StoryMapPicker t={t} maps={chapter()?.maps ?? []} mapId={map()?.id ?? ''} locked={locked()} onSelect={browseToMap} />
            </If>
            <If when={titleDraft() !== null}>
              <Field label={titleCopy().field} value={titleDraft()!.title} onChange={changeTitle} disabled={locked()} />
              <View style={row}>
                <Action label={titleCopy().save} disabled={locked() || !titleChanged() || !titleDraft()?.title.trim()} onPress={saveTitle} />
                <Action label={titleCopy().cancel} disabled={locked()} onPress={() => { titleDraft.set(null); notice.set('') }} />
              </View>
              <If when={titleDraft()?.mapId != null}>
                <StoryMapPicker t={t} maps={chapter()?.maps ?? []} mapId={titleDraft()!.mapId ?? ''}
                  locked={locked() || titleChanged()} onSelect={chooseMapToRename} />
              </If>
            </If>
            <If when={chapterIdDraft()}>
              <Field label={t('Chapter ID', '章节 ID', '章節 ID', '장 ID')}
                value={chapterIdDraft()?.value ?? ''} onChange={changeChapterId} disabled={locked()} />
              <If when={chapterIdError()}><Caption value={chapterIdError()} /></If>
              <View style={row}>
                <Action label={t('Save chapter ID', '保存章节 ID', '儲存章節 ID', '장 ID 저장')}
                  disabled={!canSaveChapterId()} onPress={saveChapterId} />
                <Action label={t('Cancel chapter ID edit', '取消编辑章节 ID', '取消編輯章節 ID', '장 ID 편집 취소')}
                  disabled={locked()} onPress={() => { chapterIdDraft.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={mapImageDraft() !== null}>
              <If when={mapAddition()}>
                <Field label={t('New map title', '新地图标题', '新地圖標題', '새 지도 제목')}
                  value={mapAddition()?.title ?? ''} disabled={locked()} onChange={changeNewMapTitle} />
              </If>
              <View style={row}>
                <Action label={t('Choose map image…', '选择地图图片…', '選擇地圖圖片…', '지도 이미지 선택…')}
                  disabled={locked()} onPress={chooseStoryImage} />
                <Action label={mapAddition() ? t('Save new map', '保存新地图', '儲存新地圖', '새 지도 저장')
                  : t('Save map image', '保存地图图片', '儲存地圖圖片', '지도 이미지 저장')}
                  disabled={!canSaveMapImage()} onPress={saveMapImage} />
                <Action label={mapAddition() ? t('Cancel new map', '取消新增地图', '取消新增地圖', '새 지도 취소')
                  : t('Cancel image replacement', '取消替换图片', '取消替換圖片', '이미지 바꾸기 취소')}
                  disabled={locked()} onPress={closeMapImageEditor} />
              </View>
            </If>
            <If when={stepAddition()}>
              <Caption value={t('New guide step', '新增攻略步骤', '新增攻略步驟', '새 공략 단계')} />
              <View style={row}>
                <Field label={t('Step title', '步骤标题', '步驟標題', '단계 제목')} value={stepAddition()!.title}
                  disabled={locked()} onChange={value => changeStepAddition('title', value)} />
              </View>
              <View style={row}>
                <Field label={t('Step body', '步骤正文', '步驟正文', '단계 본문')} value={stepAddition()!.body}
                  multiline disabled={locked()} onChange={value => changeStepAddition('body', value)} />
              </View>
              <View style={row}>
                <Action label={t('Save new step', '保存新步骤', '儲存新步驟', '새 단계 저장')}
                  disabled={locked()} onPress={saveStepAddition} />
                <Action label={t('Cancel new step', '取消添加步骤', '取消新增步驟', '새 단계 취소')}
                  disabled={locked()} onPress={() => { stepAddition.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={listedTextDraft()}>
              <Caption value={listedTextCopy().target + listedTextDraft()!.label} />
              <View style={row}>
                <Field label={listedTextCopy().field} value={listedTextDraft()!.value} onChange={changeListedText}
                  multiline={listedTextCopy().multiline} minHeight={listedTextCopy().minHeight} disabled={locked()} />
              </View>
              <View style={row}>
                <Action label={listedTextCopy().save} disabled={locked() || listedTextDraft()?.value === listedTextDraft()?.original} onPress={saveListedText} />
                <Action label={listedTextCopy().cancel} disabled={locked()} onPress={() => { listedTextDraft.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={nodeImageDraft()}>
              <Caption value={node() ? nodeName(node()!) : ''} />
              <If when={stepImageDraft()}>
                <Caption value={t('Selected step: ', '所选步骤：', '所選步驟：', '선택한 단계: ') + (steps()[stepImageDraft()!.index]?.label ?? '')} />
              </If>
              <If when={guideImageTarget()}>
                <Caption value={t('Replacing guide image: ', '正在替换攻略图片：', '正在替換攻略圖片：', '교체할 공략 이미지: ') + guideImageTarget()!.label} />
              </If>
              <If when={addingGuideImage()}>
                <Caption value={t('New guide image', '新增攻略图片', '新增攻略圖片', '새 공략 이미지')} />
              </If>
              <View style={row}>
                <Action label={nodeImageCopy().choose} disabled={locked()} onPress={chooseStoryImage} />
                <If when={nodeImageCopy().clear}>
                  <Action label={nodeImageCopy().clear!}
                    disabled={locked() || !hasEditedNodeImage() || nodeImageDraft()?.image === null} onPress={clearNodeImageDraft} />
                </If>
                <Action label={nodeImageCopy().save} disabled={!canSaveNodeImage()} onPress={saveNodeImage} />
                <Action label={nodeImageCopy().cancel} disabled={locked()} onPress={closeNodeImageEditor} />
              </View>
              <If when={nodeImageDraft()?.image === null}>
                <Caption value={nodeImageCopy().cleared!} />
              </If>
            </If>
            <If when={draftImage()}>
              <Image src={draftImage()!} accessibilityLabel={nodeImageDraft()
                ? nodeImageCopy().preview
                : t('Map image preview', '地图图片预览', '地圖圖片預覽', '지도 이미지 미리 보기')}
                style={{ width: '100%', height: 132, objectFit: 'contain' }}
                onLoad={({ size }) => imagePreviewSize.set(size)} onError={() => {
                  imagePreviewSize.set(null)
                  notice.set(t('Could not display the chosen image.', '无法显示所选图片。', '無法顯示所選圖片。', '선택한 이미지를 표시할 수 없습니다.'))
                }} />
              <If when={imagePreviewSize()}>
                <Caption value={t('Preview: ', '预览：', '預覽：', '미리 보기: ') + `${imagePreviewSize()!.width} × ${imagePreviewSize()!.height}`} />
              </If>
            </If>
            <If when={stepImageDraft()}>
              <List each={steps()} keyExtractor={(item: { index: number }) => String(item.index)} estimatedItemSize={40}
                style={{ flex: 1 }}>
                {(item: () => { index: number; label: string }) => <View style={{ paddingBottom: 4 }}>
                  <Action label={t('Choose step: ', '选择步骤：', '選擇步驟：', '단계 선택: ') + item().label}
                    selected={stepImageDraft()?.index === item().index} disabled={locked() || nodeImageDraft()?.image !== undefined}
                    onPress={() => chooseStepForImage(item().index)} />
                </View>}
              </List>
            </If>
            <If when={mapImageDraft()?.mapId != null}>
              <StoryMapPicker t={t} maps={chapter()?.maps ?? []} mapId={mapImageDraft()?.mapId ?? ''}
                locked={locked() || !!mapImageDraft()?.image} onSelect={chooseMapForImage} />
            </If>
            <If when={routeDraft()}>
              <FolderOrder t={t} kind="route" folders={routeDraft()!.items} locked={locked()}
                onSave={saveRouteOrder} onCancel={() => { routeDraft.set(null); notice.set('') }} />
            </If>
            <If when={successorDraft() !== null}>
              <Caption value={t('Choose a successor for ', '为以下支线选择后继：', '為下列支線選擇後繼：', '후속 노드를 선택하세요: ') + nodeName(node()!)} />
              <Caption value={t('Selected successor: ', '所选后继：', '所選後繼：', '선택한 후속 노드: ') + successorName(successorDraft()!.next)} />
              <View style={row}>
                <Action label={t('No successor', '无后继', '無後繼', '후속 노드 없음')}
                  selected={successorDraft()!.next === null} disabled={locked()} onPress={() => chooseSuccessor(null)} />
                <Action label={t('Save side successor', '保存支线后继', '儲存支線後繼', '분기 후속 노드 저장')}
                  disabled={locked() || !successorChanged()} onPress={saveSideSuccessor} />
                <Action label={t('Cancel successor edit', '取消后继编辑', '取消後繼編輯', '후속 노드 편집 취소')}
                  disabled={locked()} onPress={() => { successorDraft.set(null); notice.set('') }} />
              </View>
              <List each={successorChoices()} keyExtractor={(entry: StoryNode) => entry.id} estimatedItemSize={40} style={{ height: 210 }}>
                {(entry: () => StoryNode) => <View style={{ paddingBottom: 4 }}>
                  <Action label={t('Choose successor: ', '选择后继：', '選擇後繼：', '후속 노드 선택: ') + `${nodeName(entry())} (${entry().id})`}
                    selected={successorDraft()!.next === entry().id} disabled={locked()} onPress={() => chooseSuccessor(entry().id)} />
                </View>}
              </List>
            </If>
            <If when={nodeTextDraft() !== null}>
              <Text style={{ color: '#ffffff', fontSize: 18, fontWeight: '700' }}>{nodeName(node()!)}</Text>
              <Caption value={nodeTextCopy().label} />
              <If when={nodeTextDraft()!.field === 'areaId'}>
                <Caption value={t(
                  'Use the ID from Client.txt: start with a letter, then use letters, digits or underscores. Leave it empty to disable matching.',
                  '填写 Client.txt 中的区域 ID：以英文字母开头，其余可用英文字母、数字或下划线。留空则不参与自动匹配。',
                  '填寫 Client.txt 中的區域 ID：以英文字母開頭，其餘可用英文字母、數字或底線。留空則不參與自動比對。',
                  'Client.txt의 지역 ID를 입력하세요. 영문자로 시작하고, 영문자·숫자·밑줄을 사용할 수 있습니다. 비워 두면 자동 매칭을 사용하지 않습니다.',
                )} />
              </If>
              <If when={nodeTextDraft()!.field === 'mapId'} else={<View style={nodeTextCopy().multiline ? { flex: 1 } : row}>
                <Field label={nodeTextCopy().label} value={nodeTextDraft()!.value} onChange={changeNodeText}
                  multiline={nodeTextCopy().multiline} disabled={locked()} />
              </View>}>
                <StoryMapPicker t={t} maps={chapter()?.maps ?? []} mapId={nodeTextDraft()!.value} locked={locked()} onSelect={changeNodeText} />
              </If>
              <If when={nodeTextDraft()!.field === 'areaId'}>
                <StoryAreaPicker t={t} areas={areaChoices()} match={snapshotArea()} useNames={!!nodeTextDraft()!.useSnapshotNames}
                  locked={locked()} onSelect={changeNodeText} onToggleNames={toggleSnapshotNames} />
              </If>
              <View style={row}>
                <Action label={nodeTextDraft()!.useSnapshotNames
                  ? t('Save area ID and names', '保存区域 ID 与双服名称', '儲存區域 ID 與雙服名稱', '지역 ID 및 이름 저장')
                  : nodeTextCopy().save} disabled={locked() || !canSaveNodeText()} onPress={saveNodeText} />
                <Action label={nodeTextCopy().cancel} disabled={locked()} onPress={() => { nodeTextDraft.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={nodeNamesDraft() !== null}>
              <Text style={{ color: '#ffffff', fontSize: 18, fontWeight: '700' }}>{node()!.title}</Text>
              <Caption value={t('Leave a name empty to use the node title for that realm.', '某区名称留空时显示节点标题。', '某區名稱留空時顯示節點標題。', '이름을 비워 두면 해당 서버에 노드 제목을 표시합니다.')} />
              <View style={row}>
                <Field label={t('Global realm name', '国际服名称', '國際服名稱', '글로벌 서버 이름')}
                  value={nodeNamesDraft()!.names.international} onChange={value => changeNodeName('international', value)} disabled={locked()} />
              </View>
              <View style={row}>
                <Field label={t('China realm name', '国服名称', '國服名稱', '중국 서버 이름')}
                  value={nodeNamesDraft()!.names.chinese} onChange={value => changeNodeName('chinese', value)} disabled={locked()} />
              </View>
              <View style={row}>
                <Action label={t('Use snapshot names', '使用快照中的双服名称', '使用快照中的雙服名稱', '스냅샷의 양쪽 서버 이름 사용')}
                  disabled={locked() || !boundArea()} onPress={() => {
                    const current = nodeNamesDraft()
                    const area = boundArea()
                    if (current && area && !locked()) nodeNamesDraft.set({ ...current, names: area.names })
                  }} />
                <Action label={t('Save realm names', '保存双服名称', '儲存雙服名稱', '서버별 이름 저장')}
                  disabled={locked() || !canSaveNodeNames()} onPress={saveNodeNames} />
                <Action label={t('Cancel realm names edit', '取消双服名称编辑', '取消雙服名稱編輯', '서버별 이름 편집 취소')}
                  disabled={locked()} onPress={() => { nodeNamesDraft.set(null); notice.set('') }} />
              </View>
            </If>
            <If when={sideNodeDraft() !== null}>
              <Caption value={t('The new side node starts at the center of the selected map.', '新支线节点放在所选地图的中心。', '新支線節點放在所選地圖的中心。', '새 분기 노드는 선택한 지도의 중앙에 배치됩니다.')} />
              <View style={row}>
                <Field label={nodeTitleLabel()} value={sideNodeDraft()!.title} onChange={title => updateSideNode({ title })} disabled={locked()} />
              </View>
              <StoryMapPicker t={t} maps={chapter()?.maps ?? []} mapId={sideNodeDraft()!.mapId} locked={locked()} onSelect={mapId => updateSideNode({ mapId })} />
              <View style={row}>
                <Action label={t('Save side node', '保存支线节点', '儲存支線節點', '분기 노드 저장')}
                  disabled={locked() || !sideNodeDraft()!.title.trim()} onPress={saveSideNode} />
                <Action label={t('Cancel new side node', '取消新增节点', '取消新增節點', '새 분기 노드 취소')}
                  disabled={locked()} onPress={() => { sideNodeDraft.set(null); notice.set('') }} />
              </View>
            </If>
          </Scroll>
        </If>
        </View>
      </View>
    </If>
  </View>
}
