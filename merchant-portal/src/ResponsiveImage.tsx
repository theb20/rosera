import type { ImgHTMLAttributes } from 'react'

type HomeImageAsset = {
  name: string
  width: number
  height: number
  widths: number[]
  fallback: 'jpg' | 'png' | 'webp'
}

const HOME_IMAGE_ASSETS: Record<string, HomeImageAsset> = {
  '/imgs/hero/h2.png': {
    name: 'home-hero-h2',
    width: 1254,
    height: 1254,
    widths: [768, 1280, 1920],
    fallback: 'webp',
  },
  '/imgs/hero/h3.png': {
    name: 'home-hero-h3',
    width: 1672,
    height: 941,
    widths: [768, 1280, 1920],
    fallback: 'webp',
  },
  '/imgs/hero/h4.png': {
    name: 'home-hero-h4',
    width: 1122,
    height: 1402,
    widths: [768, 1280, 1920],
    fallback: 'webp',
  },
  '/imgs/hero/h5.png': {
    name: 'home-hero-h5',
    width: 1122,
    height: 1402,
    widths: [768, 1280, 1920],
    fallback: 'webp',
  },
  '/imgs/hero/maquillage.png': {
    name: 'home-hero-maquillage',
    width: 1672,
    height: 941,
    widths: [480, 768, 1024, 1440, 1672],
    fallback: 'jpg',
  },
  '/imgs/hero/visage.png': {
    name: 'home-hero-visage',
    width: 1402,
    height: 1122,
    widths: [480, 768, 1024, 1402],
    fallback: 'jpg',
  },
  '/imgs/hero/parfum.png': {
    name: 'home-hero-parfum',
    width: 1254,
    height: 1254,
    widths: [480, 768, 1024, 1254],
    fallback: 'jpg',
  },
  '/imgs/hero/noel-trio-oud.jpg': {
    name: 'home-hero-noel',
    width: 2990,
    height: 990,
    widths: [480, 768, 1024, 1440, 2048, 2880],
    fallback: 'jpg',
  },
  '/imgs/cat/cat1.png': {
    name: 'home-cat1',
    width: 1122,
    height: 1402,
    widths: [320, 480, 768, 1122],
    fallback: 'jpg',
  },
  '/imgs/cat/cat2.png': {
    name: 'home-cat2',
    width: 1122,
    height: 1402,
    widths: [320, 480, 768, 1122],
    fallback: 'jpg',
  },
  '/imgs/cat/cat3.png': {
    name: 'home-cat3',
    width: 1200,
    height: 1200,
    widths: [320, 480, 768, 1200],
    fallback: 'jpg',
  },
  '/imgs/cat/cat4.png': {
    name: 'home-cat4',
    width: 736,
    height: 1308,
    widths: [320, 480, 736],
    fallback: 'jpg',
  },
  '/imgs/cat/cat5.png': {
    name: 'home-cat5',
    width: 736,
    height: 913,
    widths: [320, 480, 736],
    fallback: 'jpg',
  },
  '/imgs/cat/cat6.png': {
    name: 'home-cat6',
    width: 735,
    height: 985,
    widths: [320, 480, 735],
    fallback: 'jpg',
  },
  '/imgs/logos/logo.png': {
    name: 'home-wordmark',
    width: 1917,
    height: 366,
    widths: [320, 640, 1040],
    fallback: 'png',
  },
}

type ResponsiveImageProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  'src' | 'srcSet' | 'sizes' | 'width' | 'height'
> & {
  src: string
  sizes?: string
  width?: number
  height?: number
}

function sourceSet(asset: HomeImageAsset, format: string): string {
  return asset.widths
    .map((width) => `/imgs/optimized/${asset.name}-${width}.${format} ${width}w`)
    .join(', ')
}

export default function ResponsiveImage({
  src,
  sizes,
  width,
  height,
  loading = 'lazy',
  decoding = 'async',
  fetchPriority = 'auto',
  ...imageProps
}: ResponsiveImageProps) {
  const asset = HOME_IMAGE_ASSETS[src]
  const imageWidth = width ?? asset?.width
  const imageHeight = height ?? asset?.height

  if (!asset) {
    return (
      <img
        {...imageProps}
        src={src}
        width={imageWidth}
        height={imageHeight}
        sizes={sizes}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
      />
    )
  }

  return (
    <picture>
      <source type="image/avif" srcSet={sourceSet(asset, 'avif')} sizes={sizes} />
      <source type="image/webp" srcSet={sourceSet(asset, 'webp')} sizes={sizes} />
      <img
        {...imageProps}
        src={src}
        srcSet={sourceSet(asset, asset.fallback)}
        sizes={sizes}
        width={imageWidth}
        height={imageHeight}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
      />
    </picture>
  )
}
