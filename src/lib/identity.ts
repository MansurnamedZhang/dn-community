import {
  go,
  identityRpc,
  isShared,
  loginGuard,
  phase,
  state,
  pendingKey,
  toast,
  wechatRestoreKey,
  acceptPolicy,
  policyVersion,
} from './store'
import type { ShareTarget } from './shareTarget'
// #ifdef H5
import { parseTarget } from './shareTarget'
import { sharedWebOrigins } from './webOrigins'
// #endif

export interface Venue {
  id: string
  label: string
  mode: 'dynamic' | 'review'
  limit: number
  used: number
  expiresAt: number
  active: boolean
}
export interface Admission {
  id: string
  venueId: string
  label: string
  name: string
  kind: string
  createdAt: number
  memberId?: string
}

export interface IdentityReply {
  status:
    | 'waiting'
    | 'pending'
    | 'processing'
    | 'approved'
    | 'denied'
    | 'expired'
    | 'joined'
    | 'unbound'
    | 'bound'
  venues: Venue[]
  applications: Admission[]
  recent: Admission[]
  venue: Venue
  label: string
  mode: Venue['mode']
  ticket: string
  claim: string
  deviceKey: string
  expiresAt: number
  rotateAt?: number
  device: string
  secret: string
  pin: string
  code: string
  grant: string
  proof: string
  bound: boolean
  wechatEnabled: boolean
}

