// WeChat only. The parent share sheet owns the draft. Never send the content,
// local image path or sharing preferences through a URL or persistent storage.
import type { InjectionKey } from 'vue'
import type { ShareTarget } from './shareTarget'
import type { PosterStyle, PosterArtwork } from './posterArt'
import type { PosterPhoto } from './posterPhoto'

export type PosterSession = {
  owner: string
  target: ShareTarget
  closed: boolean
  release?: () => void
  saved?: {
    source: string
    include: boolean
    updated: boolean
    style: PosterStyle
    fit: PosterArtwork['fit']
    photo?: PosterPhoto
    fields: { intro: string; location: string; showIntro: boolean; showLocation: boolean }
  }
}
export const posterKey: InjectionKey<PosterSession> = Symbol('poster editor')
let pending: PosterSession | undefined

export function launchEditor(session: PosterSession, hold: () => () => void) {
  if (pending || session.closed || session.release) return
  session.release = hold()
  pending = session
  uni.navigateTo({
    url: '/poster/editor',
    fail() {
      if (pending !== session) return
      leaveEditor(session)
      uni.showToast({ title: '暂时无法打开海报，请重试', icon: 'none' })
    },
  })
}

export function takeEditor() {
  const session = pending
  pending = undefined
  return session
}

export function leaveEditor(session: PosterSession) {
  if (session === pending) pending = undefined
  session.release?.()
  session.release = undefined
}

export function discardEditor(session: PosterSession) {
  session.closed = true
  leaveEditor(session)
  session.saved?.photo?.dispose()
  session.saved = undefined
}
