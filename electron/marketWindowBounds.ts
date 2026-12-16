import type { Rectangle } from 'electron'

export const MARKET_ENHANCEMENT_WINDOW_RATIO = 0.85

export function marketEnhancementWindowBounds(
  bounds: Rectangle,
  ratio = MARKET_ENHANCEMENT_WINDOW_RATIO,
): Rectangle {
  const scale = Math.min(1, Math.max(0.75, ratio))
  const width = Math.max(1, Math.round(bounds.width * scale))
  return {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y,
    width,
    height: bounds.height,
  }
}
