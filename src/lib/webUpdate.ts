import { reactive } from 'vue'
import { currentBuild, fetchBuild } from './webBuild'
import { hasDraft } from './pageRecovery'

// One instance per open page. Neither release decisions nor user data go to storage.
export const webUpdate = reactive({
  current: '',
  target: '',
  checking: false,
  applying: false,
  visible: false,
  status: '',
  warning: '',
})
let dismissed = ''
let pending: Promise<string> | undefined
let checkId = 0
let viewId = 0
const offline = '当前离线，请联网后重试'
const failed = '检查失败，请重试'
const unsaved = '还有未保存的内容或操作未完成，请处理后再更新。'

function probe() {
  if (!navigator.onLine) return Promise.resolve('')
  if (!pending) {
    webUpdate.checking = true
    pending = fetchBuild(new AbortController())
      .catch(() => '')
      .finally(() => {
        pending = undefined
        webUpdate.checking = false
      })
  }
  return pending
}

function upToDate() {
  webUpdate.target = ''
  webUpdate.visible = false
  webUpdate.warning = ''
  webUpdate.status = '已是最新版本'
  dismissed = ''
}

export async function checkWebUpdate(manual = false) {
  if (!webUpdate.current || webUpdate.applying || (!manual && (document.hidden || pending))) return
  const id = ++checkId
  const latest = await probe()
  if (id !== checkId) return
  if (!latest) {
    if (manual || webUpdate.status) webUpdate.status = navigator.onLine ? failed : offline
    return
  }
  if (latest === webUpdate.current) return upToDate()
  if (manual || latest !== webUpdate.target) webUpdate.warning = ''
  webUpdate.target = latest
  webUpdate.status = '有新版本可用'
  webUpdate.visible = manual || dismissed !== latest
}

export function deferWebUpdate() {
  if (webUpdate.applying) return
  checkId++
  dismissed = webUpdate.target
  webUpdate.visible = false
  webUpdate.warning = ''
}

// Some navigation (such as switching the main tabs) leaves the URL unchanged.
export function invalidateUpdateConfirmation() {
  viewId++
}

export async function applyWebUpdate() {
  if (!webUpdate.visible || webUpdate.applying || !webUpdate.target) return
  if (hasDraft()) {
    webUpdate.warning = unsaved
    return
  }
  const url = location.href
  const view = viewId
  checkId++
  webUpdate.applying = true
  webUpdate.warning = ''
  // The release could be withdrawn while the prompt is open. A slow connection
  // also leaves enough time for someone to navigate or start a new draft.
  const latest = navigator.onLine ? await fetchBuild(new AbortController()).catch(() => '') : ''
  if (!latest || !navigator.onLine) webUpdate.warning = navigator.onLine ? failed : offline
  else if (latest === webUpdate.current) upToDate()
  else if (view !== viewId || location.href !== url || document.hidden)
    webUpdate.warning = '页面已切换，请重新确认更新。'
  else if (hasDraft()) webUpdate.warning = unsaved
  else {
    // If navigation is cancelled, do not leave both controls disabled.
    setTimeout(() => {
      webUpdate.warning = '页面未能重新加载，请重试。'
      webUpdate.applying = false
    }, 6000)
    location.reload()
    return
  }
  webUpdate.applying = false
}

export function startWebUpdates() {
  if (webUpdate.current) return
  webUpdate.current = currentBuild()
  if (!webUpdate.current) return
  const resume = () => void checkWebUpdate()
  document.addEventListener('visibilitychange', () => {
    invalidateUpdateConfirmation()
    if (!document.hidden) resume()
  })
  window.addEventListener('hashchange', invalidateUpdateConfirmation)
  window.addEventListener('pagehide', invalidateUpdateConfirmation)
  window.addEventListener('online', resume)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) resume()
  })
  resume()
}
