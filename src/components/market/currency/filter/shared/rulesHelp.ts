import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'

export const rulesHelpLabel = (language: Language) => messages['filterShared.help.label'][language]

export function rulesHelpContent(language: Language) {
  return {
    title: messages['filterShared.help.title'][language],
    heading: messages['filterShared.help.heading'][language],
    intro: messages['filterShared.help.intro'][language],
    steps: [
      messages['filterShared.help.example'][language],
      messages['filterShared.help.order'][language],
      messages['filterShared.help.prices'][language],
      messages['filterShared.help.safety'][language],
    ],
    footer: messages['filterShared.help.footer'][language],
  }
}
