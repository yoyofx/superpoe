import { cleanup, host, signal, Sound, View } from 'nsh'
import { Action, Caption, Field, row } from './controls'
import type { Translate } from './editors'

function chime(): Uint8Array {
  const rate = 44_100
  const tones = [{ frequency: 660, start: 0, length: 0.14 }, { frequency: 990, start: 0.11, length: 0.24 }]
  const frames = Math.round(rate * 0.35)
  const result = new Uint8Array(44 + 2 * frames)
  const wav = new DataView(result.buffer)
  // Mono PCM RIFF header, followed by the two local chime tones.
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
    for (const { frequency, start, length } of tones) {
      const time = frame / rate - start
      if (time < 0 || time >= length) continue
      const progress = time < 0.012 ? time / 0.012 : (length - time) / (length - 0.012)
      const envelope = 0.0001 * 7800 ** progress
      const triangle = 2 / Math.PI * Math.asin(Math.sin(2 * Math.PI * frequency * time))
      sample += 0.38 * envelope * triangle
    }
    wav.setInt16(44 + frame * 2, Math.round(sample * 32767), true)
  }
  return result
}

export async function playMarketChime(volume: number, allowed: () => boolean | Promise<boolean>) {
  if (volume === 0) return
  const sound = await Sound.load(chime())
  try {
    if (!await allowed()) return
    sound.play({ volume: volume / 100 })
    await new Promise<void>(resolve => setTimeout(resolve, sound.duration * 1000 + 100))
  } finally {
    sound.dispose()
  }
}

export function MarketAlertSound(props: { t: Translate }) {
  const { t } = props
  const volume = signal<number | null>(null)
  const draft = signal('')
  const busy = signal(false)
  const failed = signal(false)
  let mounted = true
  cleanup(() => { mounted = false })
  const number = () => /^\d{1,3}$/.test(draft()) ? Number(draft()) : NaN
  const valid = () => Number.isInteger(number()) && number() <= 100

  function apply(value: number) {
    if (!mounted) return
    volume.set(value)
    draft.set(String(value))
  }
  void host.call<number>('market.alertVolume').then(apply).catch(() => { if (mounted) failed.set(true) })

  async function change(preview: boolean) {
    if (busy() || !valid()) return
    busy.set(true)
    failed.set(false)
    try {
      if (preview) await playMarketChime(number(), () => mounted)
      else apply(await host.call<number>('market.setAlertVolume', number()))
    } catch {
      if (mounted) failed.set(true)
    } finally {
      if (mounted) busy.set(false)
    }
  }
  return <View style={{ gap: 4 }}>
    <View style={row}>
      <Field label={t('Live sound volume', 'Live 提示音音量', 'Live 提示音音量', '실시간 알림음 음량')}
        value={draft()} onChange={draft.set} disabled={busy()} onSubmit={() => void change(false)} />
      <Action label={t('Save Live volume', '保存提示音音量', '儲存提示音音量', '알림음 음량 저장')}
        disabled={busy() || !valid() || number() === volume()} onPress={() => void change(false)} />
      <Action label={t('Preview Live sound', '试听 Live 提示音', '試聽 Live 提示音', '실시간 알림음 미리 듣기')}
        disabled={busy() || !valid() || number() === 0} onPress={() => void change(true)} />
    </View>
    <Caption value={t('0–100; 0 mutes Live alerts.', '0–100；0 为静音。', '0–100；0 為靜音。', '0–100, 0은 음소거입니다.')} />
    <If when={failed()}><Caption value={t('Could not access or play the Live sound.', '无法读取、保存或播放提示音。', '無法讀取、儲存或播放提示音。', '실시간 알림음을 읽거나 저장하거나 재생하지 못했습니다.')} /></If>
  </View>
}
