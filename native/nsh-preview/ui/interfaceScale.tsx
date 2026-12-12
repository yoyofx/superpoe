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

export function InterfaceViewport(props: { style?: StyleProp<ViewStyle>; pointerEvents?: ViewStyle['pointerEvents']; children?: JSX.Element }) {
  const viewport = (): ViewStyle => {
    const scale = interfaceScale()
    const extent = `${100 / scale}%` as const
    return { position: 'absolute', top: 0, left: 0, width: extent, height: extent, scale, transformOrigin: 'top left', pointerEvents: props.pointerEvents }
  }
  return <View style={{ flex: 1, overflow: 'hidden', pointerEvents: props.pointerEvents }}>
    <View style={[props.style, viewport()]}>{props.children}</View>
  </View>
}

// Dialog content has its own layout root; the backdrop still fills the real window.
export function InterfaceDialog(props: Parameters<typeof Dialog>[0]) {
  // The scaled layout covers the window; only its children should intercept an explicitly dismissible backdrop.
  const pointerEvents = () => props.closeOnBackdropPress === true ? 'box-none' as const : undefined
  return <Dialog {...props} style={{ flex: 1, pointerEvents: pointerEvents() }}>
    <InterfaceViewport style={props.style} pointerEvents={pointerEvents()}>{props.children}</InterfaceViewport>
  </Dialog>
}
