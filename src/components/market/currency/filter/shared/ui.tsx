import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, X } from 'lucide-react'

export type UiTone = 'muted' | 'sage' | 'gold' | 'ember'
export type UiVariant = 'default' | 'primary' | 'ghost' | 'danger' | 'secondary'
export type UiSize = 'md' | 'sm' | 'lg' | 'icon-sm'

/** 每秒刷新一次的当前时间戳，用于倒计时展示。 */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

export function Button({ variant = 'default', size = 'md', className = '', ...props }: ComponentProps<'button'> & { variant?: UiVariant; size?: UiSize }) {
  return <button type="button" className={`fl-btn fl-btn-${variant} fl-btn-${size} ${className}`} {...props} />
}

export function IconButton({ label, variant = 'default', size = 'icon-sm', className = '', ...props }: ComponentProps<'button'> & { label: string; variant?: UiVariant; size?: UiSize }) {
  return <button type="button" aria-label={label} title={label} className={`fl-btn fl-btn-${variant} fl-btn-${size} ${className}`} {...props} />
}

export function Badge({ tone = 'muted', title, className = '', children }: { tone?: UiTone; title?: string; className?: string; children: ReactNode }) {
  return <span title={title} className={`fl-badge fl-badge-${tone} ${className}`}>{children}</span>
}

export function StatusDot({ tone = 'muted', className = '' }: { tone?: UiTone; className?: string }) {
  return <span className={`fl-dot fl-dot-${tone} ${className}`} aria-hidden="true" />
}

export function Chip({ tone, onRemove, removeLabel, className = '', children }: { tone?: UiTone; onRemove?: () => void; removeLabel?: string; className?: string; children: ReactNode }) {
  return <span className={`fl-chip ${tone ? `fl-chip-${tone}` : ''} ${className}`}>
    <span className="fl-chip-text">{children}</span>
    {onRemove && <button type="button" aria-label={removeLabel} className="fl-chip-remove" onClick={onRemove}><X /></button>}
  </span>
}

export function Switch({ label, checked, disabled, onCheckedChange, describedBy, className = '', title }: { label?: ReactNode; checked: boolean; disabled?: boolean; onCheckedChange: (checked: boolean) => void; describedBy?: string; className?: string; title?: string }) {
  return <label className={`fl-switch ${className}`} title={title}>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={describedBy}
      disabled={disabled}
      className={`fl-switch-track ${checked ? 'fl-switch-on' : ''}`}
      onClick={() => onCheckedChange(!checked)}
    >
      <span className="fl-switch-thumb" />
    </button>
    {label !== undefined && <span className="fl-switch-label">{label}</span>}
  </label>
}

export function Field({ label, hint, error, className = '', children }: { label: ReactNode; hint?: ReactNode; error?: string; className?: string; children: ReactNode }) {
  return <div className={`fl-field ${className}`}>
    <span className="fl-field-label">{label}</span>
    <div className="fl-field-control">{children}</div>
    {hint && !error && <span className="fl-field-hint">{hint}</span>}
    {error && <span className="fl-field-error">{error}</span>}
  </div>
}

export function TextInput(props: ComponentProps<'input'>) {
  return <input {...props} className={`fl-input ${props.className ?? ''}`} />
}

export function TextArea(props: ComponentProps<'textarea'>) {
  return <textarea {...props} className={`fl-input fl-textarea ${props.className ?? ''}`} />
}

export function SearchInput({ value, onChange, placeholder, ariaLabel, className = '' }: { value: string; onChange: (value: string) => void; placeholder?: string; ariaLabel?: string; className?: string }) {
  return <input type="search" value={value} aria-label={ariaLabel} placeholder={placeholder} className={`fl-input ${className}`} onChange={(event) => onChange(event.target.value)} />
}

export function Select({ value, onValueChange, options, groups, ariaLabel, placeholder, disabled, className = '' }: {
  value: string
  onValueChange: (value: string) => void
  options?: { value: string; label: string }[]
  groups?: { label: string; options: { value: string; label: string }[] }[]
  ariaLabel?: string
  placeholder?: string
  disabled?: boolean
  className?: string
}) {
  return <select className={`fl-input fl-select ${className}`} value={value} aria-label={ariaLabel} disabled={disabled} onChange={(event) => onValueChange(event.target.value)}>
    {placeholder && <option value="">{placeholder}</option>}
    {groups
      ? groups.map((group) => <optgroup key={group.label} label={group.label}>{group.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</optgroup>)
      : options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>
}

export function Panel({ title, description, actions, bodyClassName = '', className = '', children }: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  bodyClassName?: string
  className?: string
  children: ReactNode
}) {
  return <section className={`fl-panel ${className}`}>
    {(title || actions) && <header className="fl-panel-head">
      <div className="fl-panel-title">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="fl-panel-actions">{actions}</div>}
    </header>}
    <div className={`fl-panel-body ${bodyClassName}`}>{children}</div>
  </section>
}

