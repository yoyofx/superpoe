export const LANGUAGE_NAMES = {
  en: 'English',
  'zh-rCN': '简体中文',
  'zh-rTW': '繁體中文',
  'ko-KR': '한국어',
} as const

export type Language = keyof typeof LANGUAGE_NAMES

export type UiMessage = Readonly<Record<Language, string>>

export const LANGUAGE_LOCALES: Readonly<Record<Language, string>> = {
  en: 'en-US',
  'zh-rCN': 'zh-CN',
  'zh-rTW': 'zh-TW',
  'ko-KR': 'ko-KR',
}

export function defineUiMessages<const T extends Record<string, UiMessage>>(messages: T): T {
  return messages
}

export function uiMessage(message: UiMessage, language: Language, params?: Record<string, string | number>): string {
  const value = message[language]
  // Interpolate once: names, clipboard text and other user input are not templates.
  return params ? value.replace(/\{(\w+)\}/g, (token, key) =>
    Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : token) : value
}

export interface UiTranslator<Key extends string> {
  (key: Key, params?: Record<string, string | number>): string
  language: () => Language
}

export function createUiTranslator<Key extends string>(messages: Readonly<Record<Key, UiMessage>>, language: () => Language): UiTranslator<Key> {
  const t = (key: Key, params?: Record<string, string | number>) => uiMessage(messages[key], language(), params)
  return Object.assign(t, { language })
}

export function uiText(language: Language, en: string, zhCN: string, zhTW: string, koKR: string): string {
  return ({ en, 'zh-rCN': zhCN, 'zh-rTW': zhTW, 'ko-KR': koKR } satisfies UiMessage)[language]
}

export function formatUiNumber(value: number, language: Language, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(LANGUAGE_LOCALES[language], options).format(value)
}

export function formatUiDate(value: string | number | Date, language: Language, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(LANGUAGE_LOCALES[language], options).format(new Date(value))
}
