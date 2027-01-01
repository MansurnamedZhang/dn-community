import { reactive, ref } from 'vue'
import type {
  ChatCommand,
  ChatKind,
  ChatMessage,
  ChatPage,
  ChatSummary,
  Entry,
  Listing,
  Member,
  Result,
  Snapshot,
} from './model'
// #ifdef H5
import { dateBadge } from './presentation'
import { createLiveSync } from './live'
import { resumeShare } from './shareTarget'
import { clearImageCache, syncImageCache } from './imageCache'
import { browserLogin } from './loginLock'
// #endif

export const isShared = ref(import.meta.env.VITE_DN_MODE === 'shared')
export const syncStatus = ref<'connecting' | 'live' | 'offline'>('connecting')
let base = ''
let clientHeaders: Record<string, string> = {}
// #ifdef H5
// Both deployed proxies pass this response-format header. The server
// decides the scope from the session, never from the header.
clientHeaders = { 'X-DN-Avatars': 'web-identity-v1' }
// #endif
let identityOnly = false
// #ifdef MP-WEIXIN
base =
  import.meta.env.VITE_DN_MODE === 'shared' ? import.meta.env.VITE_DN_API_ORIGIN : 'http://127.0.0.1:37861'
if (isShared.value) {
  if (!base || !/^https:\/\/[a-z0-9.-]+(?:\/dn-community)?$/.test(base))
    throw new Error('请配置共享小程序 HTTPS 服务地址')
}
identityOnly = true
// The existing gateway forwards the avatar response format header. It is
// used only to reject incompatible builds, never to confer permissions.
clientHeaders = { 'X-DN-Client': 'weixin', 'X-DN-Avatars': 'identity-v1' }
// #endif
// Keep existing storage namespaces so an upgrade preserves signed-in members.
export const apiBase = base
// A build pointed at a different site must never reuse the previous site's bearer token.
const SESSION = isShared.value ? 'dn-hz-shared-session-v1' + (base ? ':' + base : '') : 'dn-hz-session-v1'
export const pendingKey = 'dn-venue-pending:' + base
export const policyVersion = 1
const policyKey = SESSION + ':policy-v' + policyVersion
export const wechatRestoreKey = SESSION + ':wechat-restore-v1'
const withdrawalKey = SESSION + ':withdrawal'
const withdrawal = () => Number(uni.getStorageSync(withdrawalKey)) || 0
export const policyAccepted = ref(uni.getStorageSync(policyKey) === true)
export function acceptPolicy() {
  uni.setStorageSync(policyKey, true)
  policyAccepted.value = true
}
function invalidateLogin(withdrawConsent: boolean) {
  // A guest may sign out while another tab is still waiting for a login code.
  uni.setStorageSync(withdrawalKey, withdrawal() + 1)
  uni.removeStorageSync(wechatRestoreKey)
  if (withdrawConsent) {
    uni.removeStorageSync(policyKey)
    policyAccepted.value = false
  }
}
export function withdrawPolicy() {
  signOut(true)
}
const applicationKeys = [pendingKey, pendingKey + ':device']
function clearApplications() {
  for (const key of applicationKeys) uni.removeStorageSync(key)
}
let manualLogin = false
const emptyMember: Member = {
  id: '',
  name: '社区成员',
  avatar: 1,
  active: false,
  // #ifdef H5
  role: 'member',
  bio: '',
  tags: [],
  offer: '',
  seek: '',
  // #endif
}
const empty = (): Snapshot => ({
  me: { ...emptyMember },
  // #ifdef H5
  topicTools: false,
  videoPosts: false,
  postEditing: false,
  agentAccess: false,
  blockedIds: [],
  unavailableDirectIds: [],
  chatReports: [],
  eventRefunds: [],
  closedPayments: [],
  chats: [],
  imageMeta: {},
  cdnImages: {},
  members: [],
  entries: [],
  listings: [],
  comments: [],
  notices: [],
  announcement: '',
  reports: [],
  // #endif
})
export const state = reactive<Snapshot>(empty())
export const phase = ref<'init' | 'ready' | 'offline' | 'login' | 'confirm'>('init')
export const now = ref(Date.now())
let token = String(uni.getStorageSync(SESSION) || '')
let epoch = 0
// #ifdef H5
// Non-secret generation used to fence in-memory chat jobs across account switches.
export const chatSession = () => epoch
// #endif
let sequence = 0
let applied = 0
let refreshing: Promise<boolean> | undefined
let writeTail = Promise.resolve()
let queuedWrites = 0
// A successful login changes the session itself. Keep checking the original
// decision across that transition, including before saving renewal preferences.
export function loginGuard() {
  const before = withdrawal()
  return () => before === withdrawal() && String(uni.getStorageSync(SESSION) || '') === token
}
// #ifdef H5
// Account, admission and chat mutations can run in parallel outside act()'s queue.
// Observe completion without serializing them or making refresh wait for them.
let webWrites = 0
function trackWebWrite(work: Promise<unknown>) {
  webWrites++
  const finish = () => {
    webWrites--
  }
  void work.then(finish, finish)
}

