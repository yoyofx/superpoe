import { cleanup, computed, effect, host, Image, List, Scroll, signal, Text, View } from 'nsh'
import { storyNodeName } from '@/engine/storyGuide'
import type { MarketRealm } from '@/types/market'
import type { StoryChapter, StoryMap, StoryNode } from '@/types/storyGuide'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'

type Chapter = Pick<StoryChapter, 'id' | 'title' | 'flowOrder' | 'nodes'> & { maps: Pick<StoryMap, 'id' | 'title'>[] }

function GuideMap(props: { title: string; image: string; t: Translate }) {
  const src = computed(() => props.image.replace(/^data:image\/[a-z]+;base64,/i, prefix => prefix.toLowerCase()))
  const decoded = signal<{ src: string; width: number; height: number } | null>(null)
  const failed = signal('')
  const label = computed(() => {
    const image = decoded()
    return image?.src === src() ? `${props.title} · ${image.width} × ${image.height}` : props.title
  })

  return <View style={{ gap: 6 }}>
    <Caption value={label()} />
    <Image src={src()} accessibilityLabel={props.title}
      style={{ width: '100%', height: 312, objectFit: 'contain', backgroundColor: '#101822' }}
      onLoad={({ size }) => { decoded.set({ src: src(), ...size }); failed.set('') }}
      onError={() => { decoded.set(null); failed.set(src()) }} />
    <If when={failed() === src()}>
      <Caption value={props.t('Could not display the embedded map.', '无法显示内嵌地图。', '無法顯示內嵌地圖。', '포함된 지도를 표시할 수 없습니다.')} />
    </If>
  </View>
}

