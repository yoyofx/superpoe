/** A safe local reference in an older chapter draft. Complete libraries use embedded images. */
export function normalizeStoryAsset(value: string): string | null {
  let path: string
  try { path = decodeURIComponent(value) } catch { return null }
  // Reject encoded separators too; URL resolution must never escape this content root.
  if (!path || path !== path.trim() || /[\\:%?#\u0000-\u001f\u007f]/.test(path) || path.startsWith('//')) return null
  path = path.replace(/^\//, '').replace(/^story-guide\//, '')
  if (!path || path.split('/').some(part => !part || part === '.' || part === '..')) return null
  return path
}

export const STORY_IMAGE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,image/avif'

export function isInlineStoryImage(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/]+={0,2}$/i.test(value)
    && (value.length - value.indexOf(',') - 1) % 4 === 0
}
