import type { MacroTrigger, VirtualGamepadStatus } from '@/types/macro'
import type { AutoPotionBinding, AutoPotionResourceKey, AutoPotionState } from '@/types/autoPotion'
import type { DesktopMessageKey, Translate } from './desktop'
import { inputMessages } from './messages/input'

const controllerButtons: ReadonlyMap<string, DesktopMessageKey> = new Map([
  ['dpad:left', 'input.dpadLeft'], ['dpad:right', 'input.dpadRight'],
  ['dpad:up', 'input.dpadUp'], ['dpad:down', 'input.dpadDown'],
  ['button:left-thumb', 'input.leftStickButton'], ['button:right-thumb', 'input.rightStickButton'],
])

// The host persists a label alongside the stable input code. Localize at display time only.
export function defaultPotionBinding(resource: AutoPotionResourceKey): AutoPotionBinding {
  return resource === 'life'
    ? { device: 'controller', code: 'dpad:left', label: inputMessages['input.dpadLeft']['zh-rCN'] }
    : { device: 'controller', code: 'dpad:right', label: inputMessages['input.dpadRight']['zh-rCN'] }
}

export function inputLabel(t: Translate, binding?: MacroTrigger | null) {
  const key = binding?.device === 'controller' && controllerButtons.get(binding.code)
  return key ? t(key) : binding?.label
}

// Hosts also return detailed errors. Only translate their known status messages.
const potionMessages = [
  'input.autoPotionDisabled', 'input.potion.waitingGame', 'input.potion.connecting',
  'input.potion.unsupportedVersion', 'input.potion.waitingPlayer', 'input.potion.accessDenied',
  'input.potion.stopped', 'input.potion.zeroLife', 'input.potion.background', 'input.potion.connected',
] as const

export function potionStatusText(t: Translate, state: AutoPotionState) {
  const key = potionMessages.find(id => inputMessages[id]['zh-rCN'] === state.message)
  return key ? t(key) : state.message
}

const controllerStatus = ['input.driverAvailable', 'input.controllerConnected', 'input.clientMissing', 'input.driverMissing'] as const

export function controllerStatusText(t: Translate, status: VirtualGamepadStatus) {
  const key = controllerStatus.find(id => inputMessages[id]['zh-rCN'] === status.message)
  if (key === 'input.driverAvailable' && !status.connected) return t('input.theVirtualControllerConnectionHasNotBeenConfirmed')
  return key ? t(key) : status.message
}
