import { useLiveFilterStore } from '../store'
import { BaseFilterModule } from './BaseFilterModule'
import { RulesModule } from './RulesModule'

export function EditorWorkspace() {
  const busy = useLiveFilterStore((state) => state.busy)
  return <fieldset className="fl-editor" disabled={!!busy} aria-busy={!!busy || undefined}>
    <section id="fl-module-base"><BaseFilterModule /></section>
    <section id="fl-module-rules"><RulesModule /></section>
  </fieldset>
}