export function StoryGuidePage(props: {
  t: Translate; realm: MarketRealm; locked: boolean; runFileAction: (action: () => Promise<void>) => Promise<void>;
}) {
  const { t } = props
  const chapters = signal<Chapter[]>([])
  const chapterId = signal('')
  const nodeId = signal('')
  const loading = signal(true)
  const confirming = signal(false)
  const notice = signal('')
  const mapImage = signal<{ title: string; image: string } | null>(null)
  const mapLoading = signal(false)
  const mapError = signal('')
  const locked = () => props.locked || loading()
  let disposed = false
  cleanup(() => { disposed = true })

  const chapter = computed(() => chapters().find(entry => entry.id === chapterId()))
  const nodes = computed(() => {
    const selected = chapter()
    if (!selected) return []
    const main = new Map(selected.flowOrder.map((id, index) => [id, index]))
    return selected.nodes.slice().sort((a, b) => (main.get(a.id) ?? main.size) - (main.get(b.id) ?? main.size))
  })
  const node = computed(() => nodes().find(entry => entry.id === nodeId()))
  const map = computed(() => chapter()?.maps.find(entry => entry.id === node()?.mapId))
  const nodeName = (entry: StoryNode) => storyNodeName(entry, props.realm === 'cn' ? 'chinese' : 'international')
  let mapRequest = 0

  function selectChapter(entry: Chapter) {
    chapterId.set(entry.id)
    nodeId.set(entry.flowOrder[0])
  }

  function showLibrary(entries: Chapter[]) {
    chapters.set(entries)
    selectChapter(entries[0])
  }

  effect(() => {
    const selectedChapter = chapter()
    const selectedMap = map()
    const request = ++mapRequest
    mapImage.set(null)
    mapError.set('')
    mapLoading.set(Boolean(selectedChapter && selectedMap))
    if (!selectedChapter || !selectedMap) return
    const current = () => !disposed && request === mapRequest
    void host.call('storyGuide.map', { chapterId: selectedChapter.id, mapId: selectedMap.id })
      .then(image => { if (current()) mapImage.set({ title: selectedMap.title, image: image as string }) })
      .catch(error => { if (current()) mapError.set(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (current()) mapLoading.set(false) })
  })

  async function loadLibrary() {
    try {
      const entries = await host.call('storyGuide.read') as Chapter[] | null
      if (!disposed && entries) showLibrary(entries)
    } catch (error) {
      if (!disposed) notice.set(t('Could not read the story library: ', '读取剧情资源库失败：', '讀取劇情資源庫失敗：', '스토리 자료를 읽을 수 없습니다: ') + (error instanceof Error ? error.message : String(error)))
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
        const entries = await host.call('storyGuide.import', null, { timeout: 0 }) as Chapter[] | null
        if (disposed || !entries) return
        showLibrary(entries)
        notice.set(t('Story library imported.', '剧情资源库已导入。', '劇情資源庫已匯入。', '스토리 자료를 가져왔습니다.'))
      } catch (error) {
        if (!disposed) notice.set(t('Story import failed: ', '导入剧情资源库失败：', '匯入劇情資源庫失敗：', '스토리 자료 가져오기 실패: ') + (error instanceof Error ? error.message : String(error)))
      }
    })
  }

  return <View style={{ flex: 1, gap: 10, padding: 14, backgroundColor: '#192536', borderRadius: 6 }}>
    <View style={row}>
      <Action label={t('Import story resources…', '导入剧情资源…', '匯入劇情資源…', '스토리 자료 가져오기…')}
        disabled={locked() || confirming()} onPress={() => confirming.set(true)} />
      <If when={loading()}><Caption value={t('Reading story resources…', '正在读取剧情资源…', '正在讀取劇情資源…', '스토리 자료를 읽는 중…')} /></If>
      <If when={notice()}><Caption value={notice()} /></If>
    </View>
    <If when={confirming()}>
      <View style={row}>
        <Caption value={t('Import a story resource file? This replaces the story library in NSH.', '导入剧情资源文件？这会替换 NSH 内的剧情资源库。', '匯入劇情資源檔案？這會取代 NSH 內的劇情資源庫。', '스토리 자료 파일을 가져올까요? NSH의 스토리 자료를 교체합니다.')} />
        <Action label={t('Confirm story import', '确认导入剧情资源', '確認匯入劇情資源', '스토리 자료 가져오기 확인')}
          disabled={locked()} onPress={importLibrary} />
        <Action label={t('Cancel', '取消', '取消', '취소')} onPress={() => confirming.set(false)} />
      </View>
    </If>
    <If when={!chapters().length && !loading()}>
      <Caption value={t('Choose a library.json or .spoe-story file from Electron.', '请选择 Electron 的 library.json 或 .spoe-story 文件。', '請選擇 Electron 的 library.json 或 .spoe-story 檔案。', 'Electron의 library.json 또는 .spoe-story 파일을 선택하세요.')} />
    </If>
    <If when={chapters().length > 0}>
      <View style={{ flex: 1, flexDirection: 'row', gap: 12 }}>
        <View style={{ flexBasis: 176, flexShrink: 1, minWidth: 104, gap: 6 }}>
          <Caption value={t('Chapters', '章节', '章節', '장')} />
          <List each={chapters()} keyExtractor={(entry: Chapter) => entry.id} estimatedItemSize={44} style={{ flex: 1 }}>
            {(entry: () => Chapter) => <View style={{ paddingBottom: 4 }}>
              <Action label={entry().title} selected={chapterId() === entry().id} disabled={locked() || mapLoading()} onPress={() => selectChapter(entry())} />
            </View>}
          </List>
        </View>
        <View style={{ flexBasis: 208, flexShrink: 1, minWidth: 110, gap: 6 }}>
          <Caption value={t('Route', '路线', '路線', '경로')} />
          <List each={nodes()} keyExtractor={(entry: StoryNode) => entry.id} estimatedItemSize={44} style={{ flex: 1 }}>
            {(entry: () => StoryNode) => <View style={{ paddingBottom: 4 }}>
              <Action label={nodeName(entry())} selected={nodeId() === entry().id} disabled={locked() || mapLoading()} onPress={() => nodeId.set(entry().id)} />
            </View>}
          </List>
        </View>
        <Scroll style={{ flex: 1, minWidth: 0 }} contentStyle={{ gap: 10, paddingRight: 8 }}>
          <If when={node()}>
            <Text style={{ color: '#ffffff', fontSize: 18, fontWeight: '700' }}>{nodeName(node()!)}</Text>
            <If when={node()!.description}><Caption value={node()!.description} /></If>
            <If when={node()!.hint}><Caption value={node()!.hint!} /></If>
            <If when={node()!.rewards}><Caption value={t('Rewards: ', '奖励：', '獎勵：', '보상: ') + node()!.rewards} /></If>
            <If when={mapLoading()}><Caption value={t('Reading embedded map…', '正在读取内嵌地图…', '正在讀取內嵌地圖…', '포함된 지도를 읽는 중…')} /></If>
            <If when={mapError()}><Caption value={mapError()} /></If>
            <If when={mapImage()}><GuideMap title={mapImage()!.title} image={mapImage()!.image} t={t} /></If>
            {node()!.steps?.map(step => <View style={{ gap: 4 }}>
              <Text style={{ color: '#ffffff', fontSize: 14 }}>{step.title}</Text>
              <If when={step.body}><Caption value={step.body!} /></If>
            </View>)}
          </If>
        </Scroll>
      </View>
    </If>
  </View>
}
