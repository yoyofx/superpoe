import { View, type JSX } from 'nsh'
import { InterfaceDialog as Dialog } from './interfaceScale'

export function LiveFilterPickerDialog(props: {
  title: string; onClose: () => void; children?: JSX.Element; wide?: boolean;
}) {
  return <Dialog open role="dialog" accessibilityLabel={props.title} animation="none" closeOnBackdropPress
    onOpenChange={({ open }) => { if (!open) props.onClose() }} backdropStyle={{ backgroundColor: '#030504b8' }}
    style={{ flex: 1, padding: 16, alignItems: 'center', justifyContent: 'center' }}>
    <View style={{ width: '100%', maxWidth: props.wide ? 900 : 640, height: '80%', maxHeight: 700,
      padding: 16, gap: 10, borderRadius: 6, borderWidth: 1, borderColor: '#5c5138', backgroundColor: '#151713' }}>
      {props.children}
    </View>
  </Dialog>
}
