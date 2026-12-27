import { reactive, ref } from 'vue'
import type { Member, Result, Snapshot } from './model'
import { dateBadge } from './presentation'
// #ifdef H5
import { createLiveSync } from './live'
// #endif

export const isShared = ref(import.meta.env.VITE_DN_MODE === 'shared')
export const syncStatus = ref<'connecting' | 'live' | 'offline'>('connecting')
const SESSION = isShared.value ? 'dn-hz-shared-session-v1' : 'dn-hz-session-v1'
const LOCAL = 'http://127.0.0.1:37861'
let base = LOCAL
// #ifdef H5
base = ''
// #endif
const emptyMember: Member = {
  id: '',
  name: '社区成员',
  avatar: 1,
  role: 'member',
  active: false,
  bio: '',
  tags: [],
  offer: '',
  seek: '',
}
const empty = (): Snapshot => ({
  me: { ...emptyMember },
  members: [],
  entries: [],
  comments: [],
  notices: [],
  announcement: '',
  reports: [],
})
export const state = reactive<Snapshot>(empty())
export const phase = ref<'init' | 'ready' | 'offline' | 'login'>('init')
export const now = ref(Date.now())
let token = String(uni.getStorageSync(SESSION) || '')
let epoch = 0
let sequence = 0
let applied = 0
let refreshing: Promise<boolean> | undefined
let writeTail = Promise.resolve()
let queuedWrites = 0
// The socket only carries invalidations. Always re-read state using the current user's session.
// #ifdef H5
const live = createLiveSync({
  token: () => token,
  onStatus: value => { syncStatus.value = value },
  async refresh() {
    const previous = epoch
    if (refreshing) await refreshing
    if (previous !== epoch || !token) return false
    return refresh(true)
  },
})
// #endif

let visible = true
export function setForeground(value: boolean) {
  visible = value
  // #ifdef H5
  if (!isShared.value) return
  if (visible && token && state.me.active) live.start()
  else live.stop()
  // #endif
}
export const img = (src: string) => (src?.startsWith('/api/') ? base + src : src)
export const member = (id: string) => state.members.find((user) => user.id === id) || emptyMember
export function toast(message: string) {
  uni.showToast({ title: message, icon: 'none', duration: 2200 })
}
export const confirm = (title: string, content = '') =>
  new Promise<boolean>((resolve) => {
    uni.showModal({
      title,
      content,
      confirmColor: '#167450',
      success: (result) => resolve(result.confirm),
      fail: () => resolve(false),
    })
  })
export function go(url: string) {
  uni.navigateTo({ url, fail: () => toast('暂时无法打开页面，请稍后重试') })
}
export function detail(id: string, commentId?: string) {
  go(
    '/pages/detail?id=' +
      encodeURIComponent(id) +
      (commentId ? '&comment=' + encodeURIComponent(commentId) : ''),
  )
}
export function person(id: string) {
  go('/pages/person?id=' + encodeURIComponent(id))
}
export function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({ url: '/pages/index' })
}

function clearSession() {
  // A different tab may already have exchanged a login code for a new session.
  if (String(uni.getStorageSync(SESSION) || '') === token) {
    uni.removeStorageSync(SESSION)
    uni.setStorageSync('dn-choose-identity', true)
  }
  epoch++
  token = ''
  setForeground(visible)
  refreshing = undefined
  Object.assign(state, empty())
  phase.value = 'login'
}
export function logout() {
  if (token)
    uni.request({
      url: base + '/api/logout',
      method: 'POST',
      data: {},
      timeout: 5000,
      header: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      fail: () => toast('本机已退出，暂时无法通知服务端'),
    })
  clearSession()
  returnToGate()
}

let gatePending = false
function returnToGate() {
  if (gatePending) return
  gatePending = true
  // Startup and the destination page can both request the gate before the router is ready.
  function redirect(attempt = 0) {
    const pages = getCurrentPages()
    if (!pages.length && attempt < 20) {
      setTimeout(() => redirect(attempt + 1), 30)
      return
    }
    if (pages[pages.length - 1]?.route === 'pages/index' || state.me.active) {
      gatePending = false
      return
    }
    uni.reLaunch({
      url: '/pages/index',
      complete: () => {
        gatePending = false
      },
      fail: () => {
        const current = getCurrentPages()
        if (current[current.length - 1]?.route !== 'pages/index') toast('请返回首页重新登录')
      },
    })
  }
  setTimeout(redirect, 0)
}

