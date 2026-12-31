// MP-WEIXIN only. A legacy single photo may learn its aspect ratio after the
// initial jump. Listen within this page, including galleries inside EventStory.
import { inject, nextTick, provide, ref, watch, type InjectionKey } from 'vue'
import { onHide, onReady, onUnload } from '@dcloudio/uni-app'

const photoResized: InjectionKey<() => void> = Symbol('detail photo resized')

export function usePhotoResizeNotice() {
  return inject(photoResized, undefined)
}

export function useCommentAnchor(target: () => string) {
  const ready = ref(false)
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let revision = 0
  let selector = ''
  let started = 0

  function invalidate() {
    revision++
    clearTimeout(timer)
    selector = ''
  }
  function cancel() {
    cancelled = true
    invalidate()
  }
  onHide(cancel)
  onUnload(cancel)
  onReady(() => {
    ready.value = true
  })

  function jump() {
    uni.pageScrollTo({ selector, duration: 0, offsetTop: -65 })
  }
  function checkAfterLayout() {
    const elapsed = Date.now() - started
    if (!selector || elapsed >= 12000) return
    const ticket = ++revision
    clearTimeout(timer)
    // Wait for the native view to commit the new image frame. Coalesce images
    // loaded together and ignore any pending measurements after a user gesture.
    timer = setTimeout(
      () => {
        if (ticket !== revision) return
        uni
          .createSelectorQuery()
          .select(selector)
          .boundingClientRect()
          .exec(([rect]) => {
            if (ticket !== revision || !rect || Date.now() - started >= 12000) return
            const height = uni.getWindowInfo?.()?.windowHeight
            if (rect.top < 0 || (height && rect.bottom > height && rect.top > 65)) jump()
          })
      },
      Math.max(80, 320 - elapsed),
    )
  }
  provide(photoResized, checkAfterLayout)
  watch(
    () => (ready.value && !cancelled ? target() : ''),
    async (id) => {
      invalidate()
      if (!id) return
      const ticket = revision
      await nextTick()
      if (ticket !== revision || target() !== id) return
      selector = '#comment-' + id
      started = Date.now()
      jump()
      // Also cover cached images resolved during the opening transition.
      checkAfterLayout()
    },
  )
  return cancel
}
