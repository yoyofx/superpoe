import { useEffect, useId, useRef } from 'react'
import { AlertTriangle } from 'lucide-react'

interface Props {
  title: string
  description: string
  cancelLabel: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: () => void
}

export function ControllerCoopConfirmDialog({ title, description, cancelLabel, confirmLabel, onCancel, onConfirm }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  return <dialog ref={dialog} className="confirm-dialog coop-confirm-dialog" role="alertdialog"
    aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event => {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }}>
    <AlertTriangle aria-hidden="true" />
    <h2 id={titleId}>{title}</h2>
    <p id={descriptionId}>{description}</p>
    <footer>
      <button type="button" onClick={onCancel}>{cancelLabel}</button>
      <button type="button" className="danger-command" onClick={onConfirm}>{confirmLabel}</button>
    </footer>
  </dialog>
}
