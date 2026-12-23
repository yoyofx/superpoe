import type { BuildContextSnapshot } from '../equipmentDifference/types.js'

export type EquipmentCalculatorLanguage = 'en' | 'zh-rCN' | 'zh-rTW' | 'ko-KR'

export interface EquipmentCalculatorPayload {
  raw: string
  context: BuildContextSnapshot | null
  language: EquipmentCalculatorLanguage
}
