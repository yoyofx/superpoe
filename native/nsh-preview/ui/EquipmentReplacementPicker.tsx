import { cleanup, computed, signal, View } from 'nsh'
import { matchesEquipmentLibrarySearch, normalizeEquipmentLibraryQuery } from '@/engine/equipmentLibrarySearch'
import type { ActiveBuildSession } from '@/engine/pobBuildSession'
import type { MarketRealm } from '@/types/market'
import type { AgentEquipmentResult } from '@/types/agent'
import { AgentEquipmentReport, snapshotEquipmentComparison } from './AgentEquipmentComparison'
import { folderName, readCandidate, readLibrary } from './AgentEquipmentLibrary'
import { readSearchIndex } from './equipmentSearch'
import type { EquipmentTrialTarget } from './equipmentTrial'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

type Scope = Parameters<typeof readLibrary>[0]
type Candidate = Parameters<typeof readCandidate>[1]
type Catalog = { scope: Scope; items: Candidate[]; index: Map<string, string[]>; folders: Awaited<ReturnType<typeof readLibrary>>['folders'] }
type Preview = { item: Candidate; raw: string; result?: AgentEquipmentResult; target?: EquipmentTrialTarget }

export interface ReplacementContext {
  session: ActiveBuildSession
  realm: MarketRealm
  name: string
  onApply: (target: EquipmentTrialTarget) => boolean
}

type JewelContext = Omit<ReplacementContext, 'onApply'> & { onBindJewel: (raw: string) => boolean }

