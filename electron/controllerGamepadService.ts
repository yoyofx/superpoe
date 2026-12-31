import { setTimeout as delay } from 'node:timers/promises'
import type { ControllerState, Player } from '../src/types/controllerCoop.js'
import { XInputSource } from './macroXInput.js'
import { VirtualGamepad } from './virtualGamepad.js'

export type Scan = Map<number, ControllerState>

export class ControllerGamepadService {
  private readonly devices = new Map<Player, VirtualGamepad>()
  private readonly pendingRemoval = new Set<number>()
  private readonly input: XInputSource
  private connecting?: Player
  private disposed = false
  private coopScan?: (states: Scan) => void
  private active = false

  constructor() {
    this.input = new XInputSource(states => {
      for (const slot of this.pendingRemoval) {
        if (!states.has(slot)) this.pendingRemoval.delete(slot)
        else states.delete(slot)
      }
      this.coopScan?.(states)
    })
  }

  bindCoop(scan: (states: Scan) => void) {
    this.coopScan = scan
  }

  start() { this.input.start() }

  dispose() {
    this.disposed = true
    this.input.stop()
    for (const channel of this.devices.keys()) this.disconnect(channel)
  }

  physicalSlots(): number[] {
    const slots = this.input.connectedSlots()
    const virtual = [...this.devices.keys()].map(channel => this.slot(channel))
    return slots.filter(slot => !virtual.includes(slot) && !this.pendingRemoval.has(slot))
  }

  private slot(channel: Player) { return this.devices.get(channel)?.getSlot() }

  takeOver() {
    if (this.disposed || this.connecting || this.active) throw new Error('手柄正在切换，请稍后再试')
    if (!this.input.isSupported()) throw new Error(this.input.getError() || '当前系统不支持 XInput')
    this.active = true
  }

  async releaseCoop() {
    this.disconnect('A')
    this.disconnect('B')
    this.active = false
  }

  async connect(channel: Player) {
    if (!this.active) throw new Error('手柄未开启')
    if (this.disposed || this.connecting || this.devices.has(channel)) throw new Error('手柄连接正在进行中')
    this.connecting = channel
    const device = new VirtualGamepad()
    try {
      const removalDeadline = Date.now() + 2000
      while (this.pendingRemoval.size && Date.now() < removalDeadline) {
        const slots = this.input.connectedSlots()
        for (const slot of this.pendingRemoval) if (!slots.includes(slot)) this.pendingRemoval.delete(slot)
        if (this.pendingRemoval.size) await delay(30)
      }
      if (this.disposed || this.pendingRemoval.size) throw new Error('等待旧手柄释放超时')
      const before = this.input.connectedSlots()
      if (before.length >= 4) throw new Error('XInput 槽位不足，请释放其他手柄后重试')
      this.devices.set(channel, device)
      device.connectDevice()
      const deadline = Date.now() + 2000
      // ViGEm's logical index can be 0 for both clients. Confirm each attachment against XInput.
      while (Date.now() < deadline) {
        if (this.devices.get(channel) !== device) throw new Error('手柄连接已取消')
        const slots = this.input.connectedSlots()
        const added = slots.filter(slot => !before.includes(slot))
        if (before.some(slot => !slots.includes(slot)) || added.length > 1) throw new Error('手柄列表发生变化，请重新确认输入源')
        if (added.length === 1) {
          device.confirmSlot(added[0])
          return added[0]
        }
        await delay(30)
      }
      throw new Error('XInput 未识别新增虚拟手柄')
    } catch (error) {
      this.disconnect(channel)
      throw error
    } finally {
      this.connecting = undefined
    }
  }

  disconnect(channel: Player) {
    const device = this.devices.get(channel)
    if (!device) return
    const slot = device.getSlot()
    this.devices.delete(channel)
    if (slot !== undefined) this.pendingRemoval.add(slot)
    device.dispose()
  }

  submit(player: Player, state: ControllerState) {
    const device = this.devices.get(player)
    if (!device) throw new Error(`虚拟手柄 ${player} 已断开`)
    device.setPhysicalState(state)
  }
}
