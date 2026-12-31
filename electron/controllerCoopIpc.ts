import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ControllerMode, Control, CoopCommand } from '../src/types/controllerCoop.js'
import type { ControllerCoopService } from './controllerCoopService.js'

export function registerControllerCoopIpc(
  requireSender: (event: IpcMainInvokeEvent) => void,
  getService: () => ControllerCoopService | null,
) {
  function service(event: IpcMainInvokeEvent) {
    requireSender(event)
    const instance = getService()
    if (!instance) throw new Error('手柄双开服务不可用')
    return instance
  }
  ipcMain.handle('controller-coop:get-state', event => service(event).getState())
  ipcMain.handle('controller-coop:capture-trigger', (event, mode: ControllerMode) => service(event).captureTrigger(mode))
  ipcMain.handle('controller-coop:record-steps', (event, mode: ControllerMode, trigger?: Control) => service(event).recordSteps(trigger, mode))
  ipcMain.handle('controller-coop:cancel-capture', event => service(event).cancelCapture())
  ipcMain.handle('controller-coop:command', (event, command: CoopCommand) => service(event).command(command))
}
