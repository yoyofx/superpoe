import { useMemo, useEffect, useRef, useState } from 'react'
import { isPobItemClipboard } from './core/pobItemInput'
import type { createCatalog } from '@/knowledge/catalog'
import { visible } from '@/knowledge/browse'
export function CaptureReview({
  catalog,
  warning,
  file,
  close,
  accept,
}: {
  catalog?: ReturnType<typeof createCatalog>
  warning?: string
  file: File
  close: () => void
  accept: (text: string, item: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [url, setUrl] = useState('')
  const [value, edit] = useState('')
  const [selected, select] = useState<number>()
  const [checked, check] = useState(new Set<number>())
  const lines = value.split(/\r?\n/)
  const name = selected === undefined ? '' : lines[selected]?.trim()
  const candidates = useMemo(
    () =>
      name && name.length >= 2 && name.length <= 100 && catalog ? catalog.search(name).filter(visible).slice(0, 6) : [],
    [catalog, name],
  )
  function changeLine(i: number, line: string) {
    const next = lines.map((v, j) => (i === j ? line : v)).join('\n')
    if (next.length > 16000) return
    edit(next)
    check((old) => {
      const next = new Set(old)
      next.delete(i)
      return next
    })
  }
  const [status, setStatus] = useState('正在本机识别…')
  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    let alive = true
    async function recognize() {
      if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 16000000) throw new Error()
      const img = await createImageBitmap(file)
      if (!alive) {
        img.close()
        return
      }
      const scale = Math.min(1, 3000 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
      img.close()
      setUrl(canvas.toDataURL())
      const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject())))
      if (!alive) return
      const text = await window.pob2Agent?.recognizeImage(new Uint8Array(await png.arrayBuffer()))
      if (!alive) return
      if (!text) throw new Error()
      edit(text.replace(/(?<=[\u4e00-\u9fa5]) +(?=[\u4e00-\u9fa5])/g, ''))
      setStatus('请逐行核对物品名、数值与正负号，删除无关信息。')
    }
    void recognize().catch(() => {
      if (alive) setStatus('未能识别，可粘贴文字校对。支持 PNG、JPG、WebP，最大 16 MB。')
    })
    return () => {
      alive = false
      modal.close()
    }
  }, [file])
  return (
    <dialog className="desk-prefs desk-capture" ref={dialog} onCancel={close}>
      <h2>截图校对</h2>
      <p>图片只在本机识别，确认后仅引用下方文字。</p>
      {url && <img alt="待校对截图" src={url} />}
      <p role="status">{status}</p>
      <textarea
        aria-label="校对文字"
        rows={8}
        maxLength={16000}
        value={value}
        disabled={status.startsWith('正在')}
        onChange={(e) => {
          edit(e.target.value)
          check(new Set())
          select(undefined)
        }}
      />
      {value && (
        <details>
          <summary>
            逐行核对 · {checked.size} / {lines.length} 已确认
          </summary>
          <p>勾选代表已人工核对。选择名称行可查找本地候选。留空或无法识别的内容可直接编辑。</p>
          <div style={{ maxHeight: '28vh', overflow: 'auto' }}>
            {lines.slice(0, 160).map((line, i) => {
              const uncertain = /[0-9%＋+−?？�]|^-/.test(line)
              return (
                <div key={i}>
                  <label style={{ margin: '5px 0' }}>
                    <input
                      type="checkbox"
                      checked={checked.has(i)}
                      aria-label={'确认第 ' + (i + 1) + ' 行'}
                      onChange={() => {
                        const next = new Set(checked)
                        if (!next.delete(i)) next.add(i)
                        check(next)
                      }}
                    />
                    <small style={{ color: checked.has(i) ? '#91dbac' : uncertain ? '#f5c16a' : undefined }}>
                      {checked.has(i)
                        ? '已确认'
                        : !line.trim() || /�/.test(line)
                          ? '未识别'
                          : uncertain
                            ? '待确认'
                            : '已识别'}
                    </small>
                    <input
                      style={{ flex: 1, minWidth: 0 }}
                      aria-label={'第 ' + (i + 1) + ' 行'}
                      value={line}
                      onFocus={() => select(i)}
                      onChange={(e) => changeLine(i, e.target.value)}
                    />
                  </label>
                  {selected === i &&
                    candidates.map((row) => (
                      <button
                        key={JSON.stringify(row.ref)}
                        onClick={() => {
                          changeLine(i, row.name)
                          select(undefined)
                        }}
                      >
                        {row.zhCN || row.name} · {row.ref.id}
                      </button>
                    ))}
                </div>
              )
            })}
          </div>
          {lines.length > 160 && <p>逐行核对只列出前 160 行，其余内容请在原文中编辑。</p>}
        </details>
      )}
      {warning && <p role="alert">{warning}</p>}
      {value.includes('�') && <p role="alert">检测到未识别字符 �，请先更正或删除对应内容。</p>}
      <footer>
        <button onClick={close}>取消</button>
        <button disabled={value.includes('�') || !isPobItemClipboard(value)} onClick={() => accept(value, true)}>
          作为 PoB 装备
        </button>
        <button
          title="最多 2000 字"
          className="desk-primary"
          disabled={value.includes('�') || !value.trim() || value.length > 2000}
          onClick={() => accept(value.trim(), false)}
        >
          引用到问题
        </button>
      </footer>
    </dialog>
  )
}
