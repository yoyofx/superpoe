import type { ComponentProps } from 'react'
import Lab from './Lab'
import { readPreferences } from './DeskPreferences'
import '../knowledge/workspace.css'
import './desk.css'

export default function CaptureLab({
  owner,
  ...props
}: Omit<ComponentProps<typeof Lab>, 'preferences'> & { owner?: string }) {
  return (
    <div className="kw-shell" style={{ display: 'contents' }}>
      <Lab {...props} preferences={readPreferences(owner)} />
    </div>
  )
}
