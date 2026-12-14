import { cleanup, host, List, signal, View } from 'nsh'
import { validateLiveFilterBase } from '@/engine/filterPlanPreview'
import { Action, Caption, row } from './controls'
import type { Translate } from './editors'
import type { FilterBaseFile } from './liveFilterInputs'
import { LiveFilterPickerDialog } from './LiveFilterPickerDialog'

interface ScannedBases { folder: string; files: string[] }

export function LiveFilterBasePicker(props: { t: Translate; locked: boolean; onUse: (base: FilterBaseFile) => void; onClose: () => void }) {
  const { t } = props
  const listing = signal<ScannedBases | null | undefined>(undefined)
  const working = signal(false)
  const error = signal('')
  let mounted = true
  cleanup(() => { mounted = false })

  async function run(action: () => Promise<void>) {
    if (working() || props.locked) return
    working.set(true)
    error.set('')
    try { await action() } catch (cause) {
      if (mounted) error.set(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (mounted) working.set(false)
    }
  }

  function scan() {
    void run(async () => {
      listing.set(undefined)
      const next = await host.call<ScannedBases | null>('liveFilter.scanBaseFilters')
      if (mounted) listing.set(next)
    })
  }

  function choose(name: string) {
    const current = listing()
    if (!current) return
    void run(async () => {
      const base = await host.call<FilterBaseFile>('liveFilter.readScannedBase', { folder: current.folder, name })
      if (!mounted) return
      validateLiveFilterBase(base.text)
      props.onUse(base)
    })
  }

  scan()
  return <LiveFilterPickerDialog title={t('Choose in-game filter', '选择游戏内过滤器', '選擇遊戲內篩選器', '게임 내 필터 선택')} onClose={props.onClose}>
    <View style={{ flex: 1, minHeight: 0, gap: 8 }}>
    <View style={row}>
      <Caption value={t('Base filters in the preferred folder', '首选目录中的基础过滤器', '偏好目錄中的基礎過濾器', '기본 폴더의 필터')} />
      <Action label={t('Scan again', '重新扫描', '重新掃描', '다시 검색')} disabled={working() || props.locked} onPress={scan} />
      <Action label={t('Cancel base selection', '取消选择底滤', '取消選擇底濾', '기본 필터 선택 취소')} onPress={props.onClose} />
    </View>
    <Caption value={t('Scan the game filter directory. Choosing one replaces the current base filter.', '扫描游戏过滤器目录。选择后会替换当前的基础过滤器。', '掃描遊戲篩選器目錄。選擇後會取代目前的基礎篩選器。', '게임 필터 폴더에서 선택하면 현재 기본 필터가 대체됩니다.')} />
    <If when={listing()?.folder}><Caption value={listing()!.folder} /></If>
    <If when={working()}><Caption value={t('Reading filter files…', '正在读取过滤器…', '正在讀取過濾器…', '필터 파일 읽는 중…')} /></If>
    <If when={error()}><Caption value={error()} /></If>
    <If when={listing() === null}>
      <Caption value={t('Set a preferred folder in Filter folder settings first.', '请先在过滤器目录设置中选择首选目录。', '請先在過濾器目錄設定中選擇偏好目錄。', '먼저 필터 폴더 설정에서 기본 폴더를 선택하세요.')} />
    </If>
    <If when={listing()?.files.length === 0}>
      <Caption value={t('No .filter files in this folder.', '此目录没有 .filter 文件。', '此目錄沒有 .filter 檔案。', '이 폴더에 .filter 파일이 없습니다.')} />
    </If>
    <If when={listing()?.files.length}>
      <List each={listing()?.files ?? []} keyExtractor={(name: string) => name} estimatedItemSize={38} style={{ flex: 1 }}>
        {(name: () => string) => <Action label={t(`Use ${name()}`, `使用 ${name()}`, `使用 ${name()}`, `${name()} 사용`)}
          disabled={working() || props.locked} onPress={() => choose(name())} />}
      </List>
    </If>
    </View>
  </LiveFilterPickerDialog>
}
