import type { CSSProperties, ImgHTMLAttributes, ReactNode } from 'react'
import { FallbackImage } from '@/components/FallbackImage'
import type { TreeAssetSprite } from '@/engine/treeAssetIndex'

interface TreeAssetImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  sprite: TreeAssetSprite | null
  fallback?: ReactNode
}

/** Renders a standalone tree asset or one sprite cut from a shared atlas sheet. */
export function TreeAssetImage({ sprite, fallback = null, className, style, ...props }: TreeAssetImageProps) {
  if (!sprite) return <>{fallback}</>
  if (!sprite.cropped) {
    return <FallbackImage {...props} className={className} style={style} src={sprite.src} fallback={fallback} />
  }

  const cropStyle: CSSProperties = {
    ...style,
    width: `${(sprite.sheetWidth / sprite.width) * 100}%`,
    height: `${(sprite.sheetHeight / sprite.height) * 100}%`,
    left: `${-(sprite.x / sprite.width) * 100}%`,
    top: `${-(sprite.y / sprite.height) * 100}%`,
  }

  return (
    <FallbackImage
      {...props}
      className={className ? `tree-asset-crop ${className}` : 'tree-asset-crop'}
      style={cropStyle}
      src={sprite.src}
      fallback={fallback}
    />
  )
}
