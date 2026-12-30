import { cleanup, host, signal, Sound, View } from 'nsh'
import type { MarketMonitorSettings, MarketSoundId } from '@/types/market'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from '@/i18n/desktop'

type AlertSettings = Pick<MarketMonitorSettings, 'overlayEnabled' | 'soundEnabled' | 'doNotDisturb' | 'soundId'> & {
  schemaVersion: 1; volume: number
}

// One owner across both realms, including when Live continues outside the market workspace.
export function createAlertPreferences(onChange: (next: AlertSettings) => void) {
  const current = signal<AlertSettings | null>(null)
  const saving = signal(false)
  let loading: Promise<AlertSettings> | undefined
  function load() {
    const saved = current()
    if (saved) return Promise.resolve(saved)
    return loading ??= host.call<AlertSettings>('market.alertSettings').then(next => {
      current.set(next)
      return next
    }).finally(() => { loading = undefined })
  }
  async function save(patch: Partial<AlertSettings>) {
    if (saving() || !current()) return
    saving.set(true)
    try {
      const saved = await host.call<AlertSettings>('market.setAlertSettings', { ...current(), ...patch })
      current.set(saved)
      onChange(saved)
    } finally { saving.set(false) }
  }
  return { current, saving, load, save }
}

export interface LiveAlerts {
  preferences: ReturnType<typeof createAlertPreferences>
  preview: () => void
}

// Electron opportunityPreload patterns, rendered as local mono PCM instead of Web Audio.
type Tone = [hz: number, start: number, duration: number, wave: 'triangle' | 'sine' | 'square' | 'sawtooth']
const patterns: Record<MarketSoundId, Tone[]> = {
  'chime-rise': [[660, 0, 0.14, 'triangle'], [990, 0.11, 0.24, 'triangle']],
  'double-beep': [[740, 0, 0.1, 'square'], [740, 0.16, 0.1, 'square']],
  bell: [[523, 0, 0.3, 'sine'], [784, 0.015, 0.25, 'triangle']],
  digital: [[880, 0, 0.07, 'square'], [1320, 0.09, 0.1, 'square'], [1760, 0.21, 0.1, 'square']],
  alert: [[620, 0, 0.14, 'sawtooth'], [620, 0.18, 0.14, 'sawtooth']],
  soft: [[440, 0, 0.22, 'sine'], [554, 0.08, 0.28, 'sine']],
  triple: [[700, 0, 0.08, 'triangle'], [880, 0.1, 0.08, 'triangle'], [1100, 0.2, 0.13, 'triangle']],
  'low-pulse': [[300, 0, 0.18, 'sine'], [360, 0.2, 0.22, 'sine']],
  bright: [[1200, 0, 0.1, 'triangle'], [1500, 0.12, 0.18, 'triangle']],
  warble: [[520, 0, 0.32, 'triangle'], [780, 0.04, 0.28, 'sine']],
}
const soundIds = Object.keys(patterns) as MarketSoundId[]

function toneLabel(id: MarketSoundId, t: Translate) {
  switch (id) {
    case 'chime-rise': return t('marketplace.risingChime')
    case 'double-beep': return t('marketplace.doubleBeep')
    case 'bell': return t('marketplace.brightBell')
    case 'digital': return t('marketplace.digital')
    case 'alert': return t('marketplace.alert')
    case 'soft': return t('marketplace.soft')
    case 'triple': return t('marketplace.tripleTone')
    case 'low-pulse': return t('marketplace.lowPulse')
    case 'bright': return t('marketplace.brightTone')
    case 'warble': return t('marketplace.warble')
  }
}

function chime(id: MarketSoundId): Uint8Array {
  const rate = 44_100
  const tones = patterns[id]
  const frames = Math.round(rate * Math.max(...tones.map(([, start, duration]) => start + duration)))
  const result = new Uint8Array(44 + 2 * frames)
  const wav = new DataView(result.buffer)
  // Mono PCM RIFF header, followed by the selected tones.
  wav.setUint32(0, 0x52494646)
  wav.setUint32(4, result.length - 8, true)
  wav.setUint32(8, 0x57415645)
  wav.setUint32(12, 0x666d7420)
  wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true)
  wav.setUint16(22, 1, true)
  wav.setUint32(24, rate, true)
  wav.setUint32(28, rate * 2, true)
  wav.setUint16(32, 2, true)
  wav.setUint16(34, 16, true)
  wav.setUint32(36, 0x64617461)
  wav.setUint32(40, frames * 2, true)
  for (let frame = 0; frame < frames; frame++) {
    let sample = 0
    for (const [frequency, start, length, type] of tones) {
      const time = frame / rate - start
      if (time < 0 || time >= length) continue
      const progress = time < 0.012 ? time / 0.012 : (length - time) / (length - 0.012)
      const envelope = 0.0001 * 7800 ** progress
      const phase = frequency * time
      const sine = Math.sin(2 * Math.PI * phase)
      const wave = type === 'triangle' ? 2 / Math.PI * Math.asin(sine)
        : type === 'square' ? Math.sign(sine)
        : type === 'sawtooth' ? 2 * (phase - Math.round(phase)) : sine
      sample += 0.38 * envelope * wave
    }
    wav.setInt16(44 + frame * 2, Math.round(sample * 32767), true)
  }
  return result
}

