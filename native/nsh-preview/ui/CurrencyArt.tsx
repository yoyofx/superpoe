import { cleanup, computed, effect, host, Image, signal } from 'nsh'
import lookup from '@editor-icons'
import { resolveItemIconName } from '@/engine/itemIcons'
import { editorIcons } from './editorIcons'
import { Icon } from './WorkbenchShell'

const index = { lookup: lookup.equipment }
const cache = new Map<string, Promise<string | null>>()
const waiting: (() => void)[] = []
let active = 0

async function load(id: string, name: string, visible: () => boolean) {
  if (active >= 4) await new Promise<void>(resolve => waiting.push(resolve))
  active++
  try {
    if (!visible()) return null
    const key = JSON.stringify([id, name])
    const existing = cache.get(key)
    if (existing) return await existing
    if (cache.size >= 96) cache.delete(cache.keys().next().value!)
    const request = host.call<string | null>('currencyMarket.icon', { id, name })
    cache.set(key, request)
    return await request
  } catch {
    cache.delete(JSON.stringify([id, name]))
    return null
  } finally {
    active--
    waiting.shift()?.()
  }
}

export function CurrencyArt(props: { id: string; name: string; size: number }) {
  const local = computed(() => resolveItemIconName(props.name, index) ?? resolveItemIconName(props.id, index))
  const image = editorIcons(() => [local()])
  const remote = signal<string | null>(null)
  effect(() => {
    remote.set(null)
    if (local()) return
    const { id, name } = props
    let visible = true
    const timer = setTimeout(() => {
      void load(id, name, () => visible).then(src => { if (visible) remote.set(src) })
    }, 120)
    cleanup(() => { visible = false; clearTimeout(timer) })
  })
  const source = () => image(local()) || remote()
  return <If when={source()} else={<Icon name="Coins" size={props.size} />}>
    <Image src={source()!} onError={() => remote.set(null)} style={{ width: props.size, height: props.size, flexShrink: 0, objectFit: 'contain' }} />
  </If>
}
