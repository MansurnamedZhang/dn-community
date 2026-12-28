import { img, state } from './store'

export interface PhotoSources {
  original: string
  display: string
  placeholder: string
  ratio?: number
}

// A display rendition never replaces the canonical URL used for editing or viewing a full image.
export function imageSources(url: string, size: 'thumb' | 'preview'): PhotoSources {
  const original = img(url)
  const id = original?.match(/\/api\/images\/([a-f0-9]{48})\?access=/)?.[1]
  const meta = id ? state.imageMeta?.[id] : undefined
  const local =
    meta?.art && ['coffee', 'studio', 'lake'].includes(meta.art)
      ? '/static/art/' + meta.art + '.png'
      : original
  const ratio = meta && meta.width > 0 && meta.height > 0 ? meta.width / meta.height : undefined
  if (local && /^\/static\/art\/(coffee|studio|lake)\.png$/.test(local)) {
    const display = size === 'thumb' ? local.replace('.png', '-thumb.png') : local
    return { original: local, display, placeholder: '', ratio }
  }
  const chosen = size === 'thumb' ? meta?.thumb || meta?.preview : meta?.preview
  return { original, display: chosen ? img(chosen) : original, placeholder: meta?.placeholder || '', ratio }
}
