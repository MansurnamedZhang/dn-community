import { DurableObject } from 'cloudflare:workers'
import { authenticated, login, logout } from '../server/community.mjs'
import { noteBrowser, webAccounts } from '../server/web-account.mjs'
import { checkSessionRoute, currentSession, identityRestriction, sessionHash } from '../server/access.mjs'
import { ApiError, check } from '../server/input.mjs'
import { readImage } from '../server/image-access.mjs'
import { readVideo } from '../server/video.mjs'
import { withImageMetadata } from '../server/image-index.mjs'
import { mirrorBatch, resumePausedMirrors } from '../server/image-mirror.mjs'
import { addDelivery, deliveryConfig, deliveryTicket } from './image-delivery.mjs'
import { dueReminders } from '../server/reminders.mjs'
import { sweepAdmissions } from '../server/event-program.mjs'
import { database } from './sql.mjs'
import { checkSource } from './source.mjs'
import { handleAgent } from './agent.mjs'
import { chatRequest, chatAudience } from '../server/chat.mjs'
import { identityAction } from '../server/identity.mjs'
import { enabled as wechatEnabled, wechatIdentity } from './wechat-login.mjs'
import { androidResponse } from './android-distribution.mjs'

const androidReleases = typeof __DN_ANDROID_RELEASES__ === 'undefined' ? [] : __DN_ANDROID_RELEASES__
const communityName = 'community-v1'
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
}
const json = (value, status = 200) => Response.json(value, { status, headers })
function errorResponse(error) {
  if (error instanceof ApiError) return json({ error: error.message }, error.status)
  console.error(
    JSON.stringify({
      message: 'Community request failed',
      type: error?.name || 'error',
      location: error?.stack?.split('\n')[1]?.trim(),
    }),
  )
  return json({ error: '社区服务暂时不可用，请稍后重试' }, 500)
}
const imageBodyLimit = 7 * 1024 * 1024
async function inputBody(request, limit, imageBytes) {
  const streamLimit = imageBytes ? imageBodyLimit : limit
  check(
    /^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''),
    '请使用 JSON 请求',
    415,
  )
  check(Number(request.headers.get('content-length') || 0) <= streamLimit, '请求过大', 413)
  const reader = request.body?.getReader()
  check(reader, '请求不能为空')
  let size = 0,
    body = ''
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let data
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > streamLimit) {
        await reader.cancel()
        throw new ApiError(413, '请求过大')
      }
      body += decoder.decode(value, { stream: true })
    }
    data = JSON.parse(body + decoder.decode())
  } catch (error) {
    if (error instanceof ApiError) throw error
    check(size <= limit, '请求过大', 413)
    throw new ApiError(400, '请求格式不正确')
  }
  const object = data && typeof data === 'object' && !Array.isArray(data)
  if (size > limit) check(object && size - imageBytes(data) <= limit, '请求过大', 413)
  check(object, '请求参数应为对象')
  return data
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) {
      if (url.pathname === '/') url.pathname = '/index.html'
      if (url.pathname === '/download' || url.pathname === '/download/') url.pathname = '/download.html'
      return env.ASSETS.fetch(new Request(url, request))
    }
    try {
      if (url.pathname.startsWith('/api/android/'))
        return androidResponse(request, url.pathname, env.DN_IMAGE_COS, androidReleases, headers)
      checkSource(request, url, env.DN_MP_APPID)
      // Retired media grants must never reach the community object.
      if (url.pathname.startsWith('/api/images/'))
        check(!/^8\d{14}\./.test(url.searchParams.get('access') || ''), '图片访问凭证无效', 403)
      const hub = ctx.exports.CommunityHub.getByName(communityName)
      return await hub.fetch(request)
    } catch (error) {
      return errorResponse(error)
    }
  },
}

