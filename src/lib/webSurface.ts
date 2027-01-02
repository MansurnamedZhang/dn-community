// H5 renders the accessible name on uni-input's wrapper instead of the native editor.
function labelEditors(root: Element) {
  const selector = 'uni-input[aria-label],uni-textarea[aria-label]'
  const apply = (wrapper: Element) => {
    const label = wrapper.getAttribute('aria-label')
    const editor = wrapper.querySelector('input,textarea')
    if (
      label &&
      editor &&
      !editor.hasAttribute('aria-labelledby') &&
      editor.getAttribute('aria-label') !== label
    )
      editor.setAttribute('aria-label', label)
  }
  if (root.matches(selector)) apply(root)
  else if (root.matches('input,textarea')) {
    const wrapper = root.closest(selector)
    if (wrapper) apply(wrapper)
  }
  root.querySelectorAll(selector).forEach(apply)
}

// Older Android WebViews display the fallback dialog but don't implement the
// native modal focus boundary or Escape/cancel sequence.
function fallbackKeys(event: KeyboardEvent) {
  if (event.isComposing || (event.key !== 'Tab' && event.key !== 'Escape')) return
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
  if (!dialog || typeof dialog.showModal === 'function') return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Escape') {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    return
  }
  const controls = Array.from(
    dialog.querySelectorAll<HTMLElement>('button,input,textarea,select,[tabindex="0"]'),
  ).filter((node) => node.getClientRects().length && !node.hasAttribute('disabled') && node.tabIndex >= 0)
  if (!controls.length) return
  const i = controls.findIndex((node) => node === document.activeElement)
  const next =
    i < 0
      ? event.shiftKey
        ? controls.length - 1
        : 0
      : (i + (event.shiftKey ? -1 : 1) + controls.length) % controls.length
  controls[next].focus()
}

function onAndroidBack(event: Event) {
  const popup = document.querySelector<HTMLDialogElement>('dialog[open]')
  if (popup) {
    event.preventDefault()
    popup.dispatchEvent(new Event('cancel', { cancelable: true }))
    return
  }
  if (document.querySelector('.share-sheet')) {
    event.preventDefault()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    return
  }
  const back = Array.from(
    document.querySelectorAll<HTMLElement>(
      'uni-modal .uni-modal__btn_default, .browser-login .pair-close, .gate .web-password-mode, .event-preview .close-preview, .post-preview .post-link, .root .tools [aria-expanded="true"]',
    ),
  ).find((el) => el.getClientRects().length && !el.hasAttribute('disabled'))
  if (back) {
    event.preventDefault()
    back.click()
  }
}

function isAndroidApp() {
  return navigator.userAgent.includes('DNCommunityAndroid/')
}

// Older shells always sent "1.0", independently of the installed APK version.
export function androidAppVersion() {
  const marker = /(?:^|\s)DNCommunityAndroid\/(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?=\s|$)/
  return navigator.userAgent.match(marker)?.[1] ?? ''
}

export function isOnlineAndroidApp() {
  return !!androidAppVersion() && /(?:^|\s)DNOnline\/1(?=\s|$)/.test(navigator.userAgent)
}

// A bundled APK cannot replace its local assets by reloading the document.
export function supportsWebUpdates() {
  return !isAndroidApp() || isOnlineAndroidApp()
}

let updatePort: MessagePort | undefined

export function checkAndroidUpdate() {
  if (!updatePort) return false
  try {
    updatePort.postMessage('check')
    return true
  } catch {
    return false
  }
}

export function initWebSurface() {
  const root = document.documentElement
  const compact = window.matchMedia('(max-width: 959.98px)')
  const update = () => root.classList.toggle('dn-mobile', compact.matches)
  update()
  if (compact.addEventListener) compact.addEventListener('change', update)
  else compact.addListener(update)
  const isApk = isAndroidApp()
  root.classList.toggle('dn-apk', isApk)
  if (isApk) {
    window.addEventListener('dn-before-back', onAndroidBack)
    // Android can deliver both ports before the account or poster page mounts.
    window.addEventListener('message', (event) => {
      if (event.source !== null || event.ports.length !== 1) return
      if (event.data === 'dn-update-port' && androidAppVersion()) {
        updatePort?.close()
        updatePort = event.ports[0]
        return
      }
      if (event.data !== 'dn-poster-port') return
      const native = window as Window & { dnPosterPort?: MessagePort }
      native.dnPosterPort?.close()
      native.dnPosterPort = event.ports[0]
    })
  }
  document.addEventListener('keydown', fallbackKeys, true)
  labelEditors(root)
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target as Element
        if (target.matches('uni-input,uni-textarea')) labelEditors(target)
        continue
      }
      record.addedNodes.forEach((node) => {
        if (node instanceof Element) labelEditors(node)
      })
    }
  })
  observer.observe(root, { childList: true, subtree: true, attributeFilter: ['aria-label'] })
  return isApk
}