export function CollapsiblePanel({ open, onOpenChange, title, summary, actions, children, bodyClassName = '', className = '' }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  summary?: ReactNode
  actions?: ReactNode
  children: ReactNode
  bodyClassName?: string
  className?: string
}) {
  return <section className={`fl-panel fl-panel-collapsible ${className}`}>
    <button type="button" className="fl-panel-head fl-panel-toggle" aria-expanded={open} onClick={() => onOpenChange(!open)}>
      <span className="fl-chevron">{open ? <ChevronDown /> : <ChevronRight />}</span>
      <div className="fl-panel-title"><h3>{title}</h3></div>
      {summary && <span className="fl-panel-summary">{summary}</span>}
      {actions && <span className="fl-panel-actions" onClick={(event) => event.stopPropagation()}>{actions}</span>}
    </button>
    {open && <div className={`fl-panel-body ${bodyClassName}`}>{children}</div>}
  </section>
}

export function Disclosure({ summary, children, defaultOpen = false, className = '', contentClassName = '' }: { summary: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string; contentClassName?: string }) {
  const [open, setOpen] = useState(defaultOpen)
  return <div className={`fl-disclosure ${className}`}>
    <button type="button" className="fl-disclosure-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="fl-chevron">{open ? <ChevronDown /> : <ChevronRight />}</span>{summary}
    </button>
    {open && <div className={`fl-disclosure-content ${contentClassName}`}>{children}</div>}
  </div>
}

export function Alert({ tone = 'gold', title, className = '', children }: { tone?: 'gold' | 'ember' | 'sage'; title?: ReactNode; className?: string; children?: ReactNode }) {
  return <div role={tone === 'ember' ? 'alert' : 'status'} className={`fl-alert fl-alert-${tone} ${className}`}>
    {title && <strong>{title}</strong>}
    {children && <span>{children}</span>}
  </div>
}

export function EmptyState({ icon, title, description, action, compact = false, className = '' }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; compact?: boolean; className?: string }) {
  return <div className={`fl-empty ${compact ? 'fl-empty-compact' : ''} ${className}`}>
    {icon}
    <strong>{title}</strong>
    {description && <span>{description}</span>}
    {action && <div className="fl-empty-action">{action}</div>}
  </div>
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="fl-kbd">{children}</kbd>
}

export function SegmentedControl({ value, onValueChange, options, disabled, ariaLabel }: {
  value: string
  onValueChange: (value: string) => void
  options: { value: string; label: string }[]
  disabled?: boolean
  ariaLabel?: string
}) {
  return <div className="fl-segmented" role="group" aria-label={ariaLabel}>
    {options.map((option) => <button key={option.value} type="button" disabled={disabled} aria-pressed={value === option.value} className={value === option.value ? 'fl-segmented-active' : ''} onClick={() => onValueChange(option.value)}>{option.label}</button>)}
  </div>
}

export interface MenuItem { label: ReactNode; icon?: ReactNode; danger?: boolean; disabled?: boolean; onSelect: () => void }

export function DropdownMenu({ trigger, items, label }: { trigger: ReactNode; items: MenuItem[]; label: string }) {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<{ top: number; right: number }>()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const place = () => {
      const rect = ref.current?.getBoundingClientRect()
      if (!rect) return
      setAnchor({ top: rect.bottom + 4, right: Math.max(4, window.innerWidth - rect.right) })
    }
    place()
    const close = () => setOpen(false)
    const outside = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) close() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('mousedown', outside)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('mousedown', outside)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [open])
  return <div className="fl-menu" ref={ref}>
    <span onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={label}>{trigger}</span>
    {open && createPortal(
      <div className="fl-menu-list" role="menu" style={anchor ? { position: 'fixed', top: anchor.top, right: anchor.right, zIndex: 80 } : { position: 'fixed', visibility: 'hidden' }}>
        {items.map((item, index) => (
          <button key={index} type="button" role="menuitem" disabled={item.disabled} className={item.danger ? 'fl-menu-danger' : ''} onClick={() => { setOpen(false); item.onSelect() }}>
            {item.icon}<span>{item.label}</span>
          </button>
        ))}
      </div>,
      document.body,
    )}
  </div>
}

export function Popover({ open, onClose, label, anchor, width, className = '', children }: {
  open: boolean
  onClose: () => void
  label?: string
  /** 弹层锚定的元素；缺失时使用 CSS 定位（不推荐）。 */
  anchor?: RefObject<HTMLElement | null>
  /** 弹层目标宽度（px），会限制在视口内；缺失时使用 CSS 宽度。 */
  width?: number
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const target = anchor?.current
      if (!target) return
      const rect = target.getBoundingClientRect()
      const viewWidth = window.innerWidth
      const viewHeight = window.innerHeight
      const maxHeight = Math.min(600, viewHeight - 16)
      const height = ref.current?.offsetHeight ?? 0
      const measuredWidth = ref.current?.offsetWidth || Math.min(480, viewWidth - 16)
      const fitsBelow = rect.bottom + 6 + Math.min(height || maxHeight, maxHeight) <= viewHeight - 8
      const popoverWidth = Math.min(width ?? measuredWidth, viewWidth - 16)
      const next: CSSProperties = {
        position: 'fixed',
        maxHeight,
        top: fitsBelow ? rect.bottom + 6 : Math.max(8, rect.top - Math.min(height || maxHeight, maxHeight) - 6),
        left: Math.max(8, Math.min(rect.right - popoverWidth, viewWidth - popoverWidth - 8)),
      }
      if (width) {
        next.width = popoverWidth
      }
      setStyle(next)
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, anchor, width])
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) onClose() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div ref={ref} role="dialog" aria-label={label} className={`fl-popover ${className}`} style={style}>{children}</div>,
    document.body,
  )
}
