import { onUnmounted, ref } from 'vue'

// uni-app renders buttons as custom elements on H5.
export const keyboardButton = {
  role: 'button',
  tabindex: 0,
  onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    // uni-app exposes a normalized currentTarget without native DOM methods.
    const button = document.activeElement
    if (!(button instanceof HTMLElement) || button.tagName !== 'UNI-BUTTON') return
    event.preventDefault()
    if (!event.repeat && !button.hasAttribute('disabled')) button.click()
  },
}

export function useDesktop() {
  const media = window.matchMedia('(min-width: 960px)')
  const desktop = ref(media.matches)
  const update = () => {
    desktop.value = media.matches
  }
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', update)
    onUnmounted(() => media.removeEventListener('change', update))
  } else {
    media.addListener(update)
    onUnmounted(() => media.removeListener(update))
  }
  return desktop
}
