import { effect, signal, Text, View, type InputRef, type ViewRef } from 'nsh'
import { Button, Input, Slider } from 'nsh/base'
import type { Translate } from '@/i18n/desktop'

export const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 } as const

export function dateLabel(value: string | number | null, seconds = false) {
  if (value == null) return '—'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '—'
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    + (seconds ? `:${pad(date.getSeconds())}` : '')
}

export function Action(props: {
  label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; selected?: boolean;
  buttonRef?: (button: ViewRef) => void;
}) {
  return <Button ref={button => props.buttonRef?.(button)} accessibilityLabel={props.accessibilityLabel ?? props.label} onPress={props.onPress}
    disabled={props.disabled} selected={props.selected ?? false}
    hoverStyle={{ borderColor: '#626262', backgroundColor: '#292929' }}
    focusVisibleStyle={{ outlineWidth: 1, outlineColor: '#f1f1f1' }}
    style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, borderWidth: 1, maxWidth: '100%',
      borderColor: props.selected ? '#626262' : '#333333', backgroundColor: props.selected ? '#292929' : '#161616', opacity: props.disabled ? 0.45 : 1 }}>
    <Text style={{ color: props.selected ? '#f1f1f1' : '#d2d2d2', fontSize: 13 }}>{props.label}</Text>
  </Button>
}

export function Caption(props: { value: string; color?: string }) {
  return <Text style={{ color: props.color ?? '#d2d2d2', fontSize: 14 }}>{props.value}</Text>
}

export function OverlayOpacity(props: { t: Translate; value: number; save: (value: number) => void }) {
  return <View desktop={{ windowDrag: false }} style={row}>
    <Caption value={props.t('app.pinned')} />
    <Caption value={props.t('app.opacity') + ' ' + props.value + '%'} />
    <Slider accessibilityLabel={props.t('app.opacity')} min={45} max={100} step={1} value={props.value}
      onChangeEnd={({ value }) => props.save(value)} style={{ width: 96 }}
      trackStyle={{ height: 24, justifyContent: 'center' }} indicatorStyle={{ height: 5, backgroundColor: '#333333' }}
      rangeStyle={{ backgroundColor: '#bababa' }} thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: '#f1f1f1' }} />
  </View>
}

export function Field(props: {
  label: string; value: string; onChange: (value: string) => void; onSubmit?: () => void; placeholder?: string;
  multiline?: boolean; minHeight?: number; maxHeight?: number; disabled?: boolean; masked?: boolean; autoFocus?: boolean; compact?: boolean;
  inputRef?: (field: InputRef) => void; onFocus?: () => void; onBlur?: () => void; submitBehavior?: 'submit' | 'blurAndSubmit' | 'newline';
  onKeyDown?: (event: { code: string; repeat: boolean; modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean; altGraph: boolean } }) => void;
}) {
  return <Input accessibilityLabel={props.label} placeholder={props.placeholder ?? props.label} value={props.value}
    onChange={({ value }) => props.onChange(value)} onSubmit={props.onSubmit} multiline={props.multiline} masked={props.masked}
    ref={props.inputRef} autoFocus={props.autoFocus} onKeyDown={props.onKeyDown}
    onFocus={props.onFocus} onBlur={props.onBlur} submitBehavior={props.submitBehavior}
    disabled={props.disabled} style={{ flexGrow: 1, ...(props.compact ? { width: 64 } : { minWidth: 90 }),
      maxHeight: props.maxHeight, minHeight: props.minHeight ?? (props.multiline ? 124 : 34),
      padding: 7, borderWidth: 1, borderColor: '#333333', borderRadius: 9,
      backgroundColor: '#0a0a0a', color: '#f1f1f1', fontSize: 13 }} />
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
    <Caption value={props.label} color="#bababa" />
    <View style={props.multiline ? { gap: 6 } : row}>
      <Field label={props.label} value={draft()} onChange={draft.set} onSubmit={props.multiline ? undefined : submit}
        multiline={props.multiline} disabled={props.disabled} />
      <Action label={props.applyLabel} onPress={submit} disabled={!canApply()} />
    </View>
    <If when={validation()}><Caption value={validation()!} color="#ffac98" /></If>
  </View>
}
