import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'

export function libraryPurposeContent(language: Language) {
  return {
    label: messages['filterShared.library.label'][language],
    title: messages['filterShared.library.title'][language],
    description: messages['filterShared.library.description'][language],
    steps: [
      {
        title: messages['filterShared.library.quotes.title'][language],
        description: messages['filterShared.library.quotes.description'][language],
      },
      {
        title: messages['filterShared.library.rules.title'][language],
        description: messages['filterShared.library.rules.description'][language],
      },
      {
        title: messages['filterShared.library.write.title'][language],
        description: messages['filterShared.library.write.description'][language],
      },
    ],
  }
}
