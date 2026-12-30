import { filterSharedMessages as messages } from '@/i18n/messages/filterShared'
import type { Language } from '@/i18n/translationLoader'

export function newPlanGuideContent(language: Language) {
  return {
    chooseBase: {
      title: messages['filterShared.guide.chooseBase.title'][language],
      description: messages['filterShared.guide.chooseBase.description'][language],
    },
    review: {
      title: messages['filterShared.guide.review.title'][language],
      description: messages['filterShared.guide.review.description'][language],
    },
    expand: messages['filterShared.guide.expand'][language],
    collapse: messages['filterShared.guide.collapse'][language],
    base: {
      title: messages['filterShared.guide.base.title'][language],
      ready: messages['filterShared.guide.base.ready'][language],
      chosen: messages['filterShared.guide.base.chosen'][language],
      required: messages['filterShared.guide.base.required'][language],
      scan: messages['filterShared.guide.base.scan'][language],
    },
    rules: {
      title: messages['filterShared.guide.rules.title'][language],
      preset: messages['filterShared.guide.rules.preset'][language],
      presetDescription: messages['filterShared.guide.rules.presetDescription'][language],
      emptyDescription: messages['filterShared.guide.rules.emptyDescription'][language],
      review: messages['filterShared.guide.rules.review'][language],
    },
    save: {
      title: messages['filterShared.guide.save.title'][language],
      description: messages['filterShared.guide.save.description'][language],
    },
    saved: {
      needsSave: {
        title: messages['filterShared.guide.saved.needsSave.title'][language],
        description: messages['filterShared.guide.saved.needsSave.description'][language],
      },
      nextInstall: {
        title: messages['filterShared.guide.saved.nextInstall.title'][language],
        description: messages['filterShared.guide.saved.nextInstall.description'][language],
      },
      badge: messages['filterShared.guide.saved.badge'][language],
      savedDescription: messages['filterShared.guide.saved.savedDescription'][language],
      saveChanges: messages['filterShared.guide.saved.saveChanges'][language],
    },
    install: messages['filterShared.guide.install'][language],
  }
}
