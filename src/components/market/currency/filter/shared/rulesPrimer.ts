import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'

export function rulesPrimerContent(language: Language) {
  return {
    title: messages['filterShared.primer.title'][language],
    intro: messages['filterShared.primer.intro'][language],
    steps: [
      messages['filterShared.primer.match'][language],
      messages['filterShared.primer.order'][language],
      messages['filterShared.primer.apply'][language],
    ],
  }
}
