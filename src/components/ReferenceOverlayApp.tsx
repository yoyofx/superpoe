import { ReferencePage } from './ReferencePage'

const noop = () => {}

export function ReferenceOverlayApp() {
  return <main className="reference-overlay-surface">
    <ReferencePage
      suspended={false}
      onBack={noop}
      onSettings={noop}
      onCommunity={noop}
      overlayWindow
    />
  </main>
}