export class CommunityHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    // Alarm/websocket wakes need not have a name. Only the exact community
    // object may initialize production bindings or enqueue CDN work.
    if (ctx.id.equals(ctx.exports.CommunityHub.idFromName(communityName))) {
      this.sql = database(ctx.storage, env.DN_BOOTSTRAP_CODE)
      this.webAccount = webAccounts(this.sql, this.sql.transaction)
      this.delivery = deliveryConfig(env.DN_IMAGE_COS)
    }
    this.nextSweep = 0
    this.alarmTail = Promise.resolve()
    this.limits = new Map()
    this.pending = new Map()
  }
  // Keep per-client throttling ephemeral and bound its memory, never store addresses in the database.
  limit(request, mode, max, identity) {
    const key = mode + ':' + (identity || request.headers.get('CF-Connecting-IP') || 'loopback')
    const now = Date.now()
    if (this.limits.size >= 2048) {
      for (const [k, v] of this.limits) if (v.until <= now) this.limits.delete(k)
      if (this.limits.size >= 2048) this.limits.delete(this.limits.keys().next().value)
    }
    const bucket = this.limits.get(key)
    if (!bucket || bucket.until <= now) {
      this.limits.set(key, { count: 1, until: now + 60000 })
      return
    }
    check(++bucket.count <= max, '操作过于频繁，请稍后再试', 429)
  }
  async fetch(request) {
    try {
      check(this.sql, '服务不可用', 403)
      const url = new URL(request.url)
      const path = url.pathname
      const auth = request.headers.get('Authorization')
      const mp = request.headers.get('X-DN-Client') === 'weixin'
      const webIdentityVersion =
        !mp && request.headers.get('X-DN-Avatars') === 'web-identity-v1' ? 'v1' : undefined
      const sql = this.sql
      checkSessionRoute(sql, path, auth, mp)
      check(path !== '/api/changes', identityRestriction, 403)
      if (path.startsWith('/api/agent/'))
        return await handleAgent(request, url, this, inputBody, json, headers)
      if (path === '/api/live') {
        check(
          request.method === 'GET' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket',
          '请使用实时连接',
          426,
        )
        this.limit(request, 'connect', 240)
        check(this.pending.size < 300, '实时连接繁忙，请稍后再试', 429)
        const [client, server] = Object.values(new WebSocketPair())
        this.ctx.acceptWebSocket(server)
        server.serializeAttachment({ started: Date.now() })
        this.pending.set(
          server,
          setTimeout(() => this.reject(server), 10000),
        )
        return new Response(null, { status: 101, webSocket: client })
      }
      if (path.startsWith('/api/images/')) {
        check(['GET', 'HEAD'].includes(request.method), '请求方式有误', 405)
        if (url.searchParams.get('video') === '1') {
          check(!url.searchParams.has('delivery'), '视频请求无效')
          const video = readVideo(sql, path + url.search, path, request.method, request.headers.get('Range'))
          return new Response(video.body, { status: video.status, headers: { ...headers, ...video.headers } })
        }
        if (url.searchParams.has('delivery')) {
          check(request.method === 'GET' && url.searchParams.get('delivery') === '1', '图片请求无效')
          const weixin =
            request.headers.get('X-DN-Client') === 'weixin' ||
            request.headers.get('Referer')?.startsWith('https://servicewechat.com/')
          return json(deliveryTicket(sql, url, this.delivery, weixin))
        }
        const image = readImage(sql, path + url.search, path, request.method === 'HEAD')
        return new Response(request.method === 'GET' ? image.data : null, {
          headers: { ...headers, 'Content-Type': image.mime },
        })
      }
      check(['/api/login', '/api/action', '/api/state', '/api/logout'].includes(path), '页面不存在', 404)
      check(request.method === (path === '/api/state' ? 'GET' : 'POST'), '请求方式有误', 405)
      if (path === '/api/state')
        return this.snapshot(
          authenticated(sql, auth, undefined, { shared: true, weixin: mp, webIdentityVersion }),
          request,
        )
      if (path === '/api/logout') {
        const value = sql.transaction(() => logout(sql, auth))
        this.invalidate({ logoutHash: sessionHash(auth) })
        return json(value)
      }
      const actor = path === '/api/action' ? currentSession(sql, auth, { allowIdentity: true }).me : null
      if (actor) {
        check(actor.active, '成员资格已停用', 403)
        // Bound parsing work, including malformed requests. Normal actions and
        // chat operations retain separate, tighter limits below.
        this.limit(request, 'action-body', 1500, actor.id)
      } else this.limit(request, 'login-body', 2400)
      const data = await inputBody(request, path === '/api/login' ? 4096 : imageBodyLimit)
      check(data.type !== 'agentKeys', '不支持此授权入口', 403)
      const ua = request.headers.get('User-Agent')
      if (data.type === 'webAccount') {
        const result = await this.webAccount(data, {
          memberRoute: !!actor,
          auth,
          mp,
          ua,
          ip: request.headers.get('CF-Connecting-IP'),
        })
        if (data.op === 'setup') this.invalidate()
        else if (!['info', 'signIn'].includes(data.op))
          this.invalidate({ recipients: [actor?.id ?? result.state.me.id] })
        return result.state ? this.snapshot(result, request) : json(result)
      }
      if (data.type === 'identity') {
        const { op } = data
        // A short code only requests approval. Limit guesses independently of
        // authenticated status checks and the guest's high-entropy poll key.
        if (op === 'pairStart' && data.mode === 'digits') {
          this.limit(request, 'pair-code-network', 12)
          this.limit(request, 'pair-code-site', 120, 'community')
        }
        if (op === 'pairCodeCreate' && actor) this.limit(request, 'pair-code-member', 8, actor.id)
        const polling = op === 'pairPoll' || op === 'pairCodeStatus' || op === 'venuePoll'
        const adminRead = op === 'venueList' || op === 'venueShow' || op === 'profile'
        this.limit(
          request,
          polling ? 'identity-poll' : adminRead ? 'identity-read' : 'identity-write',
          polling ? 2100 : adminRead ? 240 : 180,
          actor?.id,
        )
        const enabled = wechatEnabled(this.env)
        let identityHash = null
        if (
          ['wxLogin', 'wxBind', 'wxUnbind'].includes(op) ||
          (op === 'venueJoin' && (data.bindWechat === true || data.wxCode !== undefined))
        ) {
          check(mp, '请在微信小程序中操作', 403)
          if (op === 'venueJoin') {
            check(data.bindWechat !== false, '请确认是否绑定微信', 400)
            check(enabled, '微信登录暂未开通，请取消绑定选项后重试', 503)
          }
          check((op === 'wxBind' || op === 'wxUnbind') === !!actor, '身份操作入口无效', 403)
          identityHash = await wechatIdentity(this.env, data.wxCode)
        }
        const result = sql.transaction(() =>
          noteBrowser(
            sql,
            identityAction(sql, auth, data, {
              memberRoute: !!actor,
              wechatEnabled: enabled,
              identityHash,
              identityOnly: mp,
              webIdentityVersion,
            }),
            ua,
          ),
        )
        if (!result.state) return json(result)
        if (op === 'venueJoin' || op === 'venuePoll') this.invalidate()
        return this.snapshot(result, request)
      }
      if (!actor) {
        if (mp) check(data.type === undefined, identityRestriction, 403)
        this.limit(request, 'login', 100)
      }
      if (actor && data.type === 'chat') {
        // The whole community can share one Wi-Fi network or WeChat gateway.
        if (data.op === 'list') this.limit(request, 'chat-list', 360, actor.id)
        else if (data.op === 'read') this.limit(request, 'chat-read', 360, actor.id)
        else this.limit(request, 'chat-write', 90, actor.id)
        const { chat, recipients } = sql.transaction(() => chatRequest(sql, auth, data))
        if (recipients?.length) this.invalidate({ recipients })
        return json({ chat })
      }
      if (actor) this.limit(request, 'write', 600)
      const result = sql.transaction(() =>
        path === '/api/login'
          ? noteBrowser(sql, login(sql, data, { shared: true, identityOnly: mp }), ua)
          : authenticated(sql, auth, data, { shared: true, weixin: mp, webIdentityVersion }),
      )
      if (path === '/api/login' || !['deviceCode', 'invite', 'listingContact'].includes(data.type)) {
        let recipients = result[chatAudience]
        if (actor && (data.type === 'read' || data.type === 'readNotice')) recipients = [actor.id]
        if (actor && data.type === 'report')
          recipients = [
            actor.id,
            ...result.state.members.filter((m) => m.active && m.role === 'admin').map((m) => m.id),
          ]
        this.invalidate({ recipients })
      }
      if (
        path === '/api/action' &&
        ((data.type === 'create' && data.kind === 'event') ||
          [
            'join',
            'leave',
            'cancel',
            'createEvent',
            'editEvent',
            'editEventProgram',
            'setEventHidden',
            'applyEvent',
            'confirmSeat',
            'reviewEvent',
            'withdrawEvent',
            'membership',
            'confirmRefund',
            'resetPayment',
          ].includes(data.type))
      )
        this.queueReminder()
      if (result.closed) {
        this.queueMirrors()
        this.queueReminder()
        return json(result)
      }
      const imageChange =
        path === '/api/action' &&
        (['editEvent', 'editEventProgram', 'editListing', 'remove', 'resolve'].includes(data.type) ||
          (data.type === 'editPost' && Array.isArray(data.images)) ||
          (['create', 'createEvent', 'createTopic', 'createVideoPost', 'createListing'].includes(data.type) &&
            data.images?.length > 0))
      return this.snapshot(result, request, imageChange)
    } catch (error) {
      return errorResponse(error)
    }
  }
  snapshot(result, request, changed = false) {
    if (result.state.identityOnly) return json(result)
    result.state.agentAccess = true
    const response = withImageMetadata(this.sql, result, request.headers.get('Authorization'))
    if (changed || Date.now() >= this.nextSweep) this.queueMirrors()
    return json(
      addDelivery(this.sql, response, this.delivery, request.headers.get('X-DN-Client') === 'weixin'),
    )
  }
  queueMirrors() {
    if (!this.delivery) return
    // Persist a wake-up before uploading. The API response never waits on COS.
    this.nextSweep = Date.now() + 30000
    // A committed Agent post may have no subsequent member snapshot. Retry one
    // transient alarm failure now. wakeAt leaves the next sweep due on failure.
    this.ctx.waitUntil(this.wakeAt(Date.now() + 500).catch(() => this.wakeAt(Date.now() + 500)))
  }
  // A hub has one alarm. Serialize read/modify/write so neither reminders nor
  // a concurrent upload can move an earlier deadline into the future.
  wakeAt(time) {
    const update = this.alarmTail.then(async () => {
      const prior = await this.ctx.storage.getAlarm()
      if (prior === null || time < prior) await this.ctx.storage.setAlarm(time)
    })
    this.alarmTail = update.catch(() => {
      this.nextSweep = 0
    })
    return update
  }
  queueReminder() {
    this.ctx.waitUntil(this.scheduleReminder())
  }
  async scheduleReminder() {
    const now = Date.now()
    const admissions = this.sql.transaction(() => sweepAdmissions(this.sql, now))
    // A slow COS batch can hold the alarm while someone joins an imminent event.
    if (dueReminders(this.sql, now).changes || admissions.changes) this.invalidate()
    const event = this.sql.get(
      'SELECT MIN(startsAt) AS next FROM entries WHERE cancelled=0 AND startsAt>?',
      now + 3600000,
    )
    const next = Math.min(event?.next ? event.next - 3600000 : Infinity, admissions.nextAt ?? Infinity)
    if (Number.isFinite(next)) await this.wakeAt(Math.max(now + 500, next))
  }
  async alarm() {
    if (!this.sql) return
    await this.scheduleReminder()
    if (this.delivery) {
      if (this.delivery.resumeVersion)
        this.sql.transaction(() => resumePausedMirrors(this.sql, this.delivery.resumeVersion))
      const { nextAt } = await mirrorBatch(this.sql, this.delivery.transport, 2)
      if (nextAt !== null) await this.wakeAt(Math.max(Date.now() + 500, nextAt))
    }
  }
  valid(info) {
    if (!info?.hash || info.expires <= Date.now()) return false
    return !!this.sql.get(
      `SELECT 1 FROM sessions s JOIN members m ON s.userId=m.id WHERE s.hash=? AND s.expires>? AND m.active=1
       AND NOT EXISTS (SELECT 1 FROM session_scopes WHERE hash=s.hash AND identityOnly=1)`,
      info.hash,
      Date.now(),
    )
  }
  clearPending(socket) {
    if (!this.pending.has(socket)) return
    clearTimeout(this.pending.get(socket))
    this.pending.delete(socket)
  }
  webSocketClose(socket, code) {
    this.clearPending(socket)
    if (code !== 1006 && socket.readyState !== WebSocket.CLOSED) socket.close()
  }
  webSocketError(socket) {
    this.clearPending(socket)
  }
  reject(socket) {
    this.clearPending(socket)
    try {
      socket.send('revoked')
      socket.close(1008, 'Session unavailable')
    } catch {}
  }
  webSocketMessage(socket, message) {
    try {
      if (!this.sql) return this.reject(socket)
      const info = socket.deserializeAttachment()
      if (typeof message !== 'string' || message.length > 256) return this.reject(socket)
      if (!info?.hash) {
        if (!info?.started || Date.now() - info.started > 10000) return this.reject(socket)
        const input = JSON.parse(message)
        if (input.type !== 'auth' || typeof input.token !== 'string') return this.reject(socket)
        const { hash, me, expires } = currentSession(this.sql, 'Bearer ' + input.token)
        if (!me.active) return this.reject(socket)
        this.clearPending(socket)
        socket.serializeAttachment({ hash, id: me.id, role: me.role, expires })
        socket.send('ready')
      } else if (message === 'ping' && this.valid(info)) socket.send('pong')
      else this.reject(socket)
    } catch {
      this.reject(socket)
    }
  }
  invalidate({ logoutHash, recipients } = {}) {
    const audience = recipients ? new Set(recipients) : undefined
    const notify = (info) => !audience || audience.has(info.id)
    for (const ws of this.ctx.getWebSockets()) {
      try {
        const info = ws.deserializeAttachment()
        if (!info?.hash && info?.started > Date.now() - 10000) continue
        if (!this.valid(info)) {
          this.reject(ws)
          continue
        }
        if (!logoutHash && notify(info)) ws.send('changed')
      } catch {
        this.reject(ws)
      }
    }
  }
}
