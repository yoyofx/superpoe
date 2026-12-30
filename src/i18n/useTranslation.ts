import { useCallback, useEffect } from 'react'
import { useTreeStore } from '@/store/treeStore'
import type { Language } from '@/i18n/translationLoader'
import { LANGUAGE_LOCALES, uiMessage, type UiMessage } from '@/i18n/uiLocale'
import { desktopMessages } from '@/i18n/desktop'

type Translations = Record<string, string>

const messages: Readonly<Record<string, UiMessage>> = desktopMessages

function normalizeLanguage(language: Language | 'zh' | undefined): Language {
  if (language === 'zh') return 'zh-rCN'
  if (language === 'zh-rCN' || language === 'zh-rTW' || language === 'ko-KR') return language
  return 'en'
}

export function useTranslation() {
  const lang = useTreeStore((s) => normalizeLanguage(s.language))
  const translationRevision = useTreeStore((s) => s.translationRevision)
  const storeSetLanguage = useTreeStore((s) => s.setLanguage)

  useEffect(() => {
    document.documentElement.lang = LANGUAGE_LOCALES[lang]
  }, [lang])

  const t = useCallback(
    (key: string, params?: Record<string, string | number>) => {
      const message = messages[key]
      return message?.en == null ? key : uiMessage(message, lang, params)
    },
    [lang, translationRevision],
  )

  const setLanguage = useCallback(
    (language: Language) => {
      storeSetLanguage(language)
    },
    [storeSetLanguage],
  )

  return { t, lang, setLanguage }
}

export function getTranslations(lang: Language = 'en'): Translations {
  const language = normalizeLanguage(lang)
  return Object.fromEntries(Object.entries(messages).map(([key, message]) => [key, message[language]]))
}

export type { Language as Lang, Translations }
