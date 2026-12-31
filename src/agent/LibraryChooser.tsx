import { useState, useEffect, useRef, useMemo } from 'react'
import type { EquipmentLibraryEntry as Entry, EquipmentCollectionRoot as Root } from '@/types/market'
import type { AgentBuildSlot } from '@/types/agent'
import { fitsEquipmentLibrarySlot } from '@/engine/equipmentLibrarySlot'
import { isPobItemClipboard, MAX_AGENT_ITEM_LENGTH } from './core/pobItemInput'
import { localizeSlotLabel } from '@/equipmentDifference/components/EquipmentDifferenceTooltip'
import {
  Archive,
  Check,
  ChevronRight,
  CircleAlert,
  Folder,
  Layers3,
  LoaderCircle,
  Package,
  Search,
  Shirt,
  Store,
  X,
} from 'lucide-react'
import {
  equipmentItemName,
  equipmentItemBaseType,
  EquipmentItemInspector,
  translateEquipmentItemName,
} from '@/components/equipment/EquipmentItemInspector'
import { equipmentLibrarySearchText } from '@/engine/equipmentLibraryQuery'
import { loadItemIconIndex, resolveItemIconName, type ItemIconIndex } from '@/engine/itemIcons'
import { useResultText } from './resultText'
import { slotsByName } from './core/conversation'
import './libraryChooser.css'

export type PickedItem = Pick<Entry, 'id' | 'updatedAt' | 'collectionRoot'> & { raw: string; slot: string }
export async function checkPicked(items: (PickedItem | undefined)[], slot: string) {
  const selected = items.filter((i): i is PickedItem => !!i)
  if (!selected.length) return true
  const all = await window.pob2Market?.listLibrary({})
  return (
    !!all &&
    selected.every((s) =>
      all.some(
        (i) =>
          !i.archived &&
          i.id === s.id &&
          i.updatedAt === s.updatedAt &&
          i.collectionRoot === s.collectionRoot &&
          i.item.raw.trim() === s.raw &&
          s.slot === slot &&
          fitsEquipmentLibrarySlot(i, slot),
      ),
    )
  )
}

