import { cleanup, computed, effect, keymap, List, signal, View, type ListRef } from 'nsh'
import { currentWindow } from 'nsh/desktop'
import type { Language } from '@/i18n/translationLoader'
import type { MarketStatTier } from '@/engine/marketStatTiers'
import { filterScope } from './marketFilterScope'
import { marketModifierDescription } from './marketModifierDescription'
import type { MarketFilterTab } from '@/types/marketFilter'
import type { FilterOption, FilterRow, FilterSnapshot, StatSection } from '../market-filter-page'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

export interface FilterReply { action: string; snapshot: FilterSnapshot }
type Mode = 'list' | 'edit' | 'options' | 'add' | 'operator' | 'tiers'
type Section = 'all' | StatSection

export function MarketFilterPanel(props: {
  t: Translate; language: Language; locked: boolean; reply: FilterReply | null;
  send: (command: Record<string, unknown>, after?: Record<string, unknown>[]) => void;
  canMonitor: boolean; close: () => void
}) {
  const { t } = props
  const tab = signal<MarketFilterTab>('items')
  const mode = signal<Mode>('list')
  const view = signal<FilterSnapshot | null>(null)
  const choices = signal<FilterSnapshot | null>(null)
  const active = signal<FilterRow | null>(null)
  const term = signal('')
  const offset = signal(0)
  const section = signal<Section>('all')
  const optionGroup = signal('')
  const collapsed = signal(false)
  const folded = signal<Record<string, boolean>>({})
  const isFolded = (header: FilterRow) => folded()[header.token] ?? !!header.collapsed
  const itemPicker = computed(() => view()?.rows.find(item => item.field === 'items' && item.kind === 'choice'))
  const headers = computed(() => view()?.rows.filter(item => item.tab === tab() && (item.kind === 'section' || item.kind === 'group')) ?? [])
  const visibleRows = computed(() => {
    const hidden = new Set(headers().filter(isFolded).map(header => header.token))
    const rows = (view()?.rows ?? []).filter(item => item.tab === tab() && item.token !== itemPicker()?.token && !hidden.has(item.groupToken ?? ''))
    if (tab() !== 'items') return rows
    const order = ['category', 'rarity', 'status', 'ilvl', 'quality', 'price']
    const rank = (item: FilterRow) => {
      const index = order.indexOf(item.field ?? '')
      return index < 0 ? order.length : index
    }
    return rows.sort((a, b) => rank(a) - rank(b))
  })
  let filterList: ListRef | undefined
  function jumpTo(header: FilterRow) {
    folded.set({ ...folded(), [header.token]: false })
    const index = visibleRows().findIndex(row => row.token === header.token)
    if (index >= 0) filterList?.scrollToIndex({ index, animated: false })
  }
  let optionList: ListRef | undefined
  const allStats = signal(false)
  const scope = computed(() => filterScope(view()?.context))
  const outside = computed(() => [...new Set((view()?.rows ?? []).flatMap(item =>
    item.statId && scope().outside(item.statId) ? [item.statId] : []))])
  const tiers = computed(() => scope().tiers(active()?.statId))
  const uniqueScope = () => scope().kind === 'unique' && !allStats()
  const sectionNames: Record<StatSection, string> = {
    prefix: t('Prefixes', '前缀', '前綴', '접두어'), suffix: t('Suffixes', '后缀', '後綴', '접미어'),
    other: t('Other', '其他', '其他', '기타'), unique: t('Item properties', '自身属性', '自身屬性', '고유 속성'),
    implicit: t('Base implicits', '基底固定属性', '基底固定屬性', '기본 고정 속성'),
  }
  const scopeLabel = () => {
    const current = scope()
    if (current.kind === 'all') return t('All item stats', '全部物品词缀', '全部物品詞綴', '모든 아이템 속성')
    const suffix = !current.ids ? t('Unknown scope · showing all', '未知范围 · 显示全部', '未知範圍 · 顯示全部', '범위 미확인 · 전체 표시')
      : !current.complete ? t('Partial catalog', '目录不完整', '目錄不完整', '부분 목록') : ''
    return [current.label, suffix].filter(Boolean).join(' · ')
  }
  const scopeToggle = () => allStats() ? t('Use item scope', '按物品筛选', '按物品篩選', '아이템 범위 적용')
    : t('Show all stats', '查看全部词缀', '查看全部詞綴', '모든 속성 보기')
  const min = signal('')
  const max = signal('')
  const value = signal('')
  const refreshOptions = signal(false)
  let inputTimer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(inputTimer))
  const list = () => {
    clearTimeout(inputTimer)
    refreshOptions.set(false)
    term.set('')
    active.set(null)
    choices.set(null)
    mode.set('list')
  }
  const changeTab = (next: MarketFilterTab) => { tab.set(next); list() }
  function back() {
    if (props.locked) return
    if (mode() === 'list') return props.close()
    if (mode() === 'tiers' || mode() === 'operator' || (mode() === 'options' && active()?.rangeToken)) {
      mode.set('edit')
    } else list()
  }
  // Native inputs do not bubble KeyDown. Scope this binding to the mounted
  // panel and its focused window, including the option search field.
  const window = currentWindow()
  effect(() => {
    if (!props.locked && window.state()?.focused) keymap.bind('escape', back, { when: 'always' })
  })
  const send = (action: string, extra = {}) => props.send({ action, ...extra })
  const mutate = (action: string, extra = {}) => send(action, { token: active()?.token, ...extra })
  let lastReply: FilterReply | null = null
  let requestedTerm = ''
  effect(() => {
    const reply = props.reply
    if (!reply || reply === lastReply) return
    lastReply = reply
    if (reply.action === 'options') {
      if (!active() || requestedTerm !== term().trim()) return
      choices.set(reply.snapshot)
      collapsed.set(false)
      mode.set('options')
      if (reply.snapshot.options.length) optionList?.scrollToIndex({ index: 0, animated: false })
    } else {
      if (reply.snapshot.context && JSON.stringify(reply.snapshot.context) !== JSON.stringify(view()?.context)) allStats.set(false)
      view.set(reply.snapshot)
      if (reply.action === 'poll') return
      if (reply.action === 'clear') folded.set({})
      if (mode() === 'options' && active()?.field === 'stats' && (reply.action === 'select' || reply.action === 'stat-remove')) {
        const picker = reply.snapshot.rows.find(row => row.field === 'stats' && row.groupToken === active()?.groupToken)
        if (picker && !picker.disabled) {
          active.set(picker)
          choices.set(null)
          refreshOptions.set(true)
          return
        }
      }
      list()
    }
  })
  // Do not replace the target of an in-progress edit when the official page refreshes.
  const timer = setInterval(() => {
    if (!props.locked && mode() === 'list') send('poll')
  }, 2600)
  cleanup(() => clearInterval(timer))

  function openOptions(start: number, part: Section = section()) {
    clearTimeout(inputTimer)
    refreshOptions.set(false)
    const field = active()?.field
    const picker = field === 'items' || field === 'stats' ? field : 'other'
    offset.set(start)
    section.set(part)
    requestedTerm = term().trim()
    mutate('options', { term: requestedTerm, offset: start, picker, section: part, group: optionGroup(),
      ids: picker === 'stats' && !allStats() ? scope().ids ?? null : null,
      language: props.language })
  }
  effect(() => {
    if (refreshOptions() && !props.locked && mode() === 'options') openOptions(offset())
  })
  function findOptions(text: string) {
    term.set(text)
    offset.set(0)
    choices.set(null)
    clearTimeout(inputTimer)
    inputTimer = setTimeout(() => refreshOptions.set(true), 240)
  }
  function findItem(text: string, immediate = false) {
    const item = itemPicker()
    if (!item || item.disabled) return
    active.set(item)
    optionGroup.set('')
    section.set('all')
    mode.set('options')
    findOptions(text)
    if (immediate && !props.locked) openOptions(0)
  }
  function toggleScope() {
    allStats.set(!allStats())
    if (mode() === 'options') openOptions(0, 'all')
  }
  function edit(item: FilterRow) {
    active.set(item)
    min.set(item.min ?? '')
    max.set(item.max ?? '')
    value.set(item.weight ?? item.value ?? '')
    term.set('')
    section.set('all')
    optionGroup.set('')
    if (item.kind === 'toggle') return mutate('set-toggle', { checked: !item.checked })
    if (item.kind === 'select' || (item.kind === 'choice' && !item.rangeToken)) return openOptions(0)
    mode.set('edit')
  }
  function selectedStat(option: FilterOption) {
    if (!option.statId) return
    const matches = view()?.rows.filter(row => row.kind === 'stat' && row.groupToken === active()?.groupToken && row.statId === option.statId)
    return matches?.length === 1 ? matches[0] : undefined
  }
  function choose(option: FilterOption) {
    if (mode() === 'add') return send('stat-group-add', { key: option.key })
    if (mode() === 'operator') return mutate('stat-group-operator', { key: option.key })
    if (active()?.kind === 'select') return mutate('set-select', { value: option.key })
    if (active()?.field === 'stats' && option.selected) {
      const stat = selectedStat(option)
      if (stat) send('stat-remove', { token: stat.token })
      return
    }
    if (active()?.field === 'items') return mutate('select', { key: option.key })
    mutate(option.selected ? 'deselect' : 'select', { key: option.key })
  }
  const validNumber = (s: string) => !s.trim() || (/^-?\d+(\.\d+)?$/.test(s.trim()) && Number.isFinite(Number(s)))
  const validRange = () => validNumber(min()) && validNumber(max()) && (!min().trim() || !max().trim() || Number(min()) <= Number(max()))
  const validEdit = () => validRange() && (active()?.weight == null || validNumber(value()))
  const monitorLabel = t('Search & monitor', '搜索并监控', '搜尋並監控', '검색 후 감시')
  function applyEdit(submit?: 'search' | 'monitor') {
    const item = active()
    if (!item || props.locked || !validEdit()) return
    const edits: Record<string, unknown>[] = []
    if (item.rangeToken && (min().trim() !== (item.min ?? '') || max().trim() !== (item.max ?? ''))) {
      edits.push({ action: item.kind === 'group' ? 'stat-group-range' : 'set-range', token: item.rangeToken,
        textRange: { min: min().trim(), max: max().trim() } })
    }
    if (hasValue() && value().trim() !== (item.weight ?? item.value ?? '')) {
      edits.push({ action: item.weight != null ? 'set-weight' : 'set-text', token: item.token, value: value().trim() })
    }
    if (submit) edits.push({ action: submit })
    if (!edits.length) return list()
    props.send(edits[0], edits.slice(1))
  }
  const label = (item: FilterRow) => {
    let suffix = item.value || ''
    if (item.min || item.max) suffix += ` ${item.min || '…'}–${item.max || '…'}`
    if (item.weight) suffix += ' × ' + item.weight
    if (item.checked) suffix += ' ✓'
    if (item.disabled) suffix += t(' (off)', '（停用）', '（停用）', ' (꺼짐)')
    if (scope().outside(item.statId)) suffix += t(' (outside scope)', '（范围外）', '（範圍外）', ' (범위 밖)')
    return item.label + (suffix ? ': ' + suffix.trim() : '')
  }
  const tabs = [
    ['items', t('Item search', '物品搜索', '物品搜尋', '아이템 검색')],
    ['conditions', t('Conditions', '条件筛选', '條件篩選', '조건 필터')],
    ['stats', t('Stats', '属性筛选', '屬性篩選', '속성')],
  ] as const
  const group = () => active()?.kind === 'group'
  const canToggle = () => group() || active()?.kind === 'stat'
  const hasValue = () => active()?.kind === 'text' || active()?.weight != null
  const options = () => (mode() === 'options' ? choices() : view())?.options ?? []
  const rowDescription = (item: FilterRow) => item.kind === 'stat'
    ? marketModifierDescription(props.language, item.statId, item.label.replace(/^#\d+ · /, '')) : undefined
  const optionDescription = (option: FilterOption) => option.description || (active()?.field === 'stats'
    ? marketModifierDescription(props.language, option.statId ?? option.label, option.label.replace(/^.*? · /, '')) : undefined)
  const locked = () => props.locked
  const itemSearch = () => tab() === 'items' && (mode() === 'list' || (mode() === 'options' && active()?.field === 'items'))
  const rarityLabels: Record<string, string> = {
    base: t('Base type', '底材', '基底', '기본 유형'), normal: t('Normal', '普通', '普通', '일반'),
    magic: t('Magic', '魔法', '魔法', '마법'), rare: t('Rare', '稀有', '稀有', '희귀'), unique: t('Unique', '暗金／传奇', '傳奇', '고유'),
  }
  return <View style={{ gap: 6 }}>
    <If when={mode() === 'list' || itemSearch()}>
      <View style={row}>
        {tabs.map(([key, text]) => <Action label={key === 'items' ? text : text + ' · ' + (view()?.active?.[key] ?? 0)}
          selected={tab() === key} disabled={locked()} onPress={() => changeTab(key)} />)}
      </View>
      <View style={row}>
        <Action label={t('Refresh filters', '刷新筛选', '重新整理篩選', '필터 새로고침')} disabled={locked()} onPress={() => send('view')} />
        <Action label={t('Clear filters', '清空筛选', '清除篩選', '필터 초기화')} disabled={locked() || !view()} onPress={() => send('clear')} />
        <Action label={t('Search marketplace', '搜索集市', '搜尋市集', '거래소 검색')} disabled={locked() || !view()} onPress={() => send('search')} />
        <If when={props.canMonitor}><Action label={monitorLabel} disabled={locked() || !view()} onPress={() => send('monitor')} /></If>
      </View>
    </If>
    <If when={itemSearch() && !!itemPicker()}>
      <View style={row}>
        <Caption value={itemPicker()?.value || t('No item selected', '尚未选择物品', '尚未選擇物品', '선택한 아이템 없음')} />
        <If when={!!itemPicker()?.selectedKey}>
          <Action label={t('Clear item', '清除物品', '清除物品', '아이템 지우기')} disabled={locked() || !!itemPicker()?.disabled}
            onPress={() => send('deselect', { token: itemPicker()?.token, key: itemPicker()?.selectedKey })} />
        </If>
      </View>
      <View style={row}>
        <Field label={t('Search item names or base types', '搜索物品名称或底材', '搜尋物品名稱或基底', '아이템 이름 또는 기본 유형 검색')}
          disabled={!!itemPicker()?.disabled || (locked() && mode() !== 'options')} value={term()} onChange={text => findItem(text)} onSubmit={() => findItem(term(), true)} />
        <Action label={t('Find items', '查找物品', '尋找物品', '아이템 찾기')} disabled={locked() || !!itemPicker()?.disabled} onPress={() => findItem(term(), true)} />
      </View>
      <Caption value={t('Search within', '搜索范围', '搜尋範圍', '검색 범위') + ' · ' +
        ([view()?.context?.categoryLabel, view()?.context?.rarityLabel].filter(Boolean).join(' · ') || t('All items', '全部物品', '全部物品', '모든 아이템'))} />
    </If>
    <If when={mode() === 'list'} else={<View style={row}>
      <Action label={t('Back to filters', '返回筛选', '返回篩選', '필터로 돌아가기')} disabled={locked()} onPress={back} />
      <Caption value={active()?.label ?? t('Add stat group', '新增属性组', '新增屬性組', '속성 그룹 추가')} />
      <If when={mode() === 'options' && active()?.field === 'stats'}>
        <Caption value={scopeLabel()} />
        <If when={!!scope().ids}><Action label={scopeToggle()} disabled={locked()} onPress={toggleScope} /></If>
      </If>
    </View>}>
      <If when={tab() === 'stats'}>
        <View style={row}>
          <Action label={t('Add stat group', '新增属性组', '新增屬性組', '속성 그룹 추가')} disabled={locked() || !view()?.options.length} onPress={() => mode.set('add')} />
          <Caption value={scopeLabel()} />
          <If when={!!scope().ids}><Action label={scopeToggle()} disabled={locked()} onPress={toggleScope} /></If>
          <If when={outside().length > 0}>
            <Action label={t('Remove outside stats', '移除范围外词缀', '移除範圍外詞綴', '범위 밖 속성 제거') + ` (${outside().length})`}
              disabled={locked()} onPress={() => send('prune', { statIds: outside() })} />
          </If>
        </View>
      </If>
      <If when={tab() === 'conditions' && headers().length > 1}>
        <View style={row}>
          {headers().map(header => <Action label={header.label} disabled={locked()} onPress={() => jumpTo(header)} />)}
        </View>
      </If>
      <List each={visibleRows()} ref={view => { filterList = view }} keyExtractor={(item: FilterRow) => item.token}
        estimatedItemSize={44} style={{ height: tab() === 'stats' ? 260 : 300 }}>
        {(item: () => FilterRow) => <View style={{ gap: 4 }}>
          <View style={row}>
            <If when={item().kind === 'section' || item().kind === 'group'}>
              <Action label={(isFolded(item()) ? '▸ ' : '▾ ') + label(item())} selected={true}
                onPress={() => folded.set({ ...folded(), [item().token]: !isFolded(item()) })} />
            </If>
            <If when={item().kind === 'section'} else={<Action label={item().kind === 'group' ? t('Edit group', '编辑组', '編輯群組', '그룹 편집') : label(item())}
              disabled={locked() || (!!item().disabled && !['stat', 'group'].includes(item().kind))}
              onPress={() => edit(item())} />}>
              <Action label={item().disabled ? t('Enable group', '启用组', '啟用群組', '그룹 활성화') : t('Disable group', '停用组', '停用群組', '그룹 비활성화')}
                disabled={locked()} onPress={() => send('group-toggle', { token: item().token })} />
              <Action label={t('Clear group', '清空该组', '清空該群組', '그룹 비우기')} disabled={locked()}
                onPress={() => send('group-remove', { token: item().token })} />
            </If>
          </View>
          <If when={rowDescription(item())}><Caption value={rowDescription(item())!} /></If>
        </View>}
      </List>
    </If>
    <If when={mode() === 'edit'}>
      <View style={row}>
        <If when={active()?.kind === 'choice'}>
          <Action label={t('Change choice', '更改选项', '變更選項', '선택 변경')} disabled={locked()} onPress={() => openOptions(0)} />
        </If>
        <If when={group()}>
          <Action label={t('Change operator', '切换组运算', '切換群組運算', '그룹 연산자 변경')} disabled={locked()} onPress={() => mode.set('operator')} />
        </If>
        <If when={canToggle()}>
          <Action label={active()?.disabled ? t('Enable filter', '启用筛选', '啟用篩選', '필터 활성화') : t('Disable filter', '停用筛选', '停用篩選', '필터 비활성화')}
            disabled={locked()} onPress={() => mutate(group() ? 'stat-group-toggle' : 'stat-toggle')} />
          <Action label={t('Remove filter', '删除筛选', '刪除篩選', '필터 삭제')} disabled={locked() || (group() && !active()?.removable)}
            onPress={() => mutate(group() ? 'stat-group-remove' : 'stat-remove')} />
        </If>
      </View>
      <If when={!!active()?.rangeToken}>
        <View style={row}>
          <Field label={t('Filter minimum', '筛选下限', '篩選下限', '필터 최솟값')} value={min()} onChange={min.set} disabled={locked()} />
          <Field label={t('Filter maximum', '筛选上限', '篩選上限', '필터 최댓값')} value={max()} onChange={max.set} disabled={locked()} />
          <If when={tiers().length > 0}>
            <Action label={t('Choose tier range', '选择 T 级范围', '選擇 T 級範圍', 'Tier 범위 선택')}
              disabled={locked() || !!active()?.disabled} onPress={() => mode.set('tiers')} />
          </If>
          <If when={!validRange()}><Caption value={t('Check the numbers and their order.', '请检查数值和上下限顺序。', '請檢查數值和上下限順序。', '숫자와 범위를 확인하세요.')} /></If>
        </View>
      </If>
      <If when={hasValue()}>
        <View style={row}>
          <Field label={active()?.weight != null ? t('Stat weight', '词缀权重', '詞綴權重', '속성 가중치') : t('Filter text', '筛选文本', '篩選文字', '필터 텍스트')}
            value={value()} onChange={value.set} disabled={locked()} />
        </View>
      </If>
      <If when={hasValue() || !!active()?.rangeToken}>
        <View style={row}>
          <Action label={t('Apply filters', '应用筛选', '套用篩選', '필터 적용')} disabled={locked() || !validEdit()} onPress={() => applyEdit()} />
          <Action label={t('Apply and search', '应用并搜索', '套用並搜尋', '적용 후 검색')} disabled={locked() || !validEdit()} onPress={() => applyEdit('search')} />
          <If when={props.canMonitor}><Action label={monitorLabel} disabled={locked() || !validEdit()} onPress={() => applyEdit('monitor')} /></If>
        </View>
      </If>
    </If>
    <If when={mode() === 'tiers'}>
      <List each={tiers()} keyExtractor={(tier: MarketStatTier) => tier.id} estimatedItemSize={39} style={{ height: 206 }}>
        {(tier: () => MarketStatTier) => <View style={row}>
          <Action label={`T${tier().tier} · ${tier().searchMin}–${tier().searchMax} · ${tier().text.replace(/\s*\n\s*/g, ' / ')}`}
            disabled={locked()} onPress={() => send('set-range', { token: active()?.rangeToken,
              textRange: { min: String(tier().searchMin), max: String(tier().searchMax) } })} />
        </View>}
      </List>
    </If>
    <If when={mode() === 'options'}>
      <View style={row}>
        <If when={!itemSearch()}>
          <Field label={t('Find option', '查找选项', '尋找選項', '옵션 찾기')} value={term()} onChange={findOptions} onSubmit={() => { if (!locked()) openOptions(0) }} />
          <Action label={t('Find options', '查找候选项', '尋找候選項', '옵션 검색')} disabled={locked()} onPress={() => openOptions(0)} />
        </If>
        <Action label={t('Previous options', '上一页选项', '上一頁選項', '이전 옵션')} disabled={locked() || offset() === 0} onPress={() => openOptions(offset() - 30)} />
        <Caption value={`${offset() + (choices()?.options.length ? 1 : 0)}–${offset() + (choices()?.options.length ?? 0)} / ${choices()?.total ?? 0}`} />
        <Action label={t('Next options', '下一页选项', '下一頁選項', '다음 옵션')} disabled={locked() || offset() + 30 >= (choices()?.total ?? 0)} onPress={() => openOptions(offset() + 30)} />
      </View>
      <If when={(choices()?.groups?.length ?? 0) > 1}>
        <View style={row}>
          {['', ...(choices()?.groups ?? [])].map(name => <Action label={name || t('All categories', '全部分类', '全部分類', '모든 분류')}
            selected={optionGroup() === name} disabled={locked()} onPress={() => { optionGroup.set(name); openOptions(0, 'all') }} />)}
        </View>
      </If>
      <If when={choices()?.total === 0 && !locked()}>
        <Caption value={t('No matches. Try another keyword or filter.', '没有匹配项，请调整关键词或筛选条件。', '沒有符合項目，請調整關鍵字或篩選條件。', '일치하는 항목이 없습니다. 검색어나 필터를 변경하세요.')} />
      </If>
      <If when={!!choices()?.counts}>
        <View style={row}>
          <Action label={t('All', '全部', '全部', '전체')} selected={section() === 'all'} disabled={locked()} onPress={() => openOptions(0, 'all')} />
          {(Object.keys(sectionNames) as StatSection[]).map(part => <If when={uniqueScope() === (part === 'unique' || part === 'implicit')}>
            <Action selected={section() === part} disabled={locked()}
              label={`${sectionNames[part]} (${choices()?.counts?.[part] ?? 0})`} onPress={() => openOptions(0, part)} />
          </If>)}
          <Action label={collapsed() ? t('Expand section', '展开分区', '展開分區', '섹션 펼치기') : t('Collapse section', '折叠分区', '摺疊分區', '섹션 접기')}
            disabled={locked()} onPress={() => collapsed.set(!collapsed())} />
        </View>
      </If>
    </If>
    <If when={(mode() === 'options' && !collapsed()) || mode() === 'add' || mode() === 'operator'}>
      <List each={options()} ref={view => { optionList = view }} keyExtractor={(option: FilterOption, index: number) => index + ':' + option.key} estimatedItemSize={39}
        style={{ height: mode() === 'options' && choices()?.counts ? 164 : 206 }}>
        {(option: () => FilterOption) => <View style={{ gap: 4 }}>
          <View style={row}>
            <Action label={(option().selected ? '✓ ' : '') + option().label} selected={!!option().selected}
              disabled={locked() || !!option().disabled || (!!option().selected && active()?.field === 'stats' && !selectedStat(option()))}
              onPress={() => choose(option())} />
            <If when={!!option().rarity}><Caption value={rarityLabels[option().rarity!] ?? ''} /></If>
          </View>
          <If when={optionDescription(option())}><Caption value={optionDescription(option())!} /></If>
        </View>}
      </List>
    </If>
  </View>
}
