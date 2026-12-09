import { signal, View, type Point, type StyleProp, type ViewStyle } from 'nsh'
import { Dialog } from 'nsh/base'
import { DEFAULT_UI_SCALE_PERCENT } from '@/engine/appSettings'

export const interfaceScalePercent = signal<number | null>(null)
export const interfaceScale = () => (interfaceScalePercent() ?? DEFAULT_UI_SCALE_PERCENT) / 100

// pageX/pageY are in window points; drag offsets and measure() use the layout space.
export function interfacePoint(x: number, y: number): Point {
  const scale = interfaceScale()
  return { x: x / scale, y: y / scale }
}

export function InterfaceViewport(props: { style?: StyleProp<ViewStyle>; children?: JSX.Element }) {
  const viewport = (): ViewStyle => {
    const scale = interfaceScale()
    const extent = `${100 / scale}%` as const
    return { position: 'absolute', top: 0, left: 0, width: extent, height: extent, scale, transformOrigin: 'top left' }
  }
  return <View style={{ flex: 1, overflow: 'hidden' }}>
    <View style={[props.style, viewport()]}>{props.children}</View>
  </View>
}

// Dialog content has its own layout root; the backdrop still fills the real window.
export function InterfaceDialog(props: Parameters<typeof Dialog>[0]) {
  return <Dialog {...props} style={{ flex: 1 }}>
    <InterfaceViewport style={props.style}>{props.children}</InterfaceViewport>
  </Dialog>
}