type Props = {
  slots: AgentBuildSlot[]
  initial: string
  question: string
  attached: (PickedItem | undefined)[]
  accept: (rows: PickedItem[], slot: string) => void
  close: () => void
}
export default function LibraryChooser({ slots, initial, question, attached, accept, close }: Props) {
  const { lang, l, locale } = useResultText()
  const ref = useRef<HTMLDialogElement>(null)
  const [root, setRoot] = useState<Root | 'all'>('all')
  const [query, search] = useState('')
  const [items, load] = useState<Entry[]>()
  const [icons, setIcons] = useState<ItemIconIndex | null>(null)
  const [picked, select] = useState<Entry[]>([])
  const destination = useRef<HTMLDivElement>(null)
  const [focus, inspect] = useState('')
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const [retry, refresh] = useState(0)
  const [showExcluded, show] = useState(false)
  const [limit, more] = useState(50)
  const [slot, setSlot] = useState(() => {
    if (initial) return initial
    const matched = Object.entries(slotsByName).filter(
      ([k, re]) => slots.some((s) => s.name === k) && re.test(question),
    )
    return matched.length === 1 ? matched[0][0] : ''
  })
  const fixed = attached.some(Boolean)
  const total = attached.length + picked.length
  const current = slots.find((s) => s.name === slot)
  const slotLabel = (name: string) => localizeSlotLabel(name, lang)
  const name = (row: Entry) => equipmentItemName(row.view, lang) || equipmentItemBaseType(row.view, lang)
  const roots = [
    ['all', l('All', '全部', '全部', '전체'), Archive],
    ['build', l('Builds', '构筑装备', '流派裝備', '빌드'), Layers3],
    ['market', l('Favorites', '集市收藏', '市集收藏', '거래소 즐겨찾기'), Store],
    ['custom', l('Custom', '自定义', '自訂', '사용자 지정'), Folder],
  ] as const
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    let live = true
    report('')
    void loadItemIconIndex()
      .then((v) => {
        if (live) setIcons(v)
      })
      .catch(() => {})
    void window.pob2Market?.listLibrary({}).then(
      (entries) => {
        if (live) load(entries.filter((i) => !i.archived))
      },
      () => {
        if (live)
          report(l('Could not load library', '读取装备仓库失败', '讀取裝備倉庫失敗', '보관함 불러오기 실패'))
      },
    )
    return () => {
      live = false
    }
  }, [retry])
  const rows = useMemo(
    () =>
      items?.map((item) => {
        const legal = slots.filter((s) => fitsEquipmentLibrarySlot(item, s.name))
        const valid = isPobItemClipboard(item.item.raw) && item.item.raw.length <= MAX_AGENT_ITEM_LENGTH
        const base = equipmentItemBaseType(item.view, lang)
        const title = name(item)
        const text = [title, base, equipmentLibrarySearchText(item), ...(item.tags || []), item.note]
          .join(' ')
          .toLowerCase()
        return { item, legal, valid, base, title, text }
      }) ?? [],
    [items, slots, lang],
  )
  const words = query.toLowerCase().trim().split(/\s+/)
  const matching = rows.filter(
    (r) => (root === 'all' || r.item.collectionRoot === root) && words.every((w) => r.text.includes(w)),
  )
  const available = matching.filter(
    (r) => r.valid && r.legal.length && (!slot || r.legal.some((s) => s.name === slot)),
  )
  const visible = showExcluded ? matching : available
  const active = visible.find((r) => r.item.id === focus) ?? visible[0]
  const offer = active?.item.sources.find((s) => s.kind === 'market-favorite')
  const unsupported = active?.item.view.modifiers.filter((m) => m.unsupported).length || 0
  const chosen = (item: Entry) => picked.some((p) => p.id === item.id)
  const reason = (row: (typeof rows)[number]) => {
    if (attached.some((a) => a?.id === row.item.id))
      return l('Already attached', '已在对话中', '已在對話中', '이미 첨부됨')
    if (!row.valid)
      return l(
        'Unsupported item text',
        '装备文本格式不支持试穿',
        '裝備文字格式不支援試穿',
        '지원되지 않는 형식',
      )
    if (!row.legal.length)
      return l(
        'No matching slot',
        '当前构筑没有可试穿的位置',
        '目前流派沒有可試穿的位置',
        '사용 가능한 슬롯 없음',
      )
    if (slot && !row.legal.some((s) => s.name === slot))
      return l('Different slot', '替换部位不同', '替換部位不同', '다른 부위')
    return ''
  }
  function toggle(row: (typeof rows)[number], target: string) {
    if (busy) return
    inspect(row.item.id)
    report('')
    if (chosen(row.item)) {
      select(picked.filter((p) => p.id !== row.item.id))
      if (picked.length === 1 && !fixed && !initial) setSlot('')
      return
    }
    if (!target && row.legal.length > 1) {
      requestAnimationFrame(() => {
        destination.current?.scrollIntoView({ block: 'nearest' })
        destination.current?.querySelector('button')?.focus({ preventScroll: true })
      })
      return
    }
    if (total >= 3 || reason(row) || !row.legal.some((s) => s.name === target)) return
    setSlot(target)
    select([...picked, row.item])
  }
  async function confirm() {
    if (!current || !picked.length || busy) return
    const selected = picked.map(({ id, collectionRoot, updatedAt, item }) => ({
      id,
      collectionRoot,
      updatedAt,
      slot,
      raw: item.raw.trim(),
    }))
    wait(true)
    try {
      if (!(await checkPicked(selected, slot)))
        return report(
          l(
            'Items changed. Reload the library.',
            '装备已变化，请刷新后重选。',
            '裝備已變更，請重新整理。',
            '장비가 변경되었습니다. 새로고침하세요.',
          ),
        )
      if (ref.current?.open) accept(selected, slot)
    } catch {
      report(
        l('Could not verify items', '无法核对装备，请重试。', '無法核對裝備，請重試。', '장비 확인 실패'),
      )
    } finally {
      wait(false)
    }
  }
  function equipped(s: AgentBuildSlot) {
    const [rarity = '', first = '', second = ''] = s.raw.split(/\r?\n/)
    const icon = resolveItemIconName(first, icons) || resolveItemIconName(second, icons)
    const text = s.itemName
      ? translateEquipmentItemName(s.itemName, rarity.replace(/^Rarity:\s*/i, ''), lang)
      : empty
    return (
      <>
        <span className="try-current-icon">{icon ? <img alt="" src={icon} /> : <Shirt />}</span>
        <span className="try-current-name" title={text}>
          <b>{slotLabel(s.name)}</b>
          {text}
        </span>
      </>
    )
  }
  const empty = l('Empty', '空槽', '空欄位', '빈 슬롯')
  const group = l('Choose a slot', '选择替换位置', '選擇替換位置', '교체 위치 선택')
  const remove = l('Remove', '移除', '移除', '제거')
  const add = l('Select', '选择', '選取', '선택')
  return (
    <dialog
      className="try-picker"
      aria-labelledby="try-title"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close()
      }}
    >
      <div className="try-shell">
        <div className="try-title">
          <Shirt />
          <h2 id="try-title">{l('Try equipment', '仓库试穿', '倉庫試穿', '장비 비교')}</h2>
          <span>
            {l(
              'Compare up to 3 items in the same slot',
              '同一部位最多选 3 件，原构筑保持不变',
              '同一部位最多 3 件，保留原流派',
              '같은 부위 최대 3개 · 원본 유지',
            )}
          </span>
          <button aria-label={l('Close', '关闭', '關閉', '닫기')} disabled={busy} onClick={close}>
            <X />
          </button>
        </div>
        <div className="try-body">
          <div className="try-catalog">
            <div className="try-tabs">
              {roots.map(([id, title, Icon]) => (
                <button
                  key={id}
                  aria-pressed={root === id}
                  onClick={() => {
                    setRoot(id)
                    inspect('')
                    more(50)
                  }}
                >
                  <Icon />
                  {title}
                </button>
              ))}
            </div>
            <div className="try-controls">
              <label>
                <Search />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    search(e.target.value)
                    inspect('')
                    more(50)
                  }}
                  placeholder={l(
                    'Search items and modifiers',
                    '搜索装备、底材或词缀',
                    '搜尋裝備、基底或詞綴',
                    '장비 및 속성 검색',
                  )}
                />
              </label>
              <select
                aria-label={group}
                value={slot}
                disabled={fixed || !!picked.length}
                onChange={(e) => {
                  setSlot(e.target.value)
                  inspect('')
                  more(50)
                }}
              >
                <option value="">{l('All slots', '全部部位', '全部部位', '모든 부위')}</option>
                {slots
                  .filter((s) => rows.some((r) => r.legal.includes(s)) || s.name === slot)
                  .map((s) => (
                    <option key={s.name} value={s.name}>
                      {slotLabel(s.name)}
                    </option>
                  ))}
              </select>
            </div>
            <div className="try-count">
              <span>
                {l('Available', '可试穿', '可試穿', '사용 가능')} {available.length}
              </span>
              {matching.length > available.length && (
                <button
                  onClick={() => {
                    show(!showExcluded)
                    inspect('')
                  }}
                >
                  {showExcluded
                    ? l('Only compatible', '只看可试穿', '只看可試穿', '사용 가능만')
                    : l('Show excluded', '查看不适用', '查看不適用', '제외 항목 보기') +
                      ' · ' +
                      (matching.length - available.length)}
                </button>
              )}
            </div>
            <div className="try-list" key={root + query + slot + showExcluded}>
              {!items && !error && <LoaderCircle className="animate-spin" />}
              {items && !visible.length && (
                <div className="try-empty">
                  <Package />
                  {l('No matches', '没有匹配的装备', '沒有符合的裝備', '일치하는 장비 없음')}
                  <button
                    onClick={() => {
                      search('')
                      setRoot('all')
                      if (!fixed && !picked.length) setSlot('')
                      show(true)
                    }}
                  >
                    {l('View all', '查看全部装备', '查看全部裝備', '전체 보기')}
                  </button>
                </div>
              )}
              {visible.slice(0, limit).map((row) => {
                const { item: i, title, base, legal } = row
                const icon =
                  resolveItemIconName(i.view.name, icons) ||
                  resolveItemIconName(i.view.baseType, icons) ||
                  i.view.iconUrl
                const selected = chosen(i)
                const why = reason(row)
                const target = slot || (legal.length === 1 ? legal[0].name : '')
                const ambiguous = !target && !why
                return (
                  <div key={i.id} className="try-row" data-current={active === row} data-selected={selected}>
                    <button className="try-view" aria-pressed={active === row} onClick={() => inspect(i.id)}>
                      <span className="try-art">
                        {icon && (
                          <img
                            key={icon}
                            src={icon}
                            alt=""
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.hidden = true
                            }}
                          />
                        )}
                        <Package />
                      </span>
                      <span className="try-name" title={title}>
                        <strong data-rarity={i.view.rarity.toLowerCase()}>{title}</strong>
                        <small>
                          {base !== title && base + ' · '}
                          {roots.find(([key]) => key === i.collectionRoot)?.[1]}
                        </small>
                        {why && <small>{why}</small>}
                      </span>
                    </button>
                    <button
                      className="try-add"
                      aria-pressed={selected}
                      disabled={busy || !!why || (!selected && total >= 3)}
                      onClick={() => toggle(row, target)}
                    >
                      {selected ? (
                        <>
                          <Check />
                          {l('Selected', '已选', '已選', '선택됨')}
                        </>
                      ) : ambiguous ? (
                        <>
                          {l('Slot', '选位置', '選位置', '위치')}
                          <ChevronRight />
                        </>
                      ) : why ? (
                        '—'
                      ) : (
                        add
                      )}
                    </button>
                  </div>
                )
              })}
              {visible.length > limit && (
                <button onClick={() => more(limit + 50)}>
                  {l('Show more', '显示更多', '顯示更多', '더 보기')}
                </button>
              )}
            </div>
          </div>
          <div className="try-preview">
            {active ? (
              <>
                <div className="try-inspector" key={active.item.id}>
                  <EquipmentItemInspector
                    view={active.item.view}
                    language={lang}
                    showAffixBadges
                    compactSummary
                    price={offer?.price?.display}
                  />
                  {offer && (
                    <small>
                      {l('Saved listing', '收藏快照', '收藏快照', '저장한 매물')} · {offer.leagueId} ·{' '}
                      {new Date(offer.updatedAt).toLocaleDateString(locale)}
                    </small>
                  )}
                  {unsupported > 0 && (
                    <small className="try-warning">
                      <CircleAlert />
                      {l('Unrecognized modifiers', '未识别词缀', '未識別詞綴', '미인식 속성')} · {unsupported}
                    </small>
                  )}
                  <details>
                    <summary>{l('Original item text', '查看装备原文', '查看裝備原文', '장비 원문')}</summary>
                    <pre>{active.item.item.raw}</pre>
                  </details>
                </div>
                <div ref={destination} className="try-replace">
                  {reason(active) ? (
                    <small>{reason(active)}</small>
                  ) : (
                    <>
                      <small>
                        {current || active.legal.length === 1
                          ? l('Replaces', '将替换', '將替換', '교체 대상')
                          : group}
                      </small>
                      {active.legal
                        .filter((s) => !slot || s.name === slot)
                        .map((s) => (
                          <button
                            key={s.name}
                            disabled={busy || (!chosen(active.item) && total >= 3)}
                            onClick={() => toggle(active, s.name)}
                          >
                            {equipped(s)}
                            <strong>
                              {chosen(active.item)
                                ? remove
                                : total >= 3
                                  ? l('Full', '已选满', '已選滿', '가득 참')
                                  : add}
                            </strong>
                          </button>
                        ))}
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="try-empty">
                <Shirt />
                {l('Item preview', '装备预览', '裝備預覽', '장비 미리보기')}
              </div>
            )}
          </div>
        </div>
        {error && (
          <div role="alert">
            {error}{' '}
            <button
              onClick={() => {
                select([])
                if (!fixed) setSlot('')
                load(undefined)
                refresh((n) => n + 1)
              }}
            >
              {l('Reload', '刷新', '重新整理', '새로고침')}
            </button>
          </div>
        )}
        <div className="try-footer">
          <div className="try-chips">
            {Array.from({ length: 3 }, (_, i) => {
              const item = picked[i - attached.length]
              return i < attached.length ? (
                <span key={i}>
                  {'ABC'[i]} · {l('Attached', '已附加', '已附加', '첨부됨')}
                </span>
              ) : item ? (
                <button
                  key={i}
                  disabled={busy}
                  title={name(item)}
                  onClick={() => {
                    select(picked.filter((p) => p.id !== item.id))
                    if (picked.length === 1 && !fixed && !initial) setSlot('')
                  }}
                >
                  <b>{'ABC'[i]}</b>
                  <span>{name(item)}</span>
                  <X />
                </button>
              ) : (
                <span key={i}>{'ABC'[i]}</span>
              )
            })}
          </div>
          <button
            className="try-confirm"
            disabled={busy || !picked.length || !current}
            onClick={() => void confirm()}
          >
            {busy ? <LoaderCircle className="animate-spin" /> : <Check />}
            {l('Add to chat', '加入对话比较', '加入對話比較', '대화에 추가')} · {total}/3
          </button>
        </div>
      </div>
    </dialog>
  )
}
