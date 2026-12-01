import { isSinisterJewelSocket } from '@/engine/sinisterJewelSockets'
import type { TreeNode } from '@/types/tree'

export function isJewelRadiusSocket(node: TreeNode | undefined): boolean {
  return !!node && (node.isJewelSocket === true || node.type === 'JewelSocket' || node.type === 'Socket')
    && !node.noRadius && !isSinisterJewelSocket(node) && node.name !== 'Charm Socket'
}
