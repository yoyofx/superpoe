import { useEffect, useMemo, useState } from 'react'
import { Plus, Search, Tags, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { Language } from '@/i18n/translationLoader'
import { uiText } from '@/i18n/uiLocale'
import { loadItemIconIndex, resolveItemIconName, type ItemIconIndex } from '@/engine/itemIcons'

const groups = ['implicit', 'explicit', 'mutated'] as const

type UniqueCard = {
  name: string
  base: string
  requirements: string[]
  modifiers: Record<typeof groups[number], string[]>
}

type UniqueEntry = {
  id: string
  en: UniqueCard
  zhCN: UniqueCard | null
  pobRaw?: string
}

type Props = {
  lang: Language
  busy: boolean
  error: string | null
  onClose: () => void
  onAdd?: (raw: string) => Promise<void>
}

function searchText(entry: UniqueEntry): string {
  return [entry.en, entry.zhCN].flatMap((card) => card
    ? [card.name, card.base, ...card.requirements, ...groups.flatMap((group) => card.modifiers[group])]
    : []).join('\n').normalize('NFKC').toLowerCase()
}

function itemIconFor(entry: UniqueEntry, iconIndex: ItemIconIndex | null): string | undefined {
  const names = [entry.en.name, entry.en.base]
  if (entry.zhCN) names.push(entry.zhCN.name, entry.zhCN.base)
  for (const name of names) {
    const icon = resolveItemIconName(name, iconIndex)
    if (icon) return icon
  }
  return undefined
}

function UniqueArtwork({ src }: { src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string>()
  if (!src || failedSrc === src) return <Tags aria-hidden="true" />
  return <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailedSrc(src)} />
}

export function Poe2dbUniqueCatalogDialog({ lang, busy, error, onClose, onAdd }: Props) {
  const [entries, setEntries] = useState<UniqueEntry[] | null>(null)
  const [iconIndex, setIconIndex] = useState<ItemIconIndex | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const [locale, setLocale] = useState(lang === 'zh-rCN' || lang === 'zh-rTW' ? 'zhCN' : 'en')
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch('/data/poe2db-unique-catalog.json', { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const catalog = await response.json()
        if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.entries)) throw new Error('Invalid catalog')
        if (!controller.signal.aborted) setEntries(catalog.entries)
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true)
      }
    })()
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadItemIconIndex().then((index) => {
      if (!controller.signal.aborted) setIconIndex(index)
    })
    return () => controller.abort()
  }, [])

  const index = useMemo(() => (entries ?? []).map((entry) => ({ entry, text: searchText(entry) })), [entries])
  const words = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = index.filter(({ text }) => words.every((word) => text.includes(word))).map(({ entry }) => entry)
  const selected = matches.find((entry) => entry.id === selectedId) ?? matches[0]
  const selectedIcon = selected ? itemIconFor(selected, iconIndex) : undefined
  const display = (entry: UniqueEntry) => (locale === 'zhCN' ? entry.zhCN : null) ?? entry.en
  const card = selected ? display(selected) : null
  const labels = {
    implicit: l('Implicit modifiers', '固定词缀', '固定詞綴', '고정 속성'),
    explicit: l('Explicit modifiers', '显式词缀', '顯式詞綴', '명시 속성'),
    mutated: l('Mutation options', '变异词缀', '變異詞綴', '변이 속성'),
  }
  const searchLabel = l('Search names, bases, or modifiers', '搜索名称、底材或词缀', '搜尋名稱、基底或詞綴', '이름, 베이스 또는 속성 검색')
  const raw = selected?.pobRaw

  return createPortal(
    <div className="modal-backdrop library-dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onClose()
    }} onKeyDown={(event) => {
      if (event.key === 'Escape' && !busy) onClose()
    }}>
      <section className="workflow-dialog poe2db-unique-dialog" role="dialog" aria-modal="true" aria-labelledby="poe2db-unique-title">
        <header className="dialog-header">
          <div className="library-dialog-heading">
            <span className="library-dialog-mark" aria-hidden="true"><Tags /></span>
            <div><span>PoE2DB</span><h2 id="poe2db-unique-title">{l('Unique catalog', '暗金补录', '暗金補錄', '고유 장비 자료')}</h2></div>
          </div>
          <button className="icon-command" disabled={busy} onClick={onClose} aria-label={l('Close', '关闭', '關閉', '닫기')}><X /></button>
        </header>
        <div className="poe2db-unique-tools">
          <label><Search aria-hidden="true" /><input autoFocus type="search" aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <select aria-label={l('Item text language', '装备文本语言', '裝備文字語言', '장비 텍스트 언어')} value={locale} onChange={(event) => setLocale(event.target.value)}>
            <option value="zhCN">简体中文</option><option value="en">English</option>
          </select>
        </div>
        {card ? (
          <div className="poe2db-unique-content">
            <div className="poe2db-unique-results" aria-label={l('Results', '搜索结果', '搜尋結果', '검색 결과')}>
              {matches.map((entry) => {
                const label = display(entry)
                return <button key={entry.id} type="button" aria-pressed={entry.id === selected?.id} onClick={() => setSelectedId(entry.id)}>
                  <span className="poe2db-unique-result-icon" aria-hidden="true"><UniqueArtwork src={itemIconFor(entry, iconIndex)} /></span>
                  <span className="poe2db-unique-result-copy"><strong>{label.name}</strong><span>{label.base}</span></span>
                </button>
              })}
            </div>
            <div className="poe2db-unique-details" key={selected?.id}>
              <div className="poe2db-unique-details-head">
                <span className="poe2db-unique-detail-icon" aria-hidden="true"><UniqueArtwork src={selectedIcon} /></span>
                <div className="poe2db-unique-detail-heading"><h3>{card.name}</h3><p className="poe2db-unique-base">{card.base}</p></div>
              </div>
              {card.requirements.map((line, index) => <p key={index}>{line}</p>)}
              {groups.map((group) => card.modifiers[group].length > 0 && (
                <section key={group} className={`poe2db-unique-group poe2db-unique-group-${group}`}><h4>{labels[group]}</h4><ul>{card.modifiers[group].map((line, index) => <li key={index}>{line}</li>)}</ul></section>
              ))}
            </div>
          </div>
        ) : <p className="dialog-body" role="status">{loadFailed
          ? l('Could not load the unique catalog.', '无法加载暗金补录目录。', '無法載入暗金補錄目錄。', '고유 장비 자료를 불러올 수 없습니다.')
          : entries
            ? l('No matching items.', '没有匹配的装备。', '沒有符合的裝備。', '일치하는 장비가 없습니다.')
            : l('Loading catalog…', '正在加载目录…', '正在載入目錄…', '자료를 불러오는 중…')}</p>}
        <footer className="dialog-footer">
          <span role="status">{error ?? (selected && !raw ? l('View only · Requires PoB support', '仅供查阅 · 需要 PoB 支持', '僅供查閱 · 需要 PoB 支援', '열람 전용 · PoB 지원 필요') : '')}</span>
          {raw && onAdd && <button className="primary-command" disabled={busy} onClick={() => void onAdd(raw)}><Plus />{l('Add to library', '加入装备仓库', '加入裝備倉庫', '장비 라이브러리에 추가')}</button>}
        </footer>
      </section>
    </div>,
    document.body,
  )
}
