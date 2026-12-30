import type { UiTranslator } from './uiLocale.js'
import { marketFilterMessages } from './market.js'
import { agentMessages } from './messages/agent.js'
import { analysisMessages } from './messages/analysis.js'
import { appMessages } from './messages/app.js'
import { buildMessages } from './messages/build.js'
import { currencyMessages } from './messages/currency.js'
import { equipmentMessages } from './messages/equipment.js'
import { filterSharedMessages } from './messages/filterShared.js'
import { findBetterMessages } from './messages/findBetter.js'
import { inputMessages } from './messages/input.js'
import { liveFilterMessages } from './messages/liveFilter.js'
import { marketplaceMessages } from './messages/marketplace.js'
import { overlayMessages } from './messages/overlay.js'
import { priceMessages } from './messages/price.js'
import { referenceMessages } from './messages/reference.js'
import { timerMessages } from './messages/timer.js'
import { toolbarMessages } from './messages/toolbar.js'

export const desktopMessages = {
  ...marketFilterMessages,
  ...agentMessages,
  ...analysisMessages,
  ...appMessages,
  ...buildMessages,
  ...currencyMessages,
  ...equipmentMessages,
  ...filterSharedMessages,
  ...findBetterMessages,
  ...inputMessages,
  ...liveFilterMessages,
  ...marketplaceMessages,
  ...overlayMessages,
  ...priceMessages,
  ...referenceMessages,
  ...timerMessages,
  ...toolbarMessages,
}

export type DesktopMessageKey = keyof typeof desktopMessages
export type Translate = UiTranslator<DesktopMessageKey>
