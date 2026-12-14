import { host } from 'nsh'
import { loadTranslations, type GameAssetFetch, type Language, type PassiveLookup } from '@/i18n/translationLoader'

export const fetchPlannerAsset: GameAssetFetch = async path => {
  const data = await host.call<string | null>('build.plannerAsset', { path })
  return { ok: data !== null, text: async () => data ?? '', json: async () => JSON.parse(data ?? 'null') }
}

interface TranslationRequest {
  ready: Promise<void>
  passives: Promise<PassiveLookup | undefined>
}

const loading = new Map<Language, TranslationRequest>()
export function loadGameTranslations(language: Language): TranslationRequest {
  const existing = loading.get(language)
  if (existing) return existing
  let publish!: (lookup?: PassiveLookup) => void
  const passives = new Promise<PassiveLookup | undefined>(resolve => { publish = resolve })
  const ready = loadTranslations(language, fetchPlannerAsset,
    () => new Promise<void>(resolve => setTimeout(resolve, 0)), publish,
  ).finally(() => {
    publish()
    loading.delete(language)
  })
  const request = { ready, passives }
  loading.set(language, request)
  return request
}