// Older sessions cannot prove which client created them. A member can
// explicitly exchange a still-valid legacy identity on this browser.
export const legacyMember = ref('')
export async function confirmLegacyAccount() {
  if (manualLogin || !token || !legacyMember.value || syncBrowserSession()) return
  const current = loginGuard()
  const previous = token
  const generation = epoch
  const eligible = () => current() && generation === epoch && token === previous && !!legacyMember.value
  manualLogin = true
  try {
    await browserLogin(SESSION, async () => {
      if (!eligible()) return
      const { invite } = await sendRequest('action', { type: 'deviceCode' })
      if (!eligible()) return
      if (!invite) throw new Error('未取得登录授权，请重试')
      // Keep the single-use code in memory. No clipboard, storage or redirect URL.
      await sendRequest('login', { invite }, { current: eligible }, true)
      if (token && token !== previous) {
        uni.request({
          url: '/api/logout',
          method: 'POST',
          data: {},
          timeout: 5000,
          header: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + previous },
        })
      }
    })
  } catch (error) {
    if (generation === epoch) {
      if ((error as { status?: number }).status === 403) await refresh(true)
      if (generation === epoch && legacyMember.value) fail(error)
    }
  } finally {
    manualLogin = false
  }
}

export interface AgentKey {
  id: string
  name: string
  scopes: string[]
  createdAt: number
  expiresAt: number
  lastUsedAt: number | null
  revision: number
  paused: boolean
  previewOnly: boolean
}

export interface AgentHistory {
  keyId: string
  name: string
  action: string
  at: number
}

export type AgentAction = 'list' | 'create' | 'update' | 'rotate' | 'pause' | 'resume' | 'revoke'
export interface AgentResult {
  keys: AgentKey[]
  history: AgentHistory[]
  token?: string
  issuedId?: string
}