function request(path: string, data?: Record<string, unknown>) {
  const generation = epoch
  const seq = ++sequence
  return new Promise<Result>((resolve, reject) => {
    uni.request({
      url: base + '/api/' + path,
      method: data ? 'POST' : 'GET',
      timeout: 12000,
      header: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      data,
      success(res) {
        if (generation !== epoch) {
          reject(new Error('当前身份已切换'))
          return
        }
        const result = res.data as Result & { error?: string }
        if (res.statusCode === 401 && path !== 'login') {
          clearSession()
          returnToGate()
        }
        if (res.statusCode >= 400 || !result?.state?.me) {
          reject(new Error(result?.error || '社区服务响应异常'))
          return
        }
        if (seq >= applied) {
          applied = seq
          Object.assign(state, result.state)
          phase.value = 'ready'
          now.value = Date.now()
          if (path !== 'login') setForeground(visible)
          if (!state.me.active) returnToGate()
        }
        resolve(result)
      },
      fail: () => reject(new Error(isShared.value ? '暂时无法连接社区，请检查网络' : '无法连接社区服务，请检查本地服务是否启动')),
    })
  })
}
function fail(error: unknown) {
  toast(error instanceof Error ? error.message : '加载失败，请稍后重试')
}
export async function login(params: Record<string, unknown>) {
  try {
    epoch++
    const result = await request('login', params)
    if (!result.token) throw new Error('登录失败')
    token = result.token
    uni.setStorageSync(SESSION, token)
    uni.removeStorageSync('dn-choose-identity')
    setForeground(visible)
    return true
  } catch (error) {
    if (phase.value === 'init') phase.value = 'offline'
    fail(error)
    return false
  }
}
export function act(type: string, params: Record<string, unknown> = {}): Promise<Result | null> {
  // Serialize mutations. A later poll must not overtake a slow image upload.
  const generation = epoch
  queuedWrites++
  const result = writeTail.then(async () => {
    if (generation !== epoch || !token) return null
    // A read started before this write cannot serve as its recovery refresh.
    refreshing = undefined
    applied = sequence + 1
    try {
      return await request('action', { ...params, type })
    } catch (error) {
      if (generation === epoch) fail(error)
      return null
    }
  })
  writeTail = result.then((value) => {
    queuedWrites--
    if (!value && !queuedWrites && token && generation === epoch) void refresh(true)
  })
  return result
}
export function refresh(quiet = false): Promise<boolean> {
  const generation = epoch
  if (queuedWrites) return writeTail.then(() => (generation === epoch ? refresh(quiet) : false))
  if (refreshing) return refreshing
  if (!token) {
    if (isShared.value || phase.value === 'login' || uni.getStorageSync('dn-choose-identity') || uni.getStorageSync(SESSION)) {
      phase.value = 'login'
      returnToGate()
      return Promise.resolve(false)
    }
    refreshing = login({ demo: 'member' }).finally(() => {
      refreshing = undefined
    })
    return refreshing
  }
  const read = request('state')
    .then(() => true)
    .catch((error) => {
      if (phase.value === 'init') phase.value = 'offline'
      if (!quiet) fail(error)
      return false
    })
    .finally(() => {
      if (refreshing === read) refreshing = undefined
    })
  refreshing = read
  return refreshing
}
export function timeAgo(ms: number) {
  const minutes = Math.floor((now.value - ms) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return minutes + ' 分钟前'
  if (minutes < 1440) return Math.floor(minutes / 60) + ' 小时前'
  if (minutes < 10080) return Math.floor(minutes / 1440) + ' 天前'
  const { month, day } = dateBadge(new Date(ms).toISOString())
  return Number(month) + '月' + Number(day) + '日'
}
export function dayKey(ms: number) {
  return Math.floor((ms + 28800000) / 86400000)
}
export function clock(ms: number) {
  return new Date(ms + 28800000).toISOString().slice(11, 16)
}
export function eventTime(ms: number) {
  if (!ms) return ''
  const { month, day, weekday } = dateBadge(new Date(ms).toISOString())
  const offset = dayKey(ms) - dayKey(now.value)
  return (
    (['今天', '明天', '后天'][offset] || Number(month) + '月' + Number(day) + '日 ' + weekday) +
    ' ' +
    clock(ms)
  )
}