export function EquipmentReplacementPicker(props: {
  t: Translate; context: ReplacementContext | JewelContext; slot: string; locked: boolean; close: () => void
}) {
  const { t, slot, context } = props
  const { session, realm } = context
  const jewel = 'onBindJewel' in context
  const revision = session.revision
  const scope = signal<Scope>('build')
  const catalog = signal<Catalog | null>(null)
  const query = signal('')
  const offset = signal(0)
  const preview = signal<Preview | null>(null)
  const pending = signal(false)
  const error = signal('')
  const pageSize = 8
  let request: AbortController | undefined
  const sources: [Scope, string][] = [
    ['build', t('Build items', '构筑装备', '構築裝備', '빌드 장비')],
    ['custom', t('Custom items', '自定义装备', '自訂裝備', '사용자 지정 장비')],
    [realm, realm === 'cn' ? t('China favorites', '国服收藏', '國服收藏', '중국 즐겨찾기') : t('Global favorites', '国际服收藏', '國際服收藏', '글로벌 즐겨찾기')],
  ]
  cleanup(() => request?.abort())
  const matches = computed(() => {
    const data = catalog()
    const term = normalizeEquipmentLibraryQuery(query())
    return data?.items.filter(item => matchesEquipmentLibrarySearch(data.index.get(item.id) ?? [], term)) ?? []
  })
  const locked = () => props.locked || pending()
  const current = () => session === props.context.session && props.context.realm === realm && slot === props.slot && session.revision === revision
  const changed = () => t('Build or candidate changed. Choose again.', '构筑或候选装备已更改，请重新选择。', '構築或候選裝備已變更，請重新選擇。', '빌드 또는 후보가 변경되었습니다. 다시 선택하세요.')

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    request?.abort()
    const task = new AbortController()
    request = task
    error.set('')
    pending.set(true)
    try { await action(task.signal) } catch {
      if (!task.signal.aborted) {
        preview.set(null)
        error.set(changed())
      }
    } finally { if (!task.signal.aborted) pending.set(false) }
  }

  function load(next: Scope) {
    scope.set(next)
    catalog.set(null)
    preview.set(null)
    offset.set(0)
    void run(async signal => {
      const { items, folders } = await readLibrary(next)
      if (signal.aborted) return
      const index = await readSearchIndex({ items, folders,
        scope: next === 'build' || next === 'custom' ? { root: next } : { root: 'market', realm: next },
      }, () => !signal.aborted, jewel ? 'Jewel Socket' : slot)
      if (!signal.aborted) catalog.set({ scope: next, items: items.filter(item => index.has(item.id)), index, folders })
    })
  }
  load('build')

  function select(item: Candidate) {
    const data = catalog()
    if (!data || locked() || !current()) return
    preview.set(null)
    void run(async signal => {
      const { raw } = await readCandidate(data.scope, item)
      if (signal.aborted || !current()) return
      if (jewel) {
        preview.set({ item, raw })
        return
      }
      const { compare, itemSet } = snapshotEquipmentComparison(session.object.toXml(), revision, context.name)
      const { observed, canonicalRaw } = await compare(raw, signal, slot)
      if (signal.aborted || !current()) return
      const eligible = observed.status === 'equipment' && observed.evidence.slots.find(entry => entry.id === slot)
      if (eligible && observed.status === 'equipment' && canonicalRaw && itemSet) {
        preview.set({ item, raw, result: { ...observed, evidence: { ...observed.evidence, slots: [eligible] } },
          target: { session, revision, slotName: slot, itemSetId: itemSet.id, raw: canonicalRaw } })
      } else {
        preview.set({ item, raw, result: observed.status === 'equipment-error' ? observed : { status: 'equipment-error', reason: 'no-valid-slot' } })
      }
    })
  }

  function confirm() {
    const selected = preview()
    const target = selected?.target
    if (!selected || (!jewel && !target) || locked() || !current()) return
    void run(async signal => {
      const { raw } = await readCandidate(scope(), selected.item)
      if (signal.aborted || !current() || props.locked) return
      const applied = raw === selected.raw && (jewel ? context.onBindJewel(raw) : target && context.onApply(target))
      if (!applied) {
        preview.set(null)
        error.set(changed())
      } else props.close()
    })
  }

  return <View style={{ gap: 8, backgroundColor: '#191a14', padding: 10, borderRadius: 6 }}>
    <View style={row}>
      <Caption value={t('Replace in ', '替换目标：', '取代目標：', '교체 대상: ') + context.name + ' · ' + slot} />
      <Action label={t('Cancel replacement', '取消替换', '取消取代', '교체 취소')} onPress={props.close} />
    </View>
    <View style={row}>
      {sources.map(([key, label]) => <Action label={label} selected={scope() === key} disabled={props.locked} onPress={() => load(key)} />)}
      <Field label={t('Search replacements', '搜索替换装备', '搜尋替代裝備', '교체 장비 검색')} value={query()} disabled={locked()}
        onChange={text => { query.set(text); offset.set(0); preview.set(null) }} />
    </View>
    <If when={pending()}><Caption value={t('Checking equipment…', '正在核对装备…', '正在檢查裝備…', '장비 확인 중…')} /></If>
    <If when={error()}><Caption color="#fed394" value={error()} /></If>
    <If when={catalog()}>
      <View style={row}>
        <Caption value={t('Slot matches: ', '匹配槽位：', '相符欄位：', '슬롯 일치: ') + matches().length} />
        <If when={matches().length > pageSize}>
          <Action label={t('Previous items', '上一页', '上一頁', '이전')} disabled={locked() || offset() === 0} onPress={() => { offset.set(offset() - pageSize); preview.set(null) }} />
          <Action label={t('Next items', '下一页', '下一頁', '다음')} disabled={locked() || offset() + pageSize >= matches().length} onPress={() => { offset.set(offset() + pageSize); preview.set(null) }} />
        </If>
      </View>
      <View style={row}>
        {matches().slice(offset(), offset() + pageSize).map(item => <Action disabled={locked()} selected={preview()?.item.id === item.id}
          label={[item.name, item.baseType, folderName(catalog()?.folders ?? [], item.folderId)].filter(Boolean).join(' · ')} onPress={() => select(item)} />)}
      </View>
    </If>
    <If when={preview()}>
      <If when={preview()?.result}><AgentEquipmentReport t={t} slot={slot} candidates={[preview()!.result!]} single /></If>
      <If when={jewel || preview()?.target}>
        <Caption value={t('Only the current draft changes. Save the build separately.', '只修改当前构筑草稿，请另行保存构筑。', '只修改目前構築草稿，請另行儲存。', '현재 초안만 변경됩니다. 빌드를 따로 저장하세요.')} />
        <Action label={jewel ? t('Confirm jewel binding', '确认绑定珠宝', '確認綁定珠寶', '주얼 장착 확인') : t('Confirm slot replacement', '确认替换槽位', '確認取代欄位', '슬롯 교체 확인')} onPress={confirm} disabled={locked()} />
      </If>
      <Caption value={preview()?.raw ?? ''} />
    </If>
  </View>
}