// XAudio2 opens the output on first play, after the JS command is queued. Disposing on
// a duration timer can cut off a cold start. Keep one decoded clip per player until replaced.
export function createChimePlayer() {
  let clip: Awaited<ReturnType<typeof Sound.load>> | undefined
  let generation = 0
  function stop() {
    generation++
    clip?.dispose()
    clip = undefined
  }
  cleanup(stop)
  async function play(id: MarketSoundId, volume: number, allowed: () => boolean) {
    if (volume === 0) return
    stop()
    const request = generation
    const sound = await Sound.load(chime(id))
    if (generation !== request || !allowed()) {
      sound.dispose()
      return
    }
    clip = sound
    sound.play({ volume: volume / 100 })
    return sound.duration
  }
  return { play, stop }
}

export function MarketAlertSound(props: { t: Translate; alerts: LiveAlerts }) {
  const { t, alerts } = props
  const { current, load, save, saving } = alerts.preferences
  const draft = signal('')
  const player = createChimePlayer()
  const playing = signal(false)
  const failed = signal(false)
  const picking = signal(false)
  let mounted = true
  cleanup(() => { mounted = false })
  const number = () => /^\d{1,3}$/.test(draft()) ? Number(draft()) : NaN
  const valid = () => Number.isInteger(number()) && number() <= 100
  const busy = () => !current() || saving() || playing()
  const fail = () => { if (mounted) failed.set(true) }
  void load().then(value => { if (mounted) draft.set(String(value.volume)) }).catch(fail)

  async function update(patch: Partial<AlertSettings>) {
    if (busy()) return
    failed.set(false)
    try {
      await save(patch)
      if (mounted && patch.volume != null) draft.set(String(current()!.volume))
      if (mounted && patch.soundId) picking.set(false)
    } catch { fail() }
  }
  async function preview() {
    if (busy() || !valid() || !number()) return
    playing.set(true)
    failed.set(false)
    try {
      const duration = await player.play(current()!.soundId, number(), () => mounted)
      if (duration) await new Promise<void>(resolve => setTimeout(resolve, duration * 1000 + 100))
    } catch { fail() }
    finally { if (mounted) playing.set(false) }
  }
  const saveVolume = () => { if (valid()) void update({ volume: number() }) }
  return <View style={{ gap: 5 }}>
    <View style={row}>
      <Action label={current()?.overlayEnabled ? t('marketplace.overlayOn') : t('marketplace.overlayOff')}
        selected={!!current()?.overlayEnabled} disabled={busy()} onPress={() => void update({ overlayEnabled: !current()?.overlayEnabled })} />
      <Action label={current()?.doNotDisturb ? t('marketplace.dndOn') : t('marketplace.dndOff')}
        selected={!!current()?.doNotDisturb} disabled={busy()} onPress={() => void update({ doNotDisturb: !current()?.doNotDisturb })} />
      <Action label={current()?.soundEnabled ? t('marketplace.soundOn') : t('marketplace.soundOff')}
        selected={!!current()?.soundEnabled} disabled={busy()} onPress={() => void update({ soundEnabled: !current()?.soundEnabled })} />
      <Action label={t('marketplace.previewOverlay')} onPress={alerts.preview} />
    </View>
    <View style={row}>
      <Action label={t('marketplace.toneLabel') + toneLabel(current()?.soundId ?? 'chime-rise', t)}
        selected={picking()} disabled={busy()} onPress={() => picking.set(!picking())} />
      <Field label={t('marketplace.liveSoundVolume')}
        value={draft()} onChange={draft.set} disabled={busy()} onSubmit={saveVolume} />
      <Action label={t('marketplace.saveLiveVolume')}
        disabled={busy() || !valid() || number() === current()?.volume} onPress={saveVolume} />
      <Action label={t('marketplace.previewLiveSound')}
        disabled={busy() || !valid() || number() === 0} onPress={() => void preview()} />
    </View>
    <If when={picking()}>
      <View style={row}>
        {soundIds.map(id => <Action label={toneLabel(id, t)} disabled={busy()} selected={id === current()?.soundId}
          onPress={() => void update({ soundId: id })} />)}
      </View>
    </If>
    <Caption value={t('marketplace.volume0100DndOrOverlayOffKeepsHistoryWithout')} />
    <If when={failed()}><Caption value={t('marketplace.couldNotLoadSaveOrPlayLiveAlerts')} /></If>
  </View>
}
