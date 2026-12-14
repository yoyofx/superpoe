import { effect, keymap, Scroll, signal, Text, View, type GestureResponderEvent, type KeyEvent } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import type { FilterPlan } from '@/types/filterPlan'
import { Action, Caption } from './controls'
import type { Translate } from './editors'
import { createFilterCountdown, filterCountdownText } from './liveFilterTime'
import { interfaceScale } from './interfaceScale'

const shortcut = 'mod+\\'
const minWidth = 280
const maxWidth = 460
// Leave room for the plan list and editor even at the widest dock setting.
const dockedWidth = 1100

export function createLiveFilterInspector(enabled: () => boolean) {
  const window = currentWindow()
  const viewportWidth = signal(0)
  const width = signal(330)
  const visibility = signal<boolean | null>(null)
  const docked = () => viewportWidth() >= dockedWidth
  const open = () => visibility() ?? docked()
  const toggle = () => visibility.set(!open())
  const resize = (next: number) => width.set(Math.min(maxWidth, Math.max(minWidth, Math.round(next))))

  effect(() => {
    if (enabled() && window.state()?.focused) keymap.bind(shortcut, toggle, { when: 'always' })
  })

  return { open, toggle, docked, width, resize, setViewportWidth: viewportWidth.set }
}

export type LiveFilterInspectorState = ReturnType<typeof createLiveFilterInspector>

export function LiveFilterInspectorToggle({ inspector, t }: { inspector: LiveFilterInspectorState; t: Translate }) {
  const label = () => inspector.open()
    ? t('Hide inspector', '隐藏检查器', '隱藏檢查器', '검사기 숨기기')
    : t('Show inspector', '显示检查器', '顯示檢查器', '검사기 표시')
  return <Action label={`${label()} · ${keymap.label(shortcut)}`} accessibilityLabel={label()}
    selected={inspector.open()} onPress={inspector.toggle} />
}

function InspectorGrip({ inspector, t }: { inspector: LiveFilterInspectorState; t: Translate }) {
  let drag: { identifier: number; x: number; width: number } | null = null
  function begin(event: GestureResponderEvent) {
    if (event.touches.length !== 1) return false
    drag = { identifier: event.identifier, x: event.pageX, width: inspector.width() }
    return true
  }
  function move(event: GestureResponderEvent) {
    if (drag?.identifier === event.identifier) inspector.resize(drag.width + (drag.x - event.pageX) / interfaceScale())
  }
  function stop() { drag = null }
  function step(wider: boolean) {
    if (!drag) inspector.resize(inspector.width() + (wider ? 16 : -16))
  }
  function resizeWithKey({ defaultPrevented, key }: KeyEvent) {
    if (defaultPrevented && (key === 'ArrowLeft' || key === 'ArrowRight')) step(key === 'ArrowLeft')
  }
  const label = () => t('Resize plan details', '调整方案详情宽度', '調整方案詳情寬度', '계획 상세 너비 조절')
  return <View accessibilityLabel={label()} role="adjustable" focusable captureKeys={['left', 'right']} onKeyDown={resizeWithKey}
    accessibilityValue={{ min: minWidth, max: maxWidth, now: inspector.width() }}
    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    onAccessibilityAction={({ actionName }) => step(actionName === 'increment')}
    tooltip={label()} style={{ width: 12, flexShrink: 0, cursor: 'col-resize', alignItems: 'center' }}
    hoverStyle={{ backgroundColor: '#393122' }} focusVisibleStyle={{ outlineWidth: 2, outlineColor: '#d7b46b' }}
    onStartShouldSetResponder={begin} onResponderReject={stop} onResponderTerminate={stop}
    onResponderStart={event => { if (event.touches.length !== 1) stop() }}
    onResponderMove={move} onResponderRelease={event => { move(event); stop() }}>
    <View style={{ pointerEvents: 'none', width: 1, flex: 1, backgroundColor: '#514a39' }} />
  </View>
}

interface InstallationTimes { fileUpdatedAt: number | null; nextRefreshAt: number | null }

function InstallationDetails(props: { times: InstallationTimes; t: Translate }) {
  const { t } = props
  const seconds = createFilterCountdown(() => props.times.nextRefreshAt, Date.now)
  function nextRefresh() {
    const at = props.times.nextRefreshAt
    if (at === null) return t('Not scheduled', '未排期', '未排期', '예약 없음')
    const time = new Date(at).toLocaleString()
    return seconds() > 0 ? `${time} · ${filterCountdownText(seconds(), t)}` : time
  }
  return <>
    <Caption value={t('File updated: ', '文件更新：', '檔案更新：', '파일 업데이트: ') + (props.times.fileUpdatedAt === null
      ? t('Not updated yet', '尚未更新', '尚未更新', '아직 업데이트되지 않음') : new Date(props.times.fileUpdatedAt).toLocaleString())} />
    <Caption value={t('Next refresh: ', '下次刷新：', '下次重新整理：', '다음 새로고침: ') + nextRefresh()} />
  </>
}

export function LiveFilterInspector(props: {
  inspector: LiveFilterInspectorState; t: Translate; name?: string; league?: string;
  baseName?: string | null; draft?: FilterPlan; installation?: InstallationTimes;
}) {
  const { inspector, t } = props
  const title = () => t('Plan details', '方案详情', '方案詳情', '계획 상세')
  return <View role="region" accessibilityLabel={title()} style={{
    width: inspector.width(), maxWidth: '100%', flexShrink: 0, flexDirection: 'row',
    backgroundColor: '#171914', borderWidth: 1, borderColor: '#514a39',
    ...(inspector.docked() ? {} : { position: 'absolute', top: 0, right: 0, bottom: 0, zIndex: 1 }),
  }}>
    <If when={inspector.docked()}><InspectorGrip inspector={inspector} t={t} /></If>
    <View style={{ flex: 1, minWidth: 0, gap: 10, padding: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingBottom: 8, borderBottomWidth: 1, borderColor: '#413c30' }}>
        <Text style={{ color: '#e7d5ad', fontSize: 15, fontWeight: 600 }}>{title()}</Text>
        <If when={!inspector.docked()}>
          <Action label={t('Close', '关闭', '關閉', '닫기')} accessibilityLabel={t('Close plan details', '关闭方案详情', '關閉方案詳情', '계획 상세 닫기')} onPress={inspector.toggle} />
        </If>
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ gap: 8 }}>
          <If when={props.name !== undefined} else={<Caption value={t('No plan selected.', '未选中方案。', '未選取方案。', '선택된 계획이 없습니다.')} />}>
            <Text style={{ color: '#e7d5ad', fontSize: 16, fontWeight: 600 }}>{props.name ?? ''}</Text>
            <Caption value={t('League: ', '赛季：', '賽季：', '리그: ') + (props.league || '—')} />
            <Caption value={t('Base filter: ', '基础过滤器：', '基礎過濾器：', '기본 필터: ') + (props.baseName ?? '—')} />
            <If when={props.installation}><InstallationDetails times={props.installation!} t={t} /></If>
            <If when={props.draft}>
              <Caption value={t('Rules in draft: ', '草稿规则数：', '草稿規則數：', '초안 규칙 수: ') + props.draft?.rules.length} />
              <Caption value={t('Skipped items: ', '跳过物品数：', '跳過物品數：', '건너뛴 아이템 수: ') + props.draft?.excluded.length} />
            </If>
          </If>
        </View>
      </Scroll>
    </View>
  </View>
}
