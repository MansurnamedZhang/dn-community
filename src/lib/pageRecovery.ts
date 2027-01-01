import { onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue'
import { commentDrafts } from './webReplies'
import { currentBuild, fetchBuild } from './webBuild'
import { hasPendingWebWork } from './store'
import { hasPendingChatJobs } from './chatOutbox'

type RecoveryState = 'checking' | 'updating' | 'update' | 'offline' | 'network' | 'unavailable' | 'draft'
const retryKey = 'dn-recovered-build:'
const draftGuards = new Set<() => boolean>()

// A form may be removed with v-if while its page still holds a draft in memory.
export function protectPageDraft(hasChanges: () => boolean) {
  draftGuards.add(hasChanges)
  onUnmounted(() => draftGuards.delete(hasChanges))
}

// The previous route can be kept alive in a detached DOM tree. Never persist form values.
export function hasDraft() {
  if (hasPendingWebWork() || hasPendingChatJobs()) return true
  if (commentDrafts.size || [...draftGuards].some((pending) => pending())) return true
  const roots = new Set<ParentNode>([document])
  for (const page of getCurrentPages()) {
    if (page.route === 'pages/write' || page.route === 'pages/edit') return true
    const element = (page as { $el?: Node }).$el
    const root = element instanceof Element ? element : element?.parentElement
    if (root) roots.add(root)
  }
  for (const root of roots) {
    const fields = root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'textarea, input:not([type="hidden"]):not([type="search"])',
    )
    for (const field of fields) {
      // Admin registers its own comparison against the saved announcement.
      if (field.value && !field.closest('.search, .global-search, .admin .announcement')) return true
    }
    if (
      root.querySelector(
        '[contenteditable="true"]:not(:empty), .agent-token, .device-code, .pair-pin, .pair-code',
      )
    )
      return true
  }
  return false
}

// Claim before navigating. A cached shell or alternating edge versions must not cause a reload loop.
function claimReload(version: string) {
  try {
    const last = Number(sessionStorage.getItem(retryKey + 'at'))
    if (sessionStorage.getItem(retryKey + version) || Date.now() - last < 60_000) return false
    sessionStorage.setItem(retryKey + version, '1')
    sessionStorage.setItem(retryKey + 'at', String(Date.now()))
    return sessionStorage.getItem(retryKey + version) === '1'
  } catch {
    return false
  }
}

function isResourceFailure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /dynamically imported module|importing a module script failed|preload css|loading (css )?chunk|async component timed out/i.test(
    message,
  )
}

export function usePageRecovery(error: unknown) {
  const state = ref<RecoveryState>('checking')
  const target = location.href
  let controller: AbortController | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function back() {
    if (history.state?.back || getCurrentPages().length) history.back()
    else location.replace('/')
  }
  function retry() {
    if (hasDraft() && !window.confirm('重新加载将丢失未保存的内容，确定继续吗？')) return
    if (!navigator.onLine) {
      state.value = 'offline'
      return
    }
    location.reload()
  }

  async function check() {
    if (controller || location.href !== target) return
    if (hasDraft()) {
      state.value = 'draft'
      return
    }
    if (!navigator.onLine) {
      state.value = 'offline'
      return
    }
    const current = currentBuild()
    if (!current || !isResourceFailure(error) || navigator.userAgent.includes('DNCommunityAndroid/')) {
      state.value = 'unavailable'
      return
    }
    const probe = new AbortController()
    controller = probe
    let latest: string
    try {
      latest = await fetchBuild(probe)
    } catch (failure) {
      if (controller === probe) {
        state.value = !navigator.onLine
          ? 'offline'
          : failure instanceof SyntaxError
            ? 'unavailable'
            : 'network'
      }
      return
    }
    if (controller !== probe || location.href !== target) return
    if (hasDraft()) state.value = 'draft'
    else if (!navigator.onLine) state.value = 'offline'
    else if (!latest || latest === current) state.value = 'unavailable'
    else if (!claimReload(latest)) state.value = 'update'
    else {
      state.value = 'updating'
      // Reload the exact URL, including the hash, without reissuing any API action.
      retryTimer = setTimeout(() => (state.value = 'update'), 5000)
      location.reload()
    }
  }

  function stop() {
    controller?.abort()
    controller = undefined
    clearTimeout(retryTimer)
  }
  onMounted(check)
  onActivated(check)
  onDeactivated(stop)
  onUnmounted(stop)
  return { state, back, retry }
}
