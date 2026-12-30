import type { PriceCheckContextState, PriceCheckListingView } from '@/types/market'
import { formatUiNumber, type UiMessage } from '@/i18n/uiLocale'
import { commonMessages } from '@/i18n/messages/common'
import { currencyMessages } from '@/i18n/messages/currency'

export const PRICE_CURRENCY_OPTIONS: ReadonlyArray<{
  id: string
  aliases: readonly string[]
  label: UiMessage
}> = [
  { id: 'divine', aliases: ['divine', 'divine orb'], label: currencyMessages['currency.divineOrb'] },
  { id: 'exalted', aliases: ['exalted', 'exalted orb'], label: currencyMessages['currency.exaltedOrb'] },
  { id: 'chaos', aliases: ['chaos', 'chaos orb'], label: currencyMessages['currency.chaosOrb'] },
  { id: 'aug', aliases: ['aug', 'augmentation', 'orb of augmentation'], label: currencyMessages['currency.augmentation'] },
  { id: 'transmute', aliases: ['transmute', 'transmutation', 'orb of transmutation'], label: currencyMessages['currency.transmutation'] },
  { id: 'regal', aliases: ['regal', 'regal orb'], label: currencyMessages['currency.regalOrb'] },
  { id: 'vaal', aliases: ['vaal', 'vaal orb'], label: currencyMessages['currency.vaalOrb'] },
  { id: 'annul', aliases: ['annul', 'annulment', 'orb of annulment'], label: currencyMessages['currency.annulment'] },
  { id: 'alch', aliases: ['alch', 'alchemy', 'orb of alchemy'], label: currencyMessages['currency.alchemy'] },
  { id: 'mirror', aliases: ['mirror', 'mirror of kalandra'], label: currencyMessages['currency.mirrorOfKalandra'] },
]

export function priceCurrencyLabel(currency: string, language: PriceCheckContextState['language']): string {
  const normalized = currency.trim().toLocaleLowerCase().replace(/[_-]+/g, ' ')
  const option = PRICE_CURRENCY_OPTIONS.find((candidate) => candidate.aliases.includes(normalized))
  return option ? option.label[language] : currency
}

export function localizedPrice(
  price: PriceCheckListingView['price'],
  language: PriceCheckContextState['language'],
): string {
  if (!price) return commonMessages['common.noPrice'][language]
  return `${formatUiNumber(price.amount, language, { maximumFractionDigits: 2 })} ${priceCurrencyLabel(price.currency, language)}`
}
