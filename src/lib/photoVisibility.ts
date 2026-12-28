import { getCurrentInstance, onBeforeUnmount, onMounted, ref } from 'vue'

// A generous margin preloads the next screen. Distant items release their cache leases.
export function usePhotoVisibility(selector: string, eager: boolean) {
  const visible = ref(eager)
  const vm = getCurrentInstance()
  let stop: (() => void) | undefined
  onMounted(() => {
    if (visible.value) return
    try {
      // #ifdef H5
      const element = vm?.proxy?.$el
      if (!element || typeof IntersectionObserver === 'undefined') {
        visible.value = true
        return
      }
      const browserObserver = new IntersectionObserver(
        (entries) => {
          if (entries.length) visible.value = entries[entries.length - 1].isIntersecting
        },
        { rootMargin: '240px 0px 450px' },
      )
      stop = () => browserObserver.disconnect()
      browserObserver.observe(element)
      // #endif
      // #ifdef MP-WEIXIN
      if (!vm?.proxy || typeof uni.createIntersectionObserver !== 'function') {
        visible.value = true
        return
      }
      const observer = uni.createIntersectionObserver(vm.proxy, { thresholds: [0, 0.001] })
      stop = () => observer.disconnect()
      observer.relativeToViewport({ top: 240, bottom: 450 }).observe(selector, (entry) => {
        visible.value = entry.intersectionRatio > 0
      })
      // #endif
    } catch {
      stop?.()
      visible.value = true
    }
  })
  onBeforeUnmount(() => stop?.())
  return { visible }
}
