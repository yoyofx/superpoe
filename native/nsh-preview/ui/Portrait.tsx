import { effect, Image, signal, Text, View } from 'nsh'
import lookup from '@editor-icons'

const own = <T,>(values: Record<string, T> | undefined, key: string): T | undefined =>
  values && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined

export function portraitSource(version?: string, image?: string): string | undefined {
  const portraits = version ? own(lookup.portraits, version) : undefined
  return image ? own(portraits?.images, image) : undefined
}

export function buildPortraitSource(version?: string, className?: string, ascendancyName?: string): string | undefined {
  if (!version || !className) return undefined
  const portraits = own(lookup.portraits, version)
  const player = own(portraits?.classes, className.trim().toLowerCase())
  if (!player) return undefined
  const image = (ascendancyName && own(player.ascendancies, ascendancyName.trim().toLowerCase())) || player.image
  return own(portraits?.images, image)
}

export function Portrait(props: { source?: string; label: string; size: number; round?: boolean }) {
  const loaded = signal('')
  const failed = signal('')
  effect(() => { props.source; loaded.set(''); failed.set('') })
  return <View style={{ width: props.size, height: props.size, flexShrink: 0, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', borderRadius: props.round ? props.size / 2 : 0,
    borderWidth: 1, borderColor: props.round ? '#333333' : '#333333', backgroundColor: '#070707' }}>
    <If when={!props.source || loaded() !== props.source}>
      <Text style={{ color: '#bababa', fontFamily: 'Georgia', fontSize: props.round ? 18 : 17 }}>{props.label.slice(0, 1)}</Text>
    </If>
    <If when={props.source && failed() !== props.source}>
      <Image src={props.source!} style={{ position: 'absolute', width: '100%', height: '100%', objectFit: 'cover',
        opacity: loaded() === props.source ? 1 : 0 }}
        onLoad={() => loaded.set(props.source ?? '')} onError={() => failed.set(props.source ?? '')} />
    </If>
  </View>
}
