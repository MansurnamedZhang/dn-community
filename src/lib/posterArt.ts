import type { PosterTheme } from './poster'

// Keep files in the mini program package so that the gallery also works on a weak connection.
export const illustrations = [
  { key: 'tea', label: '茶山', paper: '#f3f5dc', ink: '#173e2a', accent: '#4a6736' },
  { key: 'coffee', label: '午后', paper: '#fff0d8', ink: '#562b1c', accent: '#974326' },
  { key: 'ride', label: '骑行', paper: '#e6f5ff', ink: '#10376f', accent: '#295ba0' },
  { key: 'rain', label: '听雨', paper: '#eef1f4', ink: '#253350', accent: '#545d73' },
  { key: 'lotus', label: '荷塘', paper: '#f8f5e6', ink: '#124747', accent: '#a43f49' },
  { key: 'studio', label: '共创', paper: '#1b2450', ink: '#fff2cf', accent: '#ffc66e' },
] as const

type IllustrationKey = (typeof illustrations)[number]['key']
export type PosterStyle = PosterTheme | IllustrationKey
export interface PosterArtwork {
  key: IllustrationKey | 'custom'
  src: string
  fit: 'cover' | 'contain'
}

export const gallery: { key: PosterStyle; label: string }[] = [
  { key: 'lake', label: '湖光' },
  { key: 'sunset', label: '落日' },
  { key: 'night', label: '月夜' },
  ...illustrations.map(({ key, label }) => ({ key, label })),
]

export function illustration(style: PosterStyle): PosterArtwork | undefined {
  if (style === 'lake' || style === 'sunset' || style === 'night') return
  if (!illustrations.some(({ key }) => key === style)) return
  let directory = '/static/posters/'
  // #ifdef MP-WEIXIN
  // Only the packaged editor needs these large backgrounds. Admission also
  // uses tea. The development watcher serves the original static directory.
  if (import.meta.env.PROD && style !== 'tea') directory = '/poster/static/'
  // #endif
  return { key: style, src: directory + style + '.jpg', fit: 'cover' }
}
