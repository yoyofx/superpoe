import { computed, effect, keymap, List, signal, View } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import { searchFilterCommands } from '@/components/market/currency/filter/shared/commandSearch'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import { InterfaceDialog as Dialog } from './interfaceScale'

export interface LiveFilterCommand {
  id: string;
  label: string;
  group: string;
  keywords?: string;
  detail?: string;
  run: () => void;
}

const shortcut = 'mod+k'

export function createLiveFilterPalette(enabled: () => boolean) {
  const window = currentWindow()
  const open = signal(false)
  const close = () => open.set(false)
  function toggle() {
    if (enabled()) open.set(!open())
  }
  effect(() => {
    if (!enabled()) { close(); return }
    // The main window is implicit in NSH, so bind only while it owns focus.
    if (window.state()?.focused) keymap.bind(shortcut, toggle, { when: 'always' })
  })
  effect(() => {
    if (open() && window.state()?.focused) keymap.bind('escape', close, { when: 'always' })
  })
  return { open, close, toggle, enabled }
}

export type LiveFilterPalette = ReturnType<typeof createLiveFilterPalette>

const title = (t: Translate) => t('Command palette', '命令面板', '命令面板', '명령 팔레트')

export function LiveFilterCommandButton(props: { palette: LiveFilterPalette; t: Translate }) {
  return <Action label={`${title(props.t)} · ${keymap.label(shortcut)}`} accessibilityLabel={title(props.t)}
    disabled={!props.palette.enabled()} onPress={props.palette.toggle} />
}

export function LiveFilterCommandPalette(props: { palette: LiveFilterPalette; commands: readonly LiveFilterCommand[]; t: Translate }) {
  const { t } = props
  const query = signal('')
  const results = computed(() => searchFilterCommands(props.commands, query()))
  const rows = computed(() => {
    let previousGroup: string | undefined
    return results().map(command => {
      const heading = command.group === previousGroup ? undefined : command.group
      previousGroup = command.group
      return { ...command, heading }
    })
  })

  function execute(command: LiveFilterCommand) {
    if (!props.palette.open() || !props.palette.enabled()) return
    props.palette.close()
    command.run()
  }

  return <Dialog open role="dialog" accessibilityLabel={title(t)} animation="none"
    onOpenChange={({ open }) => { if (!open) props.palette.close() }}
    backdropStyle={{ backgroundColor: '#030504b8' }}
    style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: 520, maxWidth: '100%', height: '70%', maxHeight: 460, padding: 14, gap: 8, backgroundColor: '#161814', borderWidth: 1, borderColor: '#5c5138', borderRadius: 6 }}>
      <View style={row}>
        <Caption value={`${title(t)} · ${keymap.label(shortcut)}`} />
        <Action label={t('Close', '关闭', '關閉', '닫기')}
          accessibilityLabel={t('Close command palette', '关闭命令面板', '關閉命令面板', '명령 팔레트 닫기')} onPress={props.palette.close} />
      </View>
      <Field label={t('Search filter commands', '搜索过滤器命令', '搜尋篩選器命令', '필터 명령 검색')}
        placeholder={t('Type a command, or search plans and rules…', '输入命令，或搜索方案与规则…', '輸入命令，或搜尋方案與規則…', '명령을 입력하거나 계획과 규칙을 검색하세요…')}
        value={query()} onChange={query.set} autoFocus
        onSubmit={() => { if (results().length === 1) execute(results()[0]) }} />
      <If when={results().length > 0} else={<Caption value={t('No matching commands', '没有匹配的命令', '沒有符合的命令', '일치하는 명령이 없습니다')} />}>
        <List each={rows()} keyExtractor={(item: LiveFilterCommand) => item.id} estimatedItemSize={39}
          accessibilityLabel={t('Filter commands', '过滤器命令', '篩選器命令', '필터 명령')} style={{ flex: 1 }}>
          {(item: () => LiveFilterCommand & { heading?: string }) => <View style={{ gap: 4, paddingBottom: 4 }}>
            <If when={item().heading}><Caption value={item().heading!} /></If>
            <Action label={item().detail ? `${item().label} · ${item().detail}` : item().label} onPress={() => execute(item())} />
          </View>}
        </List>
      </If>
    </View>
  </Dialog>
}
