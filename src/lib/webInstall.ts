import { reactive } from 'vue'

interface InstallEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const dismissalKey = 'dn-install-hint-dismissed'
let controller: ReturnType<typeof createWebInstall> | undefined

// One listener and one pending event for all pages in the current document.
export function initWebInstall() {
  return (controller ??= createWebInstall(window))
}

export function createWebInstall(browser: Window) {
  const { userAgent, maxTouchPoints } = browser.navigator
  // Android browsers often include a Chrome token even with a different menu.
  const oppoBrowser = /HeyTapBrowser|OppoBrowser|OPlusBrowser|ColorOSBrowser|com\.heytap\.browser/i.test(
    userAgent,
  )
  const chromeBrowser =
    /\bChrome\/\d/i.test(userAgent) &&
    !/Browser|EdgA\/|OPR\/|Version\/|\bwv\b|MicroMessenger|Quark|DuckDuckGo/i.test(userAgent)
  const mode = browser.matchMedia?.('(display-mode: standalone)')
  const standalone = () =>
    !!(mode?.matches || (browser.navigator as Navigator & { standalone?: boolean }).standalone)
  const state = reactive({
    site: browser.location.origin + '/',
    apk: /DNCommunityAndroid\//i.test(userAgent),
    oppoBrowser,
    chromeBrowser,
    wechat: /MicroMessenger/i.test(userAgent),
    apple: /iPad|iPhone|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1),
    android: /Android/i.test(userAgent),
    standalone: standalone(),
    installed: false,
    dismissed: false,
    available: false,
    busy: false,
    message: '',
  })
  try {
    state.dismissed = browser.sessionStorage.getItem(dismissalKey) === '1'
  } catch {
    // Embedded browsers may block storage. Keep the dismissal in memory.
  }

  function dismiss() {
    state.dismissed = true
    try {
      browser.sessionStorage.setItem(dismissalKey, '1')
    } catch {
      // The in-memory flag still applies across route changes.
    }
  }

  let pending: InstallEvent | undefined
  function clearPrompt() {
    pending = undefined
    state.available = false
    state.message = ''
  }
  browser.addEventListener('beforeinstallprompt', (event) => {
    const candidate = event as InstallEvent
    if (state.apk || state.standalone || state.wechat || typeof candidate.prompt !== 'function') return
    event.preventDefault()
    pending = candidate
    state.installed = false
    state.available = true
    state.message = ''
  })
  browser.addEventListener('appinstalled', () => {
    clearPrompt()
    state.installed = true
  })
  mode?.addEventListener?.('change', () => {
    state.standalone = standalone()
    if (state.standalone) clearPrompt()
  })

  async function install() {
    if (!pending || state.busy) return
    const event = pending
    clearPrompt()
    state.busy = true
    try {
      // prompt() must run in the original user gesture, before any await.
      await event.prompt()
      const { outcome } = await event.userChoice
      state.message =
        outcome === 'accepted' ? '已确认安装，请稍后查看桌面。' : '已取消安装，可随时用浏览器菜单添加。'
    } catch {
      state.message = '未能打开安装提示，请使用浏览器菜单。'
    } finally {
      state.busy = false
      if (state.installed || state.standalone || state.available) state.message = ''
    }
  }

  return { state, dismiss, install }
}
