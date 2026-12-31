import { useLayoutEffect, useRef, useState } from 'react'
import {
  BookOpen,
  ChevronRight,
  ClipboardPaste,
  FolderOpen,
  Layers3,
  LoaderCircle,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react'
import { useTreeStore } from '@/store/treeStore'
import { useResultText } from './resultText'
import './buildPicker.css'

type Props = {
  pending?: boolean
  code: string
  edit: (text: string) => void
  busy: boolean
  close: () => void
  load: (input: { code: string; name?: string } | { file: File }) => Promise<void>
}

export function BuildPicker({ pending, code, edit, busy, close, load }: Props) {
  const { l, label, locale } = useResultText()
  const saved = useTreeStore((s) => s.savedBuilds)
  const tree = useTreeStore((s) => s.treeData)
  const available = saved
    .filter((b) => b.importedBuildCode)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const [paste, mode] = useState(() => !!code || !available.length)
  const [search, filter] = useState('')
  const [error, warn] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const query = search.trim().toLowerCase()
  const rows = available.flatMap((b) => {
    const cls = tree?.constants.classes[b.selectedClassId]
    const asc = cls?.ascendancies.find((a) => (a.id || a.name) === b.selectedAscendancyId)
    const job = [cls, asc].flatMap((c) => (c ? [label(c.displayName || c.name)] : [])).join(' · ')
    return [job, b.name, ...(b.tags || [])].join(' ').toLowerCase().includes(query) ? [{ b, job }] : []
  })
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>('[data-focus]')?.focus()
  }, [paste])
  async function submit(input: Parameters<Props['load']>[0]) {
    warn('')
    try {
      await load(input)
    } catch {
      warn(
        'file' in input
          ? l(
              'Check the archive version and contents.',
              '无法恢复，请核对方案文件的版本和完整性。',
              '無法還原，請核對檔案版本與完整性。',
              '파일 버전과 내용을 확인하세요.',
            )
          : l(
              'Unable to read this build. Check the PoB2 code.',
              '无法读取构筑，请检查 PoB2 构筑码。',
              '無法讀取流派，請檢查 PoB2 代碼。',
              'PoB2 코드를 확인하세요.',
            ),
      )
    }
  }
  const mine = l('My builds', '我的构筑', '我的流派', '내 빌드')
  const fromCode = l('Paste PoB code', '粘贴构筑码', '貼上流派代碼', 'PoB 코드 붙여넣기')
  return (
    <dialog
      ref={dialog}
      className="bd-picker"
      aria-labelledby="bd-picker-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current && !busy) close()
      }}
    >
      <div className="bd-picker-box">
        <div className="bd-picker-head">
          <Layers3 />
          <strong id="bd-picker-title">{l('Choose a build', '选择构筑', '選擇流派', '빌드 선택')}</strong>
          <button
            disabled={busy}
            aria-label={l('Close', '关闭选择构筑', '關閉選擇流派', '닫기')}
            onClick={close}
          >
            <X />
          </button>
        </div>
        <small>
          <ShieldCheck />
          {pending
            ? l(
                'Your question is saved. Load a copy to continue.',
                '已保留你的问题，载入构筑后可继续，原构筑不会被修改。',
                '已保留問題，載入後可繼續，原流派不會被修改。',
                '질문을 보관했습니다. 빌드 사본을 불러와 계속하세요.',
              )
            : l(
                'For this chat only. Your original build stays unchanged.',
                '仅用于当前对话，不会覆盖原构筑。',
                '僅用於目前對話，不會覆蓋原流派。',
                '이 대화에서만 사용하며 원본은 변경되지 않습니다.',
              )}
        </small>
        <div className="bd-picker-switch">
          <button
            aria-pressed={!paste}
            disabled={busy}
            onClick={() => {
              mode(false)
              warn('')
            }}
          >
            <BookOpen />
            {mine} <span>{available.length}</span>
          </button>
          <button
            aria-pressed={paste}
            disabled={busy}
            onClick={() => {
              mode(true)
              warn('')
            }}
          >
            <ClipboardPaste />
            {fromCode}
          </button>
        </div>
        {paste ? (
          <>
            <textarea
              data-focus
              disabled={busy}
              style={{
                minHeight: available.length
                  ? 'min(40vh, ' + (58 + Math.min(4, available.length) * 69) + 'px)'
                  : undefined,
              }}
              spellCheck={false}
              maxLength={1000000}
              aria-label={l('Temporary build code', '临时构筑码', '暫時流派代碼', '임시 빌드 코드')}
              placeholder={l(
                'Paste a PoB2 export code here',
                '在这里粘贴 PoB2 导出的构筑码…',
                '在這裡貼上 PoB2 匯出的流派代碼…',
                'PoB2 코드를 여기에 붙여넣으세요.',
              )}
              value={code}
              onChange={(e) => {
                edit(e.target.value)
                warn('')
              }}
            />
          </>
        ) : (
          <>
            <label className="bd-picker-find">
              <Search />
              <input
                data-focus
                type="search"
                value={search}
                onChange={(e) => filter(e.target.value)}
                placeholder={l(
                  'Search builds or classes',
                  '搜索构筑名称、职业或标签',
                  '搜尋流派名稱、職業或標籤',
                  '빌드, 직업 또는 태그 검색',
                )}
              />
            </label>
            <div className="bd-picker-rows" aria-label={mine}>
              {rows.map(({ b, job }) => (
                <button
                  key={b.id}
                  disabled={busy}
                  onClick={() => void submit({ code: b.importedBuildCode!, name: b.name })}
                >
                  <span className="bd-picker-mark">
                    {b.characterLevel ? 'Lv.' + b.characterLevel : <Layers3 />}
                  </span>
                  <span className="bd-picker-title">
                    <strong title={b.name}>{b.name}</strong>
                    <small>
                      {[job, ...(b.tags || []).slice(0, 2)].filter(Boolean).join(' · ') || 'PoB2'}
                    </small>
                  </span>
                  <time>
                    {Number.isNaN(Date.parse(b.updatedAt))
                      ? ''
                      : new Date(b.updatedAt).toLocaleDateString(locale)}
                  </time>
                  <ChevronRight />
                </button>
              ))}
              {!rows.length && (
                <p>
                  {query
                    ? l('No matching builds', '没有匹配的构筑', '沒有符合的流派', '검색 결과 없음')
                    : l(
                        'No saved PoB builds. Paste a code instead.',
                        '暂无可载入的构筑，请粘贴构筑码。',
                        '尚無可載入的流派，請貼上代碼。',
                        '저장된 빌드가 없습니다. 코드를 붙여넣으세요.',
                      )}
                </p>
              )}
            </div>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="bd-picker-foot">
          <input
            hidden
            ref={file}
            type="file"
            accept=".spoelab"
            aria-label="恢复本地方案"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void submit({ file: f })
            }}
          />
          <button disabled={busy} onClick={() => file.current?.click()} title=".spoelab">
            <FolderOpen />
            {l('Restore local plan', '恢复本地方案', '還原本機方案', '로컬 계획 복원')}
          </button>
          {busy ? (
            <LoaderCircle className="animate-spin" />
          ) : paste ? (
            <button
              className="bd-picker-submit"
              disabled={!code.trim()}
              onClick={() => void submit({ code })}
            >
              {l('Load snapshot', '载入快照', '載入快照', '불러오기')}
              <ChevronRight />
            </button>
          ) : (
            <small>{l('Select to load', '点击构筑即可载入', '點擊流派即可載入', '선택하여 불러오기')}</small>
          )}
        </div>
      </div>
    </dialog>
  )
}
