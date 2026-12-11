import { useLiveFilterStore } from '../store'

export function ToastHost() {
  const toast = useLiveFilterStore((state) => state.toast)
  if (!toast) return null
  return <div className={`fl-toast fl-toast-${toast.tone}`} role="status">{toast.text}</div>
}
