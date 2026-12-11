import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Button } from './ui'

export function Modal({ open, onClose, title, description, size = 'md', busy, hideClose, children, footer }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
  busy?: boolean
  hideClose?: boolean
  children?: ReactNode
  footer?: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, busy, onClose])
  if (!open) return null
  return <div className="fl-overlay" role="dialog" aria-modal="true" aria-busy={busy || undefined} onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className={`fl-modal fl-modal-${size}`}>
      <header className="fl-modal-head">
        <div className="fl-modal-title"><h2>{title}</h2>{description && <p>{description}</p>}</div>
        {!hideClose && <button type="button" className="fl-modal-close" aria-label="关闭" onClick={onClose} disabled={busy}><X /></button>}
      </header>
      {children && <div className="fl-modal-body">{children}</div>}
      {footer && <footer className="fl-modal-foot">{footer}</footer>}
    </div>
  </div>
}

export function ConfirmDialog({ open, onClose, title, description, busy, children, footer, size = 'sm' }: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  busy?: boolean
  children?: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl'
}) {
  return <Modal open={open} onClose={onClose} title={title} description={description} busy={busy} size={size} footer={footer}>{children}</Modal>
}

export function DialogActions({ children }: { children: ReactNode }) {
  return <div className="fl-dialog-actions">{children}</div>
}

export function CancelButton({ onClick, disabled, label }: { onClick: () => void; disabled?: boolean; label: string }) {
  return <Button disabled={disabled} onClick={onClick}>{label}</Button>
}
