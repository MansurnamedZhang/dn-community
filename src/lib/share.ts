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
// #ifdef H5
import { sharedWebOrigins } from './webOrigins'
// #endif
export { shareTitle, shareLabels, type ShareTarget } from './shareTarget'

// An external share may have gone through sign-in and admission. Don't pop
// back into either transient page. In-app chat cards still use normal back.
export function returnToCommunity() {
  uni.reLaunch({ url: '/pages/index' })
}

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
let cardOrigins: readonly string[] = [origin]
// #ifdef H5
if (import.meta.env.VITE_DN_MODE === 'shared') cardOrigins = sharedWebOrigins(origin)
// #endif
export function shareUrl(target: ShareTarget) {
  return webShareUrl(target, cardOrigins[0])
}
export function shareBody(target: ShareTarget) {
  return cardText(target, cardOrigins[0])
}
export function readCard(body: string) {
  for (const site of cardOrigins) {
    const target = readShareText(body, site)
    if (target) return target
  }
}
export function compactPreview(body: string) {
  for (const site of cardOrigins) {
    const preview = previewText(body, site)
    if (preview !== body) return preview
  }
  return body
}
export type ShareItem = Entry | Listing
export function toTarget(item: ShareItem): ShareTarget {
  return { kind: 'kind' in item ? item.kind : 'listing', id: item.id }
}
export function shareable(item?: ShareItem) {
  return !!item && ('kind' in item ? !item.cancelled && !item.hidden : item.status === 'active')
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
interface SheetActions {
  open: (target: ShareTarget) => void
  beginPicking: () => () => void
}
const sheetKey: InjectionKey<SheetActions> = Symbol('share')
export function useOpenShare() {
  return inject(sheetKey)?.open
}
export function usePosterPicker() {
  return inject(sheetKey)?.beginPicking
}
export function usePageShare(current?: () => ShareItem | undefined) {
  const sharing = ref<ShareTarget>()
  const available = computed(() => sharing.value && canShare(sharing.value))
  let picker: symbol | undefined
  function closeShare() {
    picker = undefined
    sharing.value = undefined
  }
  provide(sheetKey, {
    open(target) {
      if (!canShare(target)) return toast('这条内容已无法分享')
      picker = undefined
      sharing.value = target
    },
    beginPicking() {
      const id = Symbol()
      picker = id
      return () => {
        if (id === picker) picker = undefined
      }
    },
  })
  watch(() => state.me.id, closeShare)
  watch(available, (allowed) => {
    if (sharing.value && !allowed) {
      closeShare()
      if (state.me.active) toast('这条内容已无法分享')
    }
  })
  // Opening the OS photo picker can hide the page. All membership and content
  // checks above still apply, and an old picker cannot keep a new sheet open.
  onHide(() => {
    if (!picker || !available.value) closeShare()
  })
  function shareMessage(options?: { from?: string; target?: { dataset?: Record<string, unknown> } }) {
    const item = current?.()
    const dataset = options?.from === 'button' ? options.target?.dataset : undefined
    const target =
      (dataset && parseTarget(dataset.kind, dataset.id)) || sharing.value || (item && toTarget(item))
    return externalCard(target && canShare(target) ? target : undefined)
  }
  return { sharing, closeShare, shareMessage }
}
