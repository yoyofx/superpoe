import { Action } from './controls'
import type { Translate } from './editors'

export function EquipmentOpenSourceAction(props: { t: Translate; name: string; locked: boolean; onOpen: () => void }) {
  return <Action label={props.t('Open source: ', '打开来源：', '開啟來源：', '출처 열기: ') + props.name}
    disabled={props.locked} onPress={props.onOpen} />
}
