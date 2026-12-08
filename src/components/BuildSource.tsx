import { useId, useState } from 'react'
import { Copy, ExternalLink, Link2 } from 'lucide-react'
import { useTranslation } from '@/i18n/useTranslation'
import { uiText } from '@/i18n/uiLocale'
import type { SavedBuild } from '@/types/tree'

interface BuildSourceProps {
  source: SavedBuild['source']
  sourceUrl?: string | null
}

export function BuildSource({ source, sourceUrl }: BuildSourceProps) {
  const { lang } = useTranslation()
  const popoverId = useId()
  const [copyStatus, setCopyStatus] = useState<'copied' | 'failed'>()
  const l = (en: string, zhCN: string, zhTW: string, koKR: string) => uiText(lang, en, zhCN, zhTW, koKR)
  const labels = {
    'poe-ninja': 'poe.ninja',
    wegame: 'WeGame',
    pob: 'PoB Code',
    json: 'JSON',
    local: l('Local', '本地', '本機', '로컬'),
  }
  const label = labels[source || 'local']
  const isLinkedSource = source === 'poe-ninja' || source === 'wegame'
  if (!isLinkedSource || !sourceUrl) {
    return <span className={`source-tag${source && source !== 'local' ? ' imported' : ''}`}>{label}</span>
  }

  const title = l('Source link', '来源链接', '來源連結', '출처 링크')
  const canOpen = /^https?:\/\//i.test(sourceUrl) && URL.canParse(sourceUrl)
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(sourceUrl)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('failed')
    }
  }

  return (
    <>
      <button type="button" className="source-tag imported build-source-trigger"
        {...{ popovertarget: popoverId }} aria-haspopup="dialog"
        title={title} onClick={() => setCopyStatus(undefined)} onDoubleClick={(event) => event.stopPropagation()}>
        <Link2 aria-hidden="true" />{label}
      </button>
      <span id={popoverId} className="build-source-popover" {...{ popover: 'auto' }} role="dialog" aria-labelledby={`${popoverId}-title`}
        onDoubleClick={(event) => event.stopPropagation()}>
        <strong id={`${popoverId}-title`}>{title}</strong>
        <textarea aria-label={title} readOnly value={sourceUrl} rows={3} spellCheck={false} />
        <span className="build-source-actions">
          <button type="button" className="secondary-command" onClick={() => void copyLink()}>
            <Copy aria-hidden="true" />{l('Copy link', '复制链接', '複製連結', '링크 복사')}
          </button>
          {canOpen && <a className="secondary-command" href={sourceUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" />{l('Open original page', '打开原网页', '開啟原始網頁', '원본 페이지 열기')}
          </a>}
        </span>
        {copyStatus && <span className="build-source-copy-status" role="status">
          {copyStatus === 'copied'
            ? l('Link copied', '链接已复制', '連結已複製', '링크를 복사했습니다')
            : l('Select the link and copy it manually.', '请选中链接并手动复制。', '請選取連結並手動複製。', '링크를 선택해 직접 복사하세요.')}
        </span>}
      </span>
    </>
  )
}
