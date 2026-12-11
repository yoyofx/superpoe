import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import type { FilterSound } from '@/types/filterPlan'
import { useFilterLabel } from '../i18n'
import { Button } from './ui'

/** 游戏内置音效的本地副本命名：public/sounds/alert-sound-1.ogg（也支持 mp3/wav）。 */
const ALERT_EXTENSIONS = ['ogg', 'mp3', 'wav']

async function hasBuiltinFile(id: number): Promise<string | undefined> {
  for (const extension of ALERT_EXTENSIONS) {
    try {
      const response = await fetch(`/sounds/alert-sound-${id}.${extension}`, { method: 'HEAD' })
      if (response.ok) return `/sounds/alert-sound-${id}.${extension}`
    } catch { /* 静态文件不存在时继续尝试下一个扩展名 */ }
  }
  return undefined
}

/** 试听一条规则的音效；再次点击停止。 */
export function SoundPreviewButton({ sound, file, className }: { sound?: FilterSound; file?: File; className?: string }) {
  const l = useFilterLabel()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const urlRef = useRef<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [builtinSource, setBuiltinSource] = useState<string | null>(null)
  const [checked, setChecked] = useState(false)

  useEffect(() => {
    if (!sound || !('id' in sound)) {
      setChecked(false)
      setBuiltinSource(null)
      return
    }
    let cancelled = false
    setChecked(false)
    void hasBuiltinFile(sound.id).then((source) => {
      if (cancelled) return
      setBuiltinSource(source ?? null)
      setChecked(true)
    })
    return () => { cancelled = true }
  }, [sound])

  function stop() {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current = null
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current)
      urlRef.current = null
    }
    setPlaying(false)
  }

  useEffect(() => stop, [])

  async function play() {
    if (!sound) return
    if (playing) {
      stop()
      return
    }
    let source: string | undefined
    if ('id' in sound) {
      source = builtinSource ?? undefined
    } else if (file) {
      const url = URL.createObjectURL(file)
      urlRef.current = url
      source = url
    }
    if (!source) return
    const audio = new Audio(source)
    audio.volume = 'id' in sound ? Math.min(1, (sound.volume ?? 100) / 300) : 1
    audio.onended = () => setPlaying(false)
    audio.onerror = () => setPlaying(false)
    audioRef.current = audio
    setPlaying(true)
    try {
      await audio.play()
    } catch {
      setPlaying(false)
    }
  }

  const missingBuiltin = sound !== undefined && 'id' in sound && checked && !builtinSource
  const customMissing = sound !== undefined && !('id' in sound) && !file
  const disabled = !sound || missingBuiltin || customMissing
  const hint = !sound
    ? l('No drop sound set; the game default applies', '未设置掉落音效，使用游戏默认音效', '未設定掉落音效，使用遊戲預設音效')
    : 'id' in sound
      ? missingBuiltin
        ? l(`Preview built-in sound ${sound.id} in game`, `可在游戏内试听内置音效 ${sound.id}`, `可在遊戲內試聽內建音效 ${sound.id}`)
        : l(`Built-in sound ${sound.id}`, `内置音效 ${sound.id}`, `內建音效 ${sound.id}`)
      : customMissing
        ? l('Upload the file to preview it', '上传文件后可试听', '上傳檔案後可試聽')
        : sound.file

  return (
    <span className={className} title={hint}>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void play()}
        disabled={disabled || ('id' in (sound ?? {}) ? !checked : false)}
        aria-label={playing ? l('Stop preview', '停止试听', '停止試聽') : l('Preview sound', '试听音效', '試聽音效')}
      >
        {playing ? <Square /> : <Volume2 />}
        {playing ? l('Stop', '停止', '停止') : l('Preview', '试听', '試聽')}
      </Button>
    </span>
  )
}
