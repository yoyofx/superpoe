import { cleanup, computed, host, Scroll, signal, View } from 'nsh'
import type { MarketRealm } from '@/types/market'
import { AgentEquipmentSlotPicker, type AgentCandidateOrigin } from './AgentEquipmentComparison'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'
import type { EquipmentDetail, EquipmentLibrary } from './LocalEquipmentPage'
import type { FavoriteDetail, MarketFavorites } from './MarketFavoriteLibrary'

type LibraryScope = 'custom' | 'build' | MarketRealm
type Folder = EquipmentLibrary['folders'][number]
type Candidate = { id: string; name: string; baseType: string; folderId: string | null }

export async function readLibrary(scope: LibraryScope) {
  if (scope === 'custom' || scope === 'build') {
    const { items, folders } = await host.call(`equipment.${scope}.list`) as EquipmentLibrary
    return { scope, items: items.filter(item => !item.archived), folders }
  }
  const { realm, items, folders } = await host.call('equipment.market.list', { realm: scope }) as MarketFavorites
  if (realm !== scope) throw new Error('Wrong marketplace realm')
  return { scope, items: items.filter(item => item.normalized && !item.archived)
    .map(({ listingId, name, baseType, folderId }) => ({ id: listingId, name, baseType, folderId })), folders }
}

export function folderName(folders: Folder[], id: string | null): string {
  const path: string[] = []
  let folder = folders.find(entry => entry.id === id)
  while (folder && path.length < folders.length) {
    path.unshift(folder.name)
    const parentId = folder.parentId
    folder = folders.find(entry => entry.id === parentId)
  }
  return path.join(' / ')
}

export async function readCandidate(scope: LibraryScope, item: Candidate) {
  if (scope === 'custom' || scope === 'build') {
    const detail = await host.call(`equipment.${scope}.read`, { id: item.id }) as EquipmentDetail
    const { summary, raw } = detail
    if (summary.id !== item.id || summary.archived || summary.folderId !== item.folderId
      || summary.name !== item.name || summary.baseType !== item.baseType || !raw) throw new Error('Equipment candidate changed')
    const builds = [...new Set(detail.sources.flatMap(source => source.buildName ? [source.buildName] : []))]
    return { raw, context: builds.join(', ') }
  }
  const detail = await host.call('equipment.market.read', { realm: scope, listingId: item.id }) as FavoriteDetail
  if (detail.realm !== scope || detail.listingId !== item.id || detail.archived || detail.folderId !== item.folderId || !detail.raw) {
    throw new Error('Marketplace candidate changed')
  }
  return { raw: detail.raw, context: detail.league }
}