let origin = ''
let mp = false
// #ifdef H5
origin = window.location.origin
// #endif
// #ifdef MP-WEIXIN
// The shared build validates the deployment host. Never copy a callback,
// credentials, an API endpoint, or parameters from an incoming QR code.
const website = import.meta.env.VITE_DN_WEB_ORIGIN || ''
export const webOrigin = /^https:\/\/(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(website) ? website : ''
origin = webOrigin
mp = true
// #endif
export const isWeixinClient = mp
const ticketPattern = /^[a-f0-9]{32}$/
type Intent = 'join' | 'pair'

let accessSites: readonly string[] = [origin]
// #ifdef H5
accessSites = sharedWebOrigins(origin)
// #endif

export function accessUrl(kind: Intent, ticket: string) {
  if (!origin || !isShared.value || !ticketPattern.test(ticket)) return ''
  // A phone authorizes the browser on the site that requested the pair.
  const site = kind === 'join' ? accessSites[0] : origin
  return site + '/#/pages/access?' + kind + '=' + ticket
}

export function parseAccessQuery(
  query?: Record<string, unknown>,
): { kind: Intent; ticket: string } | undefined {
  if (!query || !isShared.value || ('join' in query && 'pair' in query)) return
  const kind = 'join' in query ? 'join' : 'pair'
  const ticket = query[kind]
  if (typeof ticket === 'string' && ticketPattern.test(ticket)) return { kind, ticket }
}

// Only navigate to this build's configured community. Never open arbitrary scan results.
export function parseAccessScan(value: string) {
  if (!isShared.value || !origin) return
  const match = /\/#\/pages\/access\?(join|pair)=([a-f0-9]{32})$/.exec(value)
  if (!match) return
  if (!accessSites.some((site) => value === site + match[0])) return
  return '/pages/access?' + match[1] + '=' + match[2]
}

// A share landing is a temporary gate. Replace it so it cannot independently
// redirect the application page when admission changes the shared session.
export function openAccess(path: string, target?: ShareTarget) {
  // #ifdef MP-WEIXIN
  if (/^\/pages\/access\?(?:join|pair)=[a-f0-9]{32}$/.test(path)) go(path)
  // #endif
  // #ifdef H5
  const share = target && parseTarget(target.kind, target.id)
  if (!share || !path.startsWith('/pages/access?join=')) return go(path)
  uni.redirectTo({
    url: path + '&shareKind=' + share.kind + '&shareId=' + share.id,
    fail: () => toast('暂时无法打开入驻申请，请重试'),
  })
  // #endif
}

export async function scanAccess(target?: ShareTarget) {
  // #ifdef MP-WEIXIN
  return new Promise<void>((resolve, reject) => {
    uni.scanCode({
      onlyFromCamera: true,
      scanType: ['qrCode'],
      success(res) {
        const path = parseAccessScan(res.result)
        if (!path) return reject(new Error('请扫描营里见的现场入驻码或网页登录二维码'))
        openAccess(path)
        resolve()
      },
      fail(err) {
        if (/cancel/i.test(err.errMsg)) resolve()
        else reject(new Error('未能扫码，请检查相机权限'))
      },
    })
  })
  // #endif
  // #ifdef H5
  throw new Error('请用手机相机或微信「扫一扫」打开二维码')
  // #endif
}

function loginCode(): Promise<string> {
  return new Promise((resolve, reject) => {
    // #ifdef MP-WEIXIN
    uni.login({
      provider: 'weixin',
      timeout: 10000,
      success(res) {
        if (res.code) resolve(res.code)
        else reject(new Error('未取得微信登录凭证'))
      },
      fail() {
        reject(new Error('暂时无法连接微信，请稍后再试'))
      },
    })
    // #endif
    // #ifdef H5
    reject(new Error('请使用账号密码或一次性登录码登录'))
    // #endif
  })
}
export function hasPriorLogin() {
  return Boolean(uni.getStorageSync('dn-had-member') || uni.getStorageSync('dn-choose-identity'))
}

interface Pending {
  ticket: string
  claim: string
  label: string
  until: number
  share?: ShareTarget
  restoreWechat?: boolean
  accepted?: number
}
function pending() {
  const items = uni.getStorageSync(pendingKey) as Pending[]
  return Array.isArray(items)
    ? items.filter(
        (item) =>
          item &&
          // The server may have issued a session right before an application
          // expired. Keep only the receipt for its 120-second delivery retry.
          Number.isFinite(item.until) &&
          item.until + 120000 > Date.now() &&
          ticketPattern.test(item.ticket) &&
          /^[0-9a-f]{64}$/.test(item.claim) &&
          typeof item.label === 'string',
      )
    : []
}
export function pendingClaim(ticket: string) {
  return pending().find((item) => item.ticket === ticket)?.claim || ''
}
// #ifdef H5
// Bind only validated identifiers to the live receipt. Its normal expiry,
// rejection and account cleanup also discard the destination.
export function pendingShare(claim: string, target?: ShareTarget) {
  const items = pending()
  const item = items.find((entry) => entry.claim === claim)
  if (!item) return
  const current = target && parseTarget(target.kind, target.id)
  if (!current) return parseTarget(item.share?.kind, item.share?.id)
  if (item.share?.kind !== current.kind || item.share.id !== current.id) {
    item.share = current
    try {
      uni.setStorageSync(pendingKey, items)
    } catch {
      toast('无法保存分享链接，请留在本页等待审核')
    }
  }
  return current
}
// #endif
export function pendingPaths() {
  return pending().map((item) => ({ path: '/pages/access?join=' + item.ticket, label: item.label }))
}
function remember(item: Pending) {
  const list = pending().filter((entry) => entry.claim !== item.claim)
  if (list.some((entry) => entry.ticket === item.ticket)) throw new Error('已有入驻申请，请回首页查看进度')
  if (list.length >= 8) throw new Error('本机待处理申请较多，请先查看入驻进度')
  uni.setStorageSync(pendingKey, [item, ...list])
}
function forget(claim: unknown) {
  const list = pending()
  if (list.some((item) => item.claim === claim))
    uni.setStorageSync(
      pendingKey,
      list.filter((item) => item.claim !== claim),
    )
}

let inspected: (Pending & { wechatEnabled: boolean }) | undefined
export async function identityRequest(
  op: string,
  fields: Record<string, unknown> = {},
  current?: () => boolean,
  shareTarget?: ShareTarget,
  bindWechat = false,
  agreed = false,
): Promise<IdentityReply> {
  const extra: Record<string, unknown> = {}
  const submitting = op === 'venueJoin'
  if (submitting || op === 'venuePoll') {
    extra.deviceKey = uni.getStorageSync(pendingKey + ':device')
    if (!extra.deviceKey) throw new Error('请在原设备重新扫描入驻码')
  }
  if (submitting) {
    const draft = inspected
    if (!draft || draft.claim !== fields.claim) throw new Error('请重新扫描入驻码')
    // A response may have gone missing after the server accepted the form.
    // Ask for that result before attempting another submission.
    if (pendingClaim(draft.ticket) === fields.claim) {
      const previous = await identityRequest('venuePoll', { claim: fields.claim }, current)
      if (previous.status !== 'processing') return previous
    }
    if (mp && draft.wechatEnabled) {
      extra.bindWechat = bindWechat
      if (bindWechat) extra.wxCode = await loginCode()
    }
    if (
      (current && !current()) ||
      phase.value !== 'login' ||
      uni.getStorageSync(pendingKey + ':device') !== extra.deviceKey
    )
      throw new Error('本机身份已更新，请重新打开社区')
    // #ifdef H5
    // Only the web app resumes shared content after admission.
    const share = shareTarget && parseTarget(shareTarget.kind, shareTarget.id)
    // #endif
    remember({
      ...draft,
      // #ifdef H5
      share,
      // #endif
      restoreWechat: Boolean(extra.wxCode),
      accepted: agreed ? policyVersion : undefined,
    })
  }
  if (current && !current()) throw new Error('登录请求已取消')
  // Signing in clears pending receipts; only the chosen receipt may enable renewal.
  const receipt =
    submitting || op === 'venuePoll' ? pending().find((item) => item.claim === fields.claim) : undefined
  const receiptCurrent = receipt && loginGuard()
  let result: IdentityReply
  try {
    result = (await identityRpc(op, { ...fields, ...extra }, current)) as IdentityReply
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (
      submitting &&
      (!status || status >= 500) &&
      (!current || current()) &&
      pending().some((item) => item.claim === fields.claim)
    ) {
      const recovered = await identityRequest('venuePoll', { claim: fields.claim }, current)
      if (!status || recovered.status !== 'processing') return recovered
    }
    if (submitting && status && status >= 400 && status < 500) forget(fields.claim)
    throw error
  }
  if (receiptCurrent && !receiptCurrent()) throw new Error('本机身份已更新，请重新打开社区')
  if (
    receipt?.accepted === policyVersion &&
    (result.status === 'joined' ||
      (result.status === 'pending' && pending().some((item) => item.claim === receipt.claim)))
  ) {
    acceptPolicy()
  }
  if (mp && result.status === 'joined' && receipt?.restoreWechat) uni.setStorageSync(wechatRestoreKey, true)
  if (op === 'venueInspect') {
    // The server supplies high-entropy randomness, including on platforms with
    // no browser crypto API. Tabs in this browser share a single joining batch.
    if (!uni.getStorageSync(pendingKey + ':device'))
      uni.setStorageSync(pendingKey + ':device', result.deviceKey)
    inspected = {
      ticket: String(fields.ticket),
      claim: result.claim,
      label: result.label,
      until: Date.now() + 48 * 3600000,
      wechatEnabled: result.wechatEnabled,
    }
  }
  if (submitting || op === 'venuePoll') {
    const item = pending().find((p) => p.claim === fields.claim)
    // Only a terminal response can clear a receipt. A slow verification
    // still has a live draft and must survive closing and reopening this view.
    if (result.status === 'processing') return result
    if (result.status === 'pending' && item && item.until !== result.expiresAt)
      remember({ ...item, until: result.expiresAt })
    if (result.status !== 'pending') forget(fields.claim)
  }
  return result
}
function canRestoreWechat() {
  return (
    uni.getStorageSync(wechatRestoreKey) === true &&
    !uni.getStorageSync('dn-explicit-logout') &&
    // Before 2.0 this was the only persisted sign-out marker. Preserve
    // explicit account choice on upgrade, without blocking normal renewals.
    (!uni.getStorageSync('dn-choose-identity') || !!uni.getStorageSync('dn-had-member'))
  )
}
let attempted = false
async function signInWechat(automatic: boolean) {
  if (!mp || !isShared.value || phase.value !== 'login') return false
  const valid = loginGuard()
  const current = () => valid() && phase.value === 'login' && (!automatic || canRestoreWechat())
  if (!current()) return false
  if (automatic) {
    if (attempted) return false
    attempted = true
    const capabilities = await identityRequest('capabilities', {}, current)
    if (!capabilities.wechatEnabled || !current()) return false
  }
  const code = await loginCode()
  if (!current()) return false
  const result = await identityRequest('wxLogin', { wxCode: code }, current)
  // A successful exchange has already cleared the old renewal flag and left the gate.
  if (!valid()) return false
  if (result.status === 'joined') uni.setStorageSync(wechatRestoreKey, true)
  else uni.removeStorageSync(wechatRestoreKey)
  return result.status === 'joined'
}
export function wechatLogin() {
  return signInWechat(false)
}
export async function wechatBinding(bind: boolean) {
  const id = state.me.id
  const valid = loginGuard()
  const current = () => valid() && !!id && id === state.me.id && state.me.active
  if (!current()) throw new Error('当前身份已切换')
  const wxCode = await loginCode()
  await identityRequest(bind ? 'wxBind' : 'wxUnbind', { wxCode }, current)
  if (!current()) throw new Error('当前身份已切换')
  if (bind) uni.setStorageSync(wechatRestoreKey, true)
  else uni.removeStorageSync(wechatRestoreKey)
}
export async function restoreWechat() {
  try {
    await signInWechat(true)
  } catch {
    // The login gate retains explicit retry and the original code paths while offline.
  }
}
