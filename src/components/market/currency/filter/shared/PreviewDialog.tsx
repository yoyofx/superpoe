import { useMemo, useState } from 'react'
import { Copy, WrapText } from 'lucide-react'
import { useFilterLabel, formatTime } from '../i18n'
import { useLiveFilterStore } from '../store'
import { Alert, Badge, Button } from './ui'
import { Modal } from './Dialog'

type Tab = 'code' | 'rules' | 'market'

function highlight(text: string): Array<{ kind: 'comment' | 'rule' | 'prop' | 'value'; text: string }> {
  const out: Array<{ kind: 'comment' | 'rule' | 'prop' | 'value'; text: string }> = []
  const trimmed = text.trim()
  if (!trimmed) return out
  if (trimmed.startsWith('#')) { out.push({ kind: 'comment', text }); return out }
  if (/^(Show|Hide|Minimal)\b/i.test(trimmed)) { out.push({ kind: 'rule', text }); return out }
  const space = text.indexOf(' ')
  if (space > 0) {
    out.push({ kind: 'prop', text: text.slice(0, space) })
    out.push({ kind: 'value', text: text.slice(space) })
  } else out.push({ kind: 'value', text })
  return out
}

function FilterCode() {
  const preview = useLiveFilterStore((state) => state.preview)
  const l = useFilterLabel()
  const [wrap, setWrap] = useState(false)
  const lines = useMemo(() => (preview?.text ?? '').split(/\r?\n/), [preview])
  const copy = () => { void navigator.clipboard.writeText(preview?.text ?? '').then(() => useLiveFilterStore.getState().setToast({ tone: 'sage', text: l('Filter text copied', '过滤器内容已复制', '篩選器內容已複製') }), () => useLiveFilterStore.getState().setToast({ tone: 'ember', text: l('Copy failed', '复制失败，请手动复制', '複製失敗，請手動複製') })) }
  return <div className="fl-code">
    <div className="fl-code-head">
      <span>{l(`${lines.length} lines`, `${lines.length} 行`, `${lines.length} 行`)}</span>
      <div>
        <Button variant="ghost" size="sm" aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText />{wrap ? l('Unwrap', '取消自动换行', '取消自動換行') : l('Wrap', '自动换行', '自動換行')}</Button>
        <Button variant="ghost" size="sm" onClick={copy}><Copy />{l('Copy code', '复制代码', '複製代碼')}</Button>
      </div>
    </div>
    <div className={`fl-code-body ${wrap ? 'fl-code-wrap' : ''}`} role="region" aria-label={l('Filter content', '过滤器内容', '篩選器內容')} tabIndex={0}>
      {lines.map((line, index) => (
        <div key={index} className="fl-code-line">{highlight(line).map((token, tokenIndex) => <span key={tokenIndex} className={`fl-tok-${token.kind}`}>{token.text}</span>)}</div>
      ))}
    </div>
  </div>
}

function RulesTab() {
  const preview = useLiveFilterStore((state) => state.preview)
  const l = useFilterLabel()
  return <div className="fl-preview-grid">
    <section>
      <h3>{l('Applied rules', '应用的规则', '應用的規則')}</h3>
      {preview?.applied.length ? <ul className="fl-list">{preview.applied.map((entry) => <li key={entry.id}><span>{entry.name}</span><em>{entry.count} {l('items', '项', '項')}</em></li>)}</ul> : <p className="fl-muted">{l('No custom rules applied.', '没有应用任何自定义规则。', '沒有套用任何自訂規則。')}</p>}
    </section>
    <div className="fl-preview-alerts">
      {preview?.unsafe.map((entry, index) => <Alert key={index} tone="ember">{entry}</Alert>)}
      {preview?.warnings.map((entry, index) => <Alert key={index} tone="gold">{entry}</Alert>)}
      {preview && !preview.unsafe.length && !preview.warnings.length && <Alert tone="sage" title={l('No rule conflicts or warnings.', '没有发现规则冲突或警告。', '沒有發現規則衝突或警告。')} />}
      {preview && preview.covered.length > 0 && <Alert tone="gold" title={l(`${preview.covered.length} rules are fully covered by earlier rules`, `有 ${preview.covered.length} 条规则被排在前面的规则完全覆盖`, `有 ${preview.covered.length} 條規則被排在前面的規則完全覆蓋`)} />}
    </div>
  </div>
}

function MarketTab() {
  const preview = useLiveFilterStore((state) => state.preview)
  const meta = useLiveFilterStore((state) => state.previewMeta)
  const scope = useLiveFilterStore((state) => state.scope)
  const l = useFilterLabel()
  const rows: Array<[string, string]> = [
    [l('League', '赛季', '賽季'), scope?.leagueId ?? '--'],
    [l('Quote time', '报价时间', '報價時間'), formatTime(meta?.quoteAt)],
    [l('Base filter', '基础过滤器', '基礎篩選器'), meta?.baseName ?? l('Custom rules only', '仅自定义规则', '僅自訂規則')],
    [l('Generated file', '生成文件', '產生檔案'), meta?.fileName ?? '--'],
    [l('Items covered', '覆盖物品', '覆蓋物品'), `${preview?.covered.length ?? 0}`],
    [l('Matched quotes', '匹配报价', '符合報價'), `${meta?.matched ?? 0}`],
  ]
  return <section className="fl-facts-panel">
    <h3>{l('Template & market', '模板与行情', '範本與行情')}</h3>
    <dl className="fl-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
  </section>
}

export function PreviewDialog() {
  const open = useLiveFilterStore((state) => state.previewOpen)
  const busy = useLiveFilterStore((state) => state.previewBusy)
  const error = useLiveFilterStore((state) => state.previewError)
  const preview = useLiveFilterStore((state) => state.preview)
  const meta = useLiveFilterStore((state) => state.previewMeta)
  const setOpen = useLiveFilterStore((state) => state.setPreviewOpen)
  const l = useFilterLabel()
  const [tab, setTab] = useState<Tab>('code')

  return <Modal open={open} onClose={() => setOpen(false)} size="lg" hideClose={false}
    title={l('Preview filter', '预览过滤器', '預覽篩選器')} description={meta?.fileName ?? l('Generated from the current plan.', '根据当前方案生成过滤器内容。', '根據目前方案產生篩選器內容。')}
    footer={<Button onClick={() => setOpen(false)}>{l('Close preview', '关闭预览', '關閉預覽')}</Button>}>
    {busy && <p className="fl-muted">{l('Generating preview…', '正在生成预览…', '正在產生預覽…')}</p>}
    {error && <Alert tone="ember">{error}</Alert>}
    {preview && !busy && <>
      {preview.unsafe.length ? <Alert tone="ember" title={l('The generated result has safety issues and was not written to disk.', '生成结果存在安全问题，未写入文件。', '產生結果存在安全問題，未寫入檔案。')} /> : <Alert tone="sage" title={l('Safety check passed.', '安全检查通过。', '安全檢查通過。')} />}
      <div className="fl-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'code'} onClick={() => setTab('code')}>{l('Filter content', '过滤器内容', '篩選器內容')}</button>
        <button type="button" role="tab" aria-selected={tab === 'rules'} onClick={() => setTab('rules')}>{l('Rules & safety', '规则与安全', '規則與安全')}{preview.unsafe.length > 0 && <Badge tone="ember">!</Badge>}</button>
        <button type="button" role="tab" aria-selected={tab === 'market'} onClick={() => setTab('market')}>{l('Template & market', '模板与行情', '範本與行情')}</button>
      </div>
      {tab === 'code' && <FilterCode />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'market' && <MarketTab />}
    </>}
  </Modal>
}