// A management response is never a snapshot. In particular its one-time token
// must never reach the member session, replay queue, analytics or persisted state.
export async function agentKeys(
  action: AgentAction,
  input: Record<string, unknown> = {},
): Promise<AgentResult> {
  const generation = epoch
  const current = loginGuard()
  if (!isShared.value || !token || !state.me.active || !state.agentAccess || !current())
    throw new Error('请先登录共享社区')
  const headers = { ...clientHeaders, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
  let status = 0
  let data: (AgentResult & { error?: string }) | undefined
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  if (action !== 'list') webWrites++
  try {
    const response = await fetch('/api/agent/keys', {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal,
      headers,
      body: JSON.stringify({ ...input, action }),
    })
    status = response.status
    data = await response.json()
  } catch {
    throw new Error('无法连接社区，请刷新授权列表核对结果。')
  } finally {
    if (action !== 'list') webWrites--
    clearTimeout(timer)
  }
  if (generation !== epoch || !state.me.active || !state.agentAccess || !current())
    throw new Error('当前身份已变更')
  if (status === 401) {
    clearSession()
    returnToGate()
  }
  if (status !== 200 || !Array.isArray(data?.keys) || !Array.isArray(data?.history))
    throw Object.assign(new Error(data?.error || '暂时无法管理 Agent 授权'), { status })
  return data
}

// The socket only carries invalidations. Always re-read state using the current user's session.
const live = createLiveSync(
  {
    token: () => token,
    onStatus: (value) => {
      syncStatus.value = value
    },
    async refresh(isCurrent) {
      const previous = epoch
      if (refreshing) await refreshing
      while (queuedWrites && previous === epoch && isCurrent()) await writeTail
      if (previous !== epoch || !token || !visible || !isCurrent()) return false
      return refresh(true)
    },
  },
  base || undefined,
)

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
// #ifdef H5
export const img = (src: string) => (src?.startsWith('/api/') ? base + src : src)
// If a refreshed manifest still grants a failing signed URL, a second denial
// should not trigger an unbounded image -> state -> image request loop.
const recentlyDenied = new Map<string, { until: number; through: number }>()
// An edit submits a replacement list. Preserve the author's exact server order
// even while an individual file cannot be displayed. Never use this as a fetch list.
const listingDrafts = new Map<string, string[]>()
const entryDrafts = new Map<string, string[]>()
export function listingPhotoDraft(item: Listing) {
  return (listingDrafts.get(item.id) ?? item.images).slice()
}
export function postPhotoDraft(item: Entry) {
  return (entryDrafts.get(item.id) ?? item.images).slice()
}
export const eventPhotoDraft = postPhotoDraft
function syncPhotos(next: Snapshot) {
  const urls: string[] = []
  if (next.me.active) {
    for (const item of [...next.entries, ...next.listings]) {
      for (const src of item.images) if (src.startsWith('/api/images/')) urls.push(img(src))
    }
    for (const photo of Object.values(next.imageMeta || {})) {
      if (photo.thumb) urls.push(img(photo.thumb))
      if (photo.preview) urls.push(img(photo.preview))
    }
  }
  syncImageCache(base, urls, next.cdnImages, revokeImageGroup)
}

function revokeImageGroup(denied: string) {
  if (!state.me.active) return
  for (const item of [...state.entries, ...state.listings]) {
    for (const src of item.images) {
      if (!src.startsWith('/api/images/')) continue
      const id = src.slice('/api/images/'.length, src.indexOf('?'))
      const meta = state.imageMeta?.[id]
      if ([src, meta?.thumb, meta?.preview].some((path) => path && img(path) === denied)) {
        invalidatePhoto(img(src))
        return
      }
    }
  }
}

// The full image may be denied just before the removal notification arrives.
// Revoke every size for this exact session, then reconcile with the server.
function hidePhoto(snapshot: Snapshot, original: string) {
  let found = false
  for (const item of [...snapshot.entries, ...snapshot.listings]) {
    if (item.images.some((path) => img(path) === original)) {
      found = true
      if ('program' in item && item.program) {
        const index = item.images.findIndex((path) => img(path) === original)
        for (const block of item.program.blocks) {
          if (block.type !== 'image' || block.image === undefined) continue
          if (block.image === index) delete block.image
          else if (block.image > index) block.image--
        }
      }
      item.images = item.images.filter((path) => img(path) !== original)
    }
  }
  if (!found) return false
  const id = original.match(/\/api\/images\/([a-f0-9]{48})\?access=/)?.[1]
  if (id && snapshot.imageMeta) {
    const meta = snapshot.imageMeta[id]
    for (const path of [original, meta?.thumb, meta?.preview]) {
      const key = path?.match(/\/api\/images\/([a-f0-9]{48})\?access=/)?.[1]
      if (key && snapshot.cdnImages) delete snapshot.cdnImages[key]
    }
    delete snapshot.imageMeta[id]
  }
  return true
}

export function invalidatePhoto(original: string) {
  if (!token || !state.me.active || !hidePhoto(state, original)) return
  const time = Date.now()
  const previous = recentlyDenied.get(original)
  const repeated = previous && previous.until > time
  recentlyDenied.set(original, { until: repeated ? previous.until : time + 30000, through: sequence })
  syncPhotos(state)
  if (repeated) return
  refreshing = undefined
  void refresh(true)
}
export const member = (id: string) => state.members.find((user) => user.id === id) || emptyMember
// #endif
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
// #ifdef H5
export function detail(id: string, commentId?: string) {
  if (state.listings.some((listing) => listing.id === id))
    return go('/pages/listing?id=' + encodeURIComponent(id))
  go(
    '/pages/detail?id=' +
      encodeURIComponent(id) +
      (commentId ? '&comment=' + encodeURIComponent(commentId) : ''),
  )
}
export function person(id: string) {
  go('/pages/person?id=' + encodeURIComponent(id))
}
export function openChat(kind: ChatKind, targetId: string) {
  if (!state.me.active || !targetId) return
  if (
    kind === 'direct' &&
    (targetId === state.me.id || !member(targetId).active || state.unavailableDirectIds.includes(targetId))
  )
    return toast('当前无法私聊')
  if (kind === 'event' && !state.chats.some((c) => c.kind === 'event' && c.targetId === targetId))
    return toast('报名后可进入活动群')
  go(chatPath(kind, targetId))
}
export function chatPath(kind: ChatKind, targetId: string) {
  return '/room/chat?kind=' + kind + '&id=' + encodeURIComponent(targetId)
}
// Muting suppresses the global badge only. The thread keeps its true unread
// count, and a directed mention still deserves attention.
export function chatUnreadCount() {
  return state.chats.reduce((total, c) => total + (c.muted ? (c.mentions ?? 0) : c.unread), 0)
}
export function unreadCount() {
  return chatUnreadCount() + state.notices.filter((n) => !n.read).length
}

type DraftRoom = Pick<ChatCommand, 'kind' | 'targetId' | 'joinVersion'>
const drafts = reactive(new Map<string, { value: string; updatedAt: number }>())
export function hasPendingWebWork() {
  return manualLogin || queuedWrites > 0 || webWrites > 0 || drafts.size > 0
}

const draftKey = (room: DraftRoom) =>
  room.kind === 'event' ? 'e' + room.joinVersion + ':' + room.targetId : 'd:' + room.targetId

// Text only, never in a snapshot, local storage or a message request. Even
// returning to the same event with a new membership gets a fresh draft.
export function chatDraft(room: DraftRoom) {
  return drafts.get(draftKey(room))?.value ?? ''
}
export function saveChatDraft(room: DraftRoom, value: string) {
  const key = draftKey(room)
  if (!value || !state.me.active) drafts.delete(key)
  else if (drafts.get(key)?.value !== value) drafts.set(key, { value, updatedAt: Date.now() })
}

// The outbox owns the text. Only keep a pointer so a failed first message
// can be retried from the inbox before a server summary exists.
const pendingDirect = reactive(new Map<string, number>())
export function trackPendingDirect(targetId: string, time?: number) {
  const key = 'd:' + targetId
  if (!time || !state.me.active) pendingDirect.delete(key)
  else pendingDirect.set(key, time)
}

// A first private draft is visible only here. Do not create a server thread,
// trigger notifications or offer room settings before either person sends.
export function unstartedChats() {
  const summaries: ChatSummary[] = []
  if (!drafts.size && !pendingDirect.size) return summaries
  const waiting = new Map(pendingDirect)
  for (const [key, draft] of drafts)
    if (key.startsWith('d:') && draft.value.trim()) waiting.set(key, draft.updatedAt)
  for (const chat of state.chats) if (chat.kind === 'direct') waiting.delete(draftKey(chat))
  for (const [key, updatedAt] of waiting) {
    summaries.push({
      kind: 'direct',
      targetId: key.slice(2),
      updatedAt,
      lastId: 0,
      memberCount: 2,
      unread: 0,
      joinVersion: 0,
      since: 0,
      exchangeVersion: 0,
      preview: pendingDirect.has(key) ? '有待发送的消息，点开查看' : '',
    })
  }
  return summaries
}
function pruneDrafts(next: Snapshot) {
  if (!drafts.size && !pendingDirect.size) return
  const valid = new Set(next.chats.filter((c) => c.kind === 'event').map(draftKey))
  const blocked = new Set([...next.blockedIds, ...next.unavailableDirectIds])
  for (const user of next.members) if (user.active && !blocked.has(user.id)) valid.add('d:' + user.id)
  for (const key of drafts.keys()) if (!valid.has(key)) drafts.delete(key)
  for (const key of pendingDirect.keys()) if (!valid.has(key)) pendingDirect.delete(key)
}
// #endif
export function back() {
  if (getCurrentPages().length > 1) uni.navigateBack()
  else uni.reLaunch({ url: '/pages/index' })
}

function clearSession() {
  // #ifdef H5
  legacyMember.value = ''
  drafts.clear()
  pendingDirect.clear()
  recentlyDenied.clear()
  listingDrafts.clear()
  entryDrafts.clear()
  clearImageCache()
  // #endif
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
  signOut(false)
}
function signOut(withdrawConsent: boolean) {
  invalidateLogin(withdrawConsent)
  clearApplications()
  if (isShared.value) uni.setStorageSync('dn-explicit-logout', true)
  if (token) {
    // #ifdef H5
    webWrites++
    // #endif
    uni.request({
      url: base + '/api/logout',
      method: 'POST',
      data: {},
      timeout: 5000,
      header: { ...clientHeaders, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      fail: () => toast('本机已退出，暂时无法通知服务端'),
      // #ifdef H5
      complete() {
        webWrites--
      },
      // #endif
    })
  }
  clearSession()
  returnToGate(true)
}

function forgetPersonalData(id: string) {
  // Only remove this community member's drafts. Other people may use the same browser.
  const prefix = 'dn-event-v1:' + JSON.stringify([base, isShared.value, id]) + ':'
  try {
    for (const key of uni.getStorageInfoSync().keys ?? [])
      if (key.startsWith(prefix)) uni.removeStorageSync(key)
    // #ifdef H5
    localStorage.removeItem('dn-hz-saved-v1:' + (isShared.value ? 'shared:' : 'demo:') + id)
    // #endif
  } catch {
    toast('请在设备设置中清除本机缓存')
  }
}

export async function closeAccount() {
  const memberId = state.me.id
  if (!memberId || !token || !state.me.active) return false
  const result = await act('closeAccount', { memberId, confirmation: '确认注销' })
  return !!result && phase.value === 'login'
}

let gatePending = false
function returnToGate(force = false) {
  if (gatePending) return
  gatePending = true
  // Startup and the destination page can both request the gate before the router is ready.
  function redirect(attempt = 0) {
    const pages = getCurrentPages()
    if (!pages.length && attempt < 20) {
      setTimeout(() => redirect(attempt + 1), 30)
      return
    }
    // The invitation gate is also embedded in the share landing page. Keep
    // the target there during sign-in and on an expired session.
    const page = pages[pages.length - 1] as { route?: string; options?: Record<string, unknown> } | undefined
    const current = page?.route
    if (
      current === 'pages/index' ||
      // #ifdef H5
      current === 'pages/share' ||
      // #endif
      current === 'pages/access' ||
      (!force && current === 'pages/legal') ||
      state.me.active
    ) {
      gatePending = false
      return
    }
    let url = '/pages/index'
    // #ifdef H5
    url = resumeShare(current, page?.options) || url
    // #endif
    uni.reLaunch({
      url,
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

// Identity queries reuse the two gateway routes but do not replace the community
// snapshot. Only a successful exchange may turn a ticket into a session.
export async function identityRpc(
  op: string,
  fields: Record<string, unknown>,
  current?: () => boolean,
): Promise<unknown> {
  if (!isShared.value) throw new Error('请在共享社区使用')
  // #ifdef MP-WEIXIN
  if (
    ![
      'capabilities',
      'wxLogin',
      'wxBind',
      'wxUnbind',
      'venueInspect',
      'venueJoin',
      'venuePoll',
      'profile',
      'pairInspect',
      'pairDecision',
    ].includes(op)
  )
    throw new Error('此操作不属于身份服务')
  // #endif
  const guest = [
    // #ifdef H5
    'pairStart',
    'pairPoll',
    'pairCancel',
    // #endif
    'wxLogin',
    'venueInspect',
    'venueJoin',
    'venuePoll',
    'capabilities',
  ].includes(op)
  if (!guest && (!token || !state.me.active)) throw new Error('请先登录社区')
  if (guest && manualLogin) throw new Error('正在登录，请稍候')
  if (guest && (token || uni.getStorageSync(SESSION)) && op !== 'capabilities')
    throw new Error('本机已登录，请勿重复入驻')
  const pending = request(guest ? 'login' : 'action', { ...fields, type: 'identity', op }, { current })
  // #ifdef H5
  if (
    ![
      'capabilities',
      'profile',
      'pairInspect',
      'pairPoll',
      'pairCodeStatus',
      'venueInspect',
      'venuePoll',
      'venueList',
      'venueShow',
    ].includes(op)
  )
    trackWebWrite(pending)
  // #endif
  const reply = await pending
  const { token: _credential, state: _snapshot, ...result } = reply
  return result
}

function mayExchangeSession(automatic: boolean) {
  // An explicit device-code switch from an already loaded account is valid.
  // A guest exchange must never overwrite an existing or just-synced session.
  if (String(uni.getStorageSync(SESSION) || '') !== token) return false
  return !token || (!automatic && phase.value === 'ready' && state.me.active)
}

function request(path: string, data?: Record<string, unknown>, identity?: { current?: () => boolean }) {
  // Serialize session-issuing requests across tabs before consuming a
  // single-use login code or admission. Recheck after waiting for the lock.
  const exchange =
    isShared.value &&
    path === 'login' &&
    (!identity ||
      data?.type === 'webAccount' ||
      ['pairPoll', 'venueJoin', 'venuePoll', 'wxLogin'].includes(String(data?.op)))
  const generation = epoch
  const before = exchange ? withdrawal() : 0
  const send = () => {
    if (
      (exchange && before !== withdrawal()) ||
      generation !== epoch ||
      (identity?.current && !identity.current())
    )
      return Promise.reject<Result>(new Error('当前身份已切换'))
    if (exchange && !mayExchangeSession(!!identity))
      return Promise.reject<Result>(new Error('本机已登录，请勿重复登录'))
    // Successful login discards the local receipts. Release the matching
    // pending applications in the same transaction as the new session.
    const deviceKey = exchange && !data?.deviceKey && uni.getStorageSync(pendingKey + ':device')
    return sendRequest(path, deviceKey ? { ...data, deviceKey } : data, identity)
  }
  // #ifdef H5
  if (exchange && typeof navigator !== 'undefined') return browserLogin(SESSION, send)
  // #endif
  return send()
}

function sendRequest(
  path: string,
  data?: Record<string, unknown>,
  identity?: { current?: () => boolean },
  legacyExchange = false,
) {
  const generation = epoch
  const seq = ++sequence
  const before = path === 'login' ? withdrawal() : 0
  let timeout = 12000
  // #ifdef H5
  if (path === 'action' && (data?.type === 'createVideoPost' || (data?.type === 'editPost' && data.video)))
    timeout = 45000
  // #endif
  return new Promise<Result>((resolve, reject) => {
    // Only venue deliveries can re-issue the same member session after a lost response.
    const reclaimable = data?.op === 'venueJoin' || data?.op === 'venuePoll'
    function rejectStaleLogin(issued?: string, written = false, storageFailed = false) {
      // Only undo our own provisional write. A sibling tab may have already
      // installed a different session, including a deliberate new sign-in.
      if (issued) {
        let retained = false
        try {
          if (written && uni.getStorageSync(SESSION) === issued) uni.removeStorageSync(SESSION)
          // A withdrawal can land inside removal of the logout marker itself.
          if (written && isShared.value && before !== withdrawal() && !uni.getStorageSync(SESSION)) {
            uni.setStorageSync('dn-explicit-logout', true)
            uni.setStorageSync('dn-choose-identity', true)
          }
          retained = uni.getStorageSync(SESSION) === issued
        } catch {
          // If local cleanup failed, invalidate the newly issued credential at the server.
          storageFailed = true
        }
        if (!retained || storageFailed) {
          uni.request({
            url: base + '/api/logout',
            method: 'POST',
            data: {},
            timeout: 5000,
            header: {
              ...clientHeaders,
              'Content-Type': 'application/json',
              Authorization: 'Bearer ' + issued,
            },
          })
        }
      }
      if (storageFailed)
        return reject(Object.assign(new Error('无法保存账号，请检查本机存储空间后重试'), { status: 507 }))
      reject(Object.assign(new Error('本机已退出或撤回同意，请重新确认'), { status: 409 }))
    }
    uni.request({
      url: base + '/api/' + path,
      method: data ? 'POST' : 'GET',
      timeout,
      header: {
        ...clientHeaders,
        'Content-Type': 'application/json',
        ...(token && !legacyExchange ? { Authorization: 'Bearer ' + token } : {}),
      },
      data,
      success(res) {
        // Storage events can be delivered after a state response, including a
        // 401 for a session that has already been replaced in a different tab.
        // #ifdef H5
        if (path === 'state' && generation === epoch) syncBrowserSession()
        // #endif
        let stale
        try {
          if (path === 'login' && before !== withdrawal())
            return rejectStaleLogin((res.data as Result)?.token)
          stale = generation !== epoch || (identity?.current && !identity.current())
        } catch {
          const issued = path === 'login' && !reclaimable ? (res.data as Result)?.token : undefined
          return rejectStaleLogin(issued, false, true)
        }
        if (stale) {
          // A late device approval still creates a session. Revoke only the
          // unused, newly issued credential. Venue deliveries may be retried.
          if (
            path === 'login' &&
            (data?.op === 'pairPoll' ||
              data?.op === 'wxLogin' ||
              data?.type === 'webAccount' ||
              legacyExchange)
          )
            return rejectStaleLogin((res.data as Result)?.token)
          reject(new Error('当前身份已切换'))
          return
        }
        const result = res.data as Result & { error?: string }
        if (res.statusCode === 401 && path !== 'login') {
          clearSession()
          returnToGate()
        }
        if (
          path === 'action' &&
          data?.type === 'closeAccount' &&
          res.statusCode === 200 &&
          (res.data as { closed?: boolean }).closed
        ) {
          forgetPersonalData(String(data.memberId))
          if (String(uni.getStorageSync(SESSION) || '') === token) {
            clearApplications()
            invalidateLogin(true)
            uni.removeStorageSync('dn-had-member')
            uni.setStorageSync('dn-explicit-logout', true)
          }
          clearSession()
          returnToGate(true)
          resolve({ state: empty() })
          return
        }
        if (identity && res.statusCode === 200 && result && !result.state && !result.token) {
          if ((result as Result & { status?: string }).status === 'joined')
            reject(new Error('未取得登录凭据，请重新登录'))
          else resolve(result)
          return
        }
        if (res.statusCode >= 400 || !result?.state?.me) {
          reject(Object.assign(new Error(result?.error || '社区服务响应异常'), { status: res.statusCode }))
          return
        }
        // Fail closed when an old service still returns full community data,
        // or if an identity-only session is accidentally opened in a browser.
        const restricted = (result.state as { identityOnly?: boolean }).identityOnly === true
        let needsConfirmation = false
        // #ifdef H5
        // A pre-upgrade venue approval can be claimed again if the original
        // response was lost. Save that credential, never render it as a web snapshot.
        needsConfirmation =
          restricted &&
          (result.state as { legacy?: boolean }).legacy === true &&
          (path === 'state' || (path === 'login' && (data?.op === 'venueJoin' || data?.op === 'venuePoll')))
        // #endif
        if (restricted !== identityOnly && !needsConfirmation) {
          // #ifdef H5
          if (
            restricted &&
            legacyMember.value &&
            result.state.me.active &&
            path === 'action' &&
            data?.type === 'deviceCode'
          )
            return resolve(result)
          // #endif
          if (restricted && path !== 'login') {
            clearSession()
            returnToGate()
          }
          reject(new Error(restricted ? '请使用登录码或密码登录网页' : '请先更新身份服务，再重新登录'))
          return
        }
        if (path === 'login') {
          if (!result.token) return reject(new Error('登录失败'))
          // Until all storage writes finish, the issued session is provisional.
          // loginGuard still compares against the previous in-memory token.
          const current = () =>
            generation === epoch && before === withdrawal() && uni.getStorageSync(SESSION) === result.token
          let saved = false
          try {
            // Cover webviews without Web Locks and delayed storage events.
            if (isShared.value && !legacyExchange && !mayExchangeSession(!!identity))
              return rejectStaleLogin(result.token)
            if (before !== withdrawal()) return rejectStaleLogin(result.token)
            uni.setStorageSync(SESSION, result.token)
            saved = true
            if (!current()) return rejectStaleLogin(result.token, true)
            if (isShared.value) {
              // Clear the admission receipt only after all other storage operations
              // succeed. A failed preference write must not strand a new member.
              uni.setStorageSync('dn-had-member', true)
              if (!current()) return rejectStaleLogin(result.token, true)
              uni.removeStorageSync('dn-explicit-logout')
              if (!current()) return rejectStaleLogin(result.token, true)
            }
            uni.removeStorageSync('dn-choose-identity')
            if (!current()) return rejectStaleLogin(result.token, true)
            if (isShared.value) {
              for (const key of [wechatRestoreKey, ...applicationKeys]) {
                uni.removeStorageSync(key)
                if (!current()) return rejectStaleLogin(result.token, true)
              }
            }
          } catch {
            if (!reclaimable) return rejectStaleLogin(result.token, true, true)
            // A venue retry returns the very same server credential. Roll back
            // only this tab's provisional copy while the receipt is still usable.
            if (saved) {
              try {
                if (!current()) return rejectStaleLogin(result.token, true)
                if (applicationKeys.every((key) => uni.getStorageSync(key))) {
                  uni.removeStorageSync(SESSION)
                  saved = false
                }
              } catch {
                return rejectStaleLogin(result.token, true, true)
              }
            }
            if (!saved) return reject(new Error('无法保存账号，请检查本机存储空间后重试'))
          }
          epoch++
          refreshing = undefined
          token = result.token
        }
        if (path === 'login' || seq >= applied) {
          applied = seq
          // #ifdef MP-WEIXIN
          const { id, name, active, avatar } = result.state.me
          Object.assign(state.me, { id, name, active, avatar })
          // #endif
          // #ifdef H5
          if (needsConfirmation) {
            Object.assign(state, empty())
            legacyMember.value = result.state.me.active ? result.state.me.name || '原账号' : ''
            phase.value = result.state.me.active ? 'confirm' : 'ready'
            setForeground(visible)
            returnToGate()
            return resolve(result)
          }
          legacyMember.value = ''
          const next = {
            ...result.state,
            topicTools: result.state.topicTools === true,
            videoPosts: result.state.videoPosts === true,
            postEditing: result.state.postEditing === true,
            agentAccess: result.state.agentAccess === true,
            eventRefunds: result.state.eventRefunds ?? [],
            closedPayments: result.state.closedPayments ?? [],
            blockedIds: result.state.blockedIds ?? [],
            unavailableDirectIds: result.state.unavailableDirectIds ?? [],
            chatReports: result.state.chatReports ?? [],
            chats: result.state.chats ?? [],
            listings: result.state.listings ?? [],
            imageMeta: result.state.imageMeta ?? {},
            cdnImages: result.state.cdnImages ?? {},
          }
          if (path === 'login' || next.me.id !== state.me.id || !next.me.active) {
            recentlyDenied.clear()
            clearImageCache()
            drafts.clear()
            pendingDirect.clear()
          } else pruneDrafts(next)
          listingDrafts.clear()
          entryDrafts.clear()
          if (next.me.active) {
            for (const item of next.listings) {
              if (item.authorId === next.me.id) listingDrafts.set(item.id, item.images.slice())
            }
            for (const item of next.entries) {
              if (item.authorId === next.me.id) entryDrafts.set(item.id, item.images.slice())
            }
          }
          // Older in-flight snapshots still carry other revocations and writes.
          // Accept them in order and suppress only the rejected image group.
          for (const [path, denial] of recentlyDenied) {
            if (seq <= denial.through) hidePhoto(next, path)
            else if (denial.until <= Date.now()) recentlyDenied.delete(path)
          }
          syncPhotos(next)
          Object.assign(state, next)
          // #endif
          if (path !== 'login' && isShared.value && !uni.getStorageSync('dn-had-member'))
            uni.setStorageSync('dn-had-member', true)
          phase.value = 'ready'
          now.value = Date.now()
          setForeground(visible)
          if (!state.me.active) returnToGate()
        }
        resolve(result)
      },
      fail: (reason) => {
        if (generation !== epoch) return reject(new Error('当前身份已切换'))
        const message = isShared.value
          ? '暂时无法连接社区，请检查网络'
          : '无法连接社区服务，请检查本地服务是否启动'
        reject(
          new Error(
            isShared.value && /domain list|合法域名/i.test(reason.errMsg)
              ? '社区域名未配置，请联系管理员'
              : message,
          ),
        )
      },
    })
  })
}
function fail(error: unknown) {
  toast(error instanceof Error ? error.message : '加载失败，请稍后重试')
}
export async function login(params: Record<string, unknown>, report?: (message: string) => void) {
  if (manualLogin) return false
  // #ifdef H5
  if (syncBrowserSession()) return false
  // #endif
  // A retry of an existing session must be an explicit choice in the gate.
  if (isShared.value && token && phase.value !== 'ready') return false
  manualLogin = true
  const generation = ++epoch
  try {
    await request('login', params)
    return true
  } catch (error) {
    if (generation !== epoch) return false
    if (phase.value === 'init') phase.value = 'offline'
    if (report) report(error instanceof Error ? error.message : '登录失败，请稍后重试')
    else fail(error)
    return false
  } finally {
    manualLogin = false
  }
}
// #ifdef H5
// Keep passwords and recovery codes out of snapshots, browser storage and URLs.
export async function webAccountRpc(op: string, data: Record<string, string>): Promise<unknown> {
  if (!isShared.value || syncBrowserSession()) throw new Error('请刷新页面后重试')
  const guest = op === 'signIn' || op === 'recover'
  if (guest && (manualLogin || token || phase.value !== 'login'))
    throw new Error('登录状态已变化，请刷新后重试')
  if (!guest && (!token || !state.me.active)) throw new Error('请先登录社区')
  const current = loginGuard()
  if (guest) manualLogin = true
  try {
    const pending = request(guest ? 'login' : 'action', { type: 'webAccount', op, ...data }, { current })
    if (!guest && op !== 'info') trackWebWrite(pending)
    const result = await pending
    if (guest) {
      if (!result.token || !result.state?.me?.active) throw new Error('登录失败，请重试')
      return
    }
    if (!current()) throw new Error('身份已更改，请重试')
    if (op === 'setup') state.me.webLoginSet = true
    return result
  } finally {
    if (guest) manualLogin = false
  }
}

function syncBrowserSession() {
  if (!isShared.value || typeof window === 'undefined') return false
  const next = String(uni.getStorageSync(SESSION) || '')
  if (next === token) return false
  if (token && phase.value === 'ready') {
    // Do not carry open chats and drafts over to a different account.
    clearSession()
    window.location.reload()
    return true
  }
  legacyMember.value = ''
  epoch++
  token = next
  refreshing = undefined
  // Close guest forms before starting I/O. A failed read must leave the
  // current-session retry visible, even when the user was typing an invite.
  phase.value = token ? 'init' : 'login'
  void refresh(true)
  return true
}
if (isShared.value && typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === policyKey || event.key === withdrawalKey || event.key === null)
      policyAccepted.value = uni.getStorageSync(policyKey) === true
    if (event.key !== SESSION && event.key !== null) return
    syncBrowserSession()
  })
}
// #endif
export function act(
  type: string,
  params: Record<string, unknown> = {},
  onRejected?: (status: number) => void,
): Promise<Result | null> {
  // #ifdef MP-WEIXIN
  if (type !== 'deviceCode' && type !== 'closeAccount') return Promise.resolve(null)
  // #endif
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
      if (generation === epoch) {
        onRejected?.(Number((error as { status?: number })?.status || 0))
        fail(error)
      }
      return null
    }
  })
  writeTail = result.then((value) => {
    queuedWrites--
    if (!value && visible && !queuedWrites && token && generation === epoch) void refresh(true)
  })
  return result
}
export function refresh(quiet = false): Promise<boolean> {
  const generation = epoch
  if (queuedWrites) return writeTail.then(() => (visible && generation === epoch ? refresh(quiet) : false))
  if (refreshing) return refreshing
  if (!token) {
    if (
      isShared.value ||
      phase.value === 'login' ||
      uni.getStorageSync('dn-choose-identity') ||
      uni.getStorageSync(SESSION)
    ) {
      phase.value = 'login'
      returnToGate()
      return Promise.resolve(false)
    }
    refreshing = login({ demo: 'member' }).finally(() => {
      refreshing = undefined
    })
    return refreshing
  }
  if (phase.value === 'offline') phase.value = 'init'
  const read = request('state')
    .then(() => true)
    .catch((error) => {
      if (generation !== epoch) return false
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
// #ifdef H5
// Chat payloads never pass through snapshot merging or persistent storage.
// Use the existing action endpoint so WeChat's registered gateway also works.
type ChatReply = {
  id?: number
  read?: boolean
  wechat?: string
  message?: ChatMessage
  pinned?: boolean
  muted?: boolean
}

type ChatPrefs = Pick<ChatCommand, 'pinned' | 'muted'>
export function setChatPrefs(chat: ChatSummary, patch: ChatPrefs) {
  return changeConversation(chat, { op: 'prefs', pinned: patch.pinned, muted: patch.muted })
}
export function readConversation(chat: ChatSummary) {
  // Never include a message that arrived after the user clicked.
  return changeConversation(chat, { op: 'read', through: chat.lastId })
}
async function changeConversation(
  chat: ChatSummary,
  action: ({ op: 'prefs' } & ChatPrefs) | { op: 'read'; through: number },
) {
  const { kind, targetId, joinVersion } = chat
  const generation = epoch
  try {
    const result = await chatRequest({ ...action, kind, targetId, joinVersion })
    const current = state.chats.find((c) => c.kind === kind && c.targetId === targetId)
    if (generation !== epoch || !current || current.joinVersion !== joinVersion) return false
    if (action.op === 'prefs') {
      if (action.muted !== undefined) current.muted = result.muted
      if (action.pinned !== undefined) current.pinned = result.pinned
    } else if (result.read && current.lastId === action.through) {
      current.unread = 0
      current.mentions = current.firstUnreadId = undefined
    }
    return true
  } catch (error) {
    if (generation === epoch) {
      fail(error)
      void refresh(true)
    }
    return false
  }
}
export function chatRequest(input: ChatCommand & { op: 'list' }): Promise<ChatPage>
export function chatRequest(input: ChatCommand): Promise<ChatReply>
export async function chatRequest(input: ChatCommand): Promise<ChatPage | ChatReply> {
  if (!state.me.active || !token) throw new Error('请先登录社区')
  const generation = epoch
  const owner = state.me.id
  const response = new Promise<{
    chat?: ChatPage | ChatReply
    error?: string
    status: number
  }>((resolve, reject) => {
    uni.request({
      url: base + '/api/action',
      method: 'POST',
      timeout: 12000,
      header: { ...clientHeaders, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      data: { ...input, type: 'chat' },
      success(res) {
        resolve({ ...(res.data as object), status: res.statusCode })
      },
      fail() {
        reject(new Error('网络连接失败，请重试'))
      },
    })
  })
  // A read receipt writes the last seen message ID even when no content is sent.
  if (!['list', 'reveal'].includes(input.op)) trackWebWrite(response)
  const data = await response
  if (generation !== epoch || owner !== state.me.id || !state.me.active) throw new Error('当前身份已变更')
  if (data.status === 401) {
    clearSession()
    returnToGate()
  }
  if (data.status !== 200 || !data.chat)
    throw Object.assign(new Error(data.error || '暂时无法加载聊天'), { status: data.status })
  // The shared transport already invalidates the sender on send/read. A local
  // echo reconciles in the room, so avoid a second whole-community snapshot.
  const pushed =
    input.echo === true &&
    (input.op === 'send' || input.op === 'sendContext' || input.op === 'read') &&
    isShared.value &&
    syncStatus.value === 'live'
  if (!pushed && !['list', 'reveal'].includes(input.op)) {
    // A state read started before the write may still carry the old unread count.
    // The shared transport schedules its own refresh as well, coalesced by refresh().
    const pending = refreshing
    void Promise.resolve(pending).then(() => {
      if (generation === epoch && visible && token) return refresh(true)
    })
  }
  return data.chat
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
// #endif