export function AgentEquipmentLibrary(props: {
  t: Translate; slots: string[]; disabled: boolean; submit: (slot: string, raw: string[], origins: AgentCandidateOrigin[]) => void
}) {
  const { t } = props
  const scopeNames: Record<LibraryScope, () => string> = {
    custom: () => t('Custom equipment', '自定义装备', '自訂裝備', '사용자 지정 장비'),
    build: () => t('Build equipment library', '构筑装备库', '構築裝備庫', '빌드 장비 보관함'),
    global: () => t('Global market favorites', '国际服集市收藏', '國際服市集收藏', '글로벌 거래소 즐겨찾기'),
    cn: () => t('China market favorites', '国服集市收藏', '國服市集收藏', '중국 거래소 즐겨찾기'),
  }
  const requestedScope = signal<LibraryScope | null>(null)
  const library = signal<Awaited<ReturnType<typeof readLibrary>> | null>(null)
  const folder = signal<string | null>(null)
  const query = signal('')
  const slot = signal('')
  const selected = signal<string[]>([])
  const pending = signal(false)
  const failed = signal(false)
  let request = 0
  cleanup(() => { request += 1 })

  const locked = () => props.disabled || pending()
  const matches = computed(() => {
    const text = query().trim().toLowerCase()
    if (!text) return []
    return library()?.items.filter(item => (!folder() || item.folderId === folder())
      && [item.name, item.baseType].some(value => value.toLowerCase().includes(text))) ?? []
  })
  const maxResults = 12

  async function authorize(scope: LibraryScope) {
    if (locked()) return
    const ticket = ++request
    requestedScope.set(scope)
    pending.set(true)
    failed.set(false)
    selected.set([])
    folder.set(null)
    library.set(null)
    try {
      const next = await readLibrary(scope)
      if (ticket === request) library.set(next)
    } catch {
      if (ticket === request) failed.set(true)
    } finally { if (ticket === request) pending.set(false) }
  }

  function toggle(id: string) {
    if (locked()) return
    const previous = selected()
    selected.set(previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id].slice(0, 3))
  }

  const canSubmit = () => !locked() && props.slots.includes(slot()) && selected().length >= 2
  async function submit() {
    const current = library()
    if (!current || !canSubmit()) return
    const eligible = matches().slice(0, maxResults)
    const candidates = selected().flatMap(id => eligible.filter(item => item.id === id))
    if (candidates.length !== selected().length) return
    const targetSlot = slot()
    const ticket = ++request
    failed.set(false)
    pending.set(true)
    try {
      const details = await Promise.all(candidates.map(item => readCandidate(current.scope, item)))
      if (ticket !== request || props.disabled) return
      const origins = candidates.map((item, index) => ({ name: item.name || item.baseType,
        source: [scopeNames[current.scope](), folderName(current.folders, item.folderId), details[index].context].filter(Boolean).join(' · ') }))
      props.submit(targetSlot, details.map(item => item.raw), origins)
    } catch {
      if (ticket === request) { selected.set([]); failed.set(true) }
    } finally { if (ticket === request) pending.set(false) }
  }

  return <View style={{ gap: 6 }}>
    <Caption value={t('Authorize one equipment source for this comparison.', '授权本次比较使用一个装备来源。', '授權本次比較使用一個裝備來源。', '이번 비교에 사용할 장비 출처 하나를 허용하세요.')} />
    <View style={row}>
      {(Object.keys(scopeNames) as LibraryScope[]).map(scope => <Action
        label={t('Authorize: ', '授权：', '授權：', '허용: ') + scopeNames[scope]()}
        selected={requestedScope() === scope} disabled={locked()} onPress={() => void authorize(scope)} />)}
    </View>
    <If when={pending()}><Caption value={t('Reading the authorized equipment library…', '正在读取已授权装备库…', '正在讀取已授權裝備庫…', '허용된 장비 보관함을 읽는 중…')} /></If>
    <If when={failed()}><Caption value={t('Could not read the selected candidates. Reopen the source and try again.', '无法读取所选候选，请重新授权来源后再试。', '無法讀取所選候選，請重新授權來源後再試。', '선택한 후보를 읽을 수 없습니다. 출처를 다시 허용하세요.')} /></If>
    <If when={library()}>
      <Caption value={t('Authorized source: ', '已授权来源：', '已授權來源：', '허용된 출처: ') + scopeNames[library()!.scope]()} />
      <If when={library()!.folders.length}>
        <Scroll style={{ height: 52 }}>
          <View style={row}>
            <Action label={t('All folders in source', '该来源的全部目录', '該來源的全部目錄', '출처의 모든 폴더')}
              selected={folder() === null} disabled={locked()} onPress={() => { folder.set(null); selected.set([]) }} />
            {library()!.folders.map(entry => <Action label={t('Folder: ', '目录：', '目錄：', '폴더: ') + folderName(library()!.folders, entry.id)}
              selected={folder() === entry.id} disabled={locked()} onPress={() => { folder.set(entry.id); selected.set([]) }} />)}
          </View>
        </Scroll>
      </If>
      <Field label={t('Filter library candidates', '筛选装备库候选', '篩選裝備庫候選', '장비 보관함 후보 필터')}
        value={query()} disabled={locked()} onChange={value => { query.set(value); selected.set([]) }} />
      <If when={query().trim()}>
        <Caption value={t('Matching candidates: ', '匹配候选：', '相符候選：', '일치하는 후보: ') + matches().length + ' · '
          + t('Selected: ', '已选：', '已選：', '선택: ') + selected().length + '/3'} />
        <If when={matches().length}>
          <Scroll style={{ height: 80 }}>
            <View style={row}>
              {matches().slice(0, maxResults).map(item => <Action label={t('Candidate: ', '候选：', '候選：', '후보: ') + (item.name || item.baseType)}
                selected={selected().includes(item.id)} disabled={locked() || (selected().length === 3 && !selected().includes(item.id))}
                onPress={() => toggle(item.id)} />)}
            </View>
          </Scroll>
        </If>
      </If>
      <Caption value={t('Select two or three candidates and one slot in the current build.', '选两到三件候选和当前构筑的一个槽位。', '選兩到三件候選和目前構築的一個欄位。', '후보 2~3개와 현재 빌드의 슬롯 하나를 선택하세요.')} />
      <AgentEquipmentSlotPicker t={t} slots={props.slots} slot={slot()} disabled={locked()} select={slot.set} />
      <Action label={t('Compare library candidates', '试穿并比较装备库候选', '試穿並比較裝備庫候選', '장비 보관함 후보 착용 비교')}
        disabled={!canSubmit()} onPress={() => void submit()} />
    </If>
  </View>
}
