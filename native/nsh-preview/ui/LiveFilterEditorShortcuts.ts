import { effect, keymap } from 'nsh'
import { currentWindow } from 'nsh/desktop'

export const liveFilterSaveKey = 'mod+s'
export const liveFilterPreviewKey = 'mod+enter'

export function bindLiveFilterEditorShortcuts(enabled: () => boolean, save: () => void, preview: () => void) {
  const window = currentWindow()
  effect(() => {
    // The main window is implicit. Keep the bindings owned by its active editor.
    if (!enabled() || !window.state()?.focused) return
    keymap.bind(liveFilterSaveKey, save, { when: 'notEditing' })
    keymap.bind(liveFilterPreviewKey, preview, { when: 'notEditing' })
  })
}
