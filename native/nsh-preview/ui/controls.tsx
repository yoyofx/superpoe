import { effect, signal, Text, View, type ViewRef } from 'nsh'
import { Button, Input } from 'nsh/base'

export const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 } as const

export function Action(props: {
  label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; selected?: boolean;
  buttonRef?: (button: ViewRef) => void;
}) {
  return <Button ref={props.buttonRef} accessibilityLabel={props.accessibilityLabel ?? props.label} onPress={props.onPress}
    disabled={props.disabled} selected={props.selected ?? false}
    style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 5,
      backgroundColor: props.selected ? '#185488' : '#263b52', opacity: props.disabled ? 0.45 : 1 }}>
    <Text style={{ color: '#ffffff', fontSize: 14 }}>{props.label}</Text>
  </Button>
}

export function Caption(props: { value: string; color?: string }) {
  return <Text style={{ color: props.color ?? '#b9c9da', fontSize: 14 }}>{props.value}</Text>
}

export function Field(props: {
  label: string; value: string; onChange: (value: string) => void; onSubmit?: () => void; placeholder?: string;
  multiline?: boolean; minHeight?: number; disabled?: boolean; masked?: boolean; autoFocus?: boolean;
  onKeyDown?: (event: { code: string; repeat: boolean; modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean; altGraph: boolean } }) => void;
}) {
  return <Input accessibilityLabel={props.label} placeholder={props.placeholder ?? props.label} value={props.value}
    onChange={({ value }) => props.onChange(value)} onSubmit={props.onSubmit} multiline={props.multiline} masked={props.masked}
    autoFocus={props.autoFocus} onKeyDown={props.onKeyDown}
    disabled={props.disabled} style={{ flexGrow: 1, minWidth: 90, minHeight: props.minHeight ?? (props.multiline ? 124 : 34),
      padding: 7, borderWidth: 1, borderColor: '#495c75', borderRadius: 4,
      backgroundColor: '#141e2a', color: '#ffffff', fontSize: 14 }} />
}

export function EditField(props: {
  label: string; value: string; applyLabel: string; apply: (value: string) => void;
  multiline?: boolean; disabled?: boolean; validate?: (value: string) => string | undefined;
  resetKey?: string; normalize?: (value: string) => string;
}) {
  const draft = signal('')
  effect(() => { props.resetKey; draft.set(props.value) })
  const validation = () => draft() === props.value ? undefined : props.validate?.(draft())
  const canApply = () => !props.disabled && draft() !== props.value && !validation()
  const submit = () => {
    if (!canApply()) return
    if (props.normalize) draft.set(props.normalize(draft()))
    if (draft() !== props.value) props.apply(draft())
  }
  return <View style={{ gap: 4 }}>
    <Caption value={props.label} />
    <View style={props.multiline ? { gap: 6 } : row}>
      <Field label={props.label} value={draft()} onChange={draft.set} onSubmit={props.multiline ? undefined : submit}
        multiline={props.multiline} disabled={props.disabled} />
      <Action label={props.applyLabel} onPress={submit} disabled={!canApply()} />
    </View>
    <If when={validation()}><Caption value={validation()!} color="#ffac98" /></If>
  </View>
}
