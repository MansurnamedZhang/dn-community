import { computed, inject, provide, ref, watch } from 'vue'
import type { InjectionKey } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import { state, phase, toast } from './store'
import type { Entry, Listing } from './model'
import {
  cardText,
  compactPreview as previewText,
  externalCard,
  parseTarget,
  readShareText,
  webShareUrl,
  type ShareTarget,
} from './shareTarget'
export { shareTitle, shareLabels, type ShareTarget } from './shareTarget'

let origin = ''
// #ifdef H5
origin = window.location.origin
// #endif
// #ifdef MP-WEIXIN
origin =
  import.meta.env.VITE_DN_MODE === 'shared'
    ? import.meta.env.VITE_DN_WEB_ORIGIN || ''
    : 'http://127.0.0.1:37861'
// #endif
export function shareUrl(target: ShareTarget) {
  return webShareUrl(target, origin)
}
export function shareBody(target: ShareTarget) {
  return cardText(target, origin)
}
export function readCard(body: string) {
  return readShareText(body, origin)
}
export function compactPreview(body: string) {
  return previewText(body, origin)
}
export type ShareItem = Entry | Listing
export function toTarget(item: ShareItem): ShareTarget {
  return { kind: 'kind' in item ? item.kind : 'listing', id: item.id }
}
export function shareable(item?: ShareItem) {
  return !!item && ('kind' in item ? !item.cancelled : item.status === 'active')
}
export function shareItem(target: ShareTarget): ShareItem | undefined {
  if (phase.value !== 'ready' || !state.me.active || !parseTarget(target.kind, target.id)) return
  const item =
    target.kind === 'listing'
      ? state.listings.find((l) => l.id === target.id)
      : state.entries.find((e) => e.id === target.id && e.kind === target.kind)
  if (shareable(item)) return item
}
export function canShare(target: ShareTarget) {
  return !!shareItem(target)
}

// A page owns one sheet even when there are hundreds of feed items. Never
// reuse another page's selection in the native WeChat menu.
const sheetKey: InjectionKey<(target: ShareTarget) => void> = Symbol('share')
export function useOpenShare() {
  return inject(sheetKey)
}
export function usePageShare(current?: () => ShareItem | undefined) {
  const sharing = ref<ShareTarget>()
  const available = computed(() => sharing.value && canShare(sharing.value))
  function closeShare() {
    sharing.value = undefined
  }
  provide(sheetKey, (target) => {
    if (!canShare(target)) return toast('这条内容已无法分享')
    sharing.value = target
  })
  watch(() => state.me.id, closeShare)
  watch(available, (allowed) => {
    if (sharing.value && !allowed) {
      closeShare()
      if (state.me.active) toast('这条内容已无法分享')
    }
  })
  onHide(closeShare)
  function shareMessage(options?: { from?: string; target?: { dataset?: Record<string, unknown> } }) {
    const item = current?.()
    const dataset = options?.from === 'button' ? options.target?.dataset : undefined
    const target =
      (dataset && parseTarget(dataset.kind, dataset.id)) || sharing.value || (item && toTarget(item))
    return externalCard(target && canShare(target) ? target : undefined)
  }
  return { sharing, closeShare, shareMessage }
}
