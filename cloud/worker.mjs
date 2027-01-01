import { DurableObject } from 'cloudflare:workers'
import { authenticated, login, logout } from '../server/community.mjs'
import { currentSession, sessionHash } from '../server/access.mjs'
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
import { handleAgent, memberAgentKeys } from './agent.mjs'
import { chatRequest, chatAudience } from '../server/chat.mjs'
import { identityAction } from '../server/identity.mjs'
import { enabled as wechatEnabled, wechatIdentity } from './wechat-login.mjs'
import { trialConfig, trialRoute, trialLogin, requireTrial } from './trial-access.mjs'

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
}
const json = (value, status = 200) => Response.json(value, { status, headers })
// The first WeChat packages only have avatar-1.png through avatar-10.png.
// A capability flag changes presentation only, never access or identity.
function classicAvatars(request) {
  return request.headers.get('X-DN-Client') === 'weixin' && !request.headers.has('X-DN-Avatars')
}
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
      return env.ASSETS.fetch(new Request(url, request))
    }
    try {
      checkSource(request, url, env.DN_MP_APPID)
      const trial = await trialRoute(request, url, env.DN_REVIEW_ACCESS, inputBody)
      if (trial) return await ctx.exports.CommunityHub.getByName(trial.name).fetch(trial.request)
      const hub = ctx.exports.CommunityHub.getByName('community-v1')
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
    const namespace = ctx.exports.CommunityHub
    this.isTrial = !ctx.id.equals(namespace.idFromName('community-v1'))
    if (this.isTrial) {
      const config = trialConfig(env.DN_REVIEW_ACCESS)
      this.trial = config && ctx.id.equals(namespace.idFromName(config.name)) ? config : null
      if (this.trial) this.sql = database(ctx.storage, null, { isolated: true })
      this.delivery = null
    } else {
      this.sql = database(ctx.storage, env.DN_BOOTSTRAP_CODE)
      this.delivery = deliveryConfig(env.DN_IMAGE_COS)
    }
    this.nextSweep = 0
    this.alarmTail = Promise.resolve()
    this.limits = new Map()
    this.pending = new Map()
    // A new hub incarnation always forces clients to re-read their authenticated snapshot.
    this.revision = crypto.randomUUID()
    this.memberRevisions = new Map()
    this.waiters = new Set()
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
      const url = new URL(request.url)
      const path = url.pathname
      const auth = request.headers.get('Authorization')
      const sql = this.sql
      if (this.isTrial) {
        requireTrial(this.trial)
        check(path !== '/api/live' && !path.startsWith('/api/agent/'), '测试身份不支持此入口', 403)
      }
      if (path.startsWith('/api/agent/'))
        return await handleAgent(request, url, this, inputBody, json, headers)
      if (path === '/api/changes') {
        check(request.method === 'GET', '请求方式有误', 405)
        check(request.headers.get('X-DN-Client') === 'weixin', '仅供小程序使用', 403)
        const { me, hash } = currentSession(sql, auth)
        check(me.active, '成员资格已停用', 403)
        this.limit(request, 'wait:' + hash, 120)
        const since = request.headers.get('X-DN-Since')
        const revision = this.revisionFor(me)
        if (since !== revision) return json({ revision, changed: true })
        const changed = await this.waitForChange(me, hash, request.signal)
        check(currentSession(sql, auth).me.active, '成员资格已停用', 403)
        const current = this.revisionFor(me)
        return json({ revision: current, changed: changed || since !== current })
      }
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
        return this.snapshot(authenticated(sql, auth, undefined, { shared: true }), request)
      if (path === '/api/logout') {
        const value = sql.transaction(() => logout(sql, auth))
        this.invalidate({ logoutHash: sessionHash(auth) })
        return json(value)
      }
      const actor = path === '/api/action' ? currentSession(sql, auth).me : null
      if (actor) {
        check(actor.active, '成员资格已停用', 403)
        // Bound parsing work, including malformed requests. Normal actions and
        // chat operations retain separate, tighter limits below.
        this.limit(request, 'action-body', 1500, actor.id)
      } else this.limit(request, 'login-body', 2400)
      const data = await inputBody(request, path === '/api/login' ? 4096 : imageBodyLimit)
      if (this.isTrial) {
        requireTrial(this.trial)
        if (!actor) {
          this.limit(request, 'login', 60)
          const result = sql.transaction(() => trialLogin(sql, this.trial, data))
          return this.snapshot(result, request)
        }
        // Do not link personal credentials or mint other ways into this shared test account.
        check(
          !['deviceCode', 'invite', 'agentKeys'].includes(data.type) &&
            (data.type !== 'identity' || data.op === 'profile'),
          '测试账号仅支持在小程序使用专用登录码，不可绑定个人身份或签发其他凭证',
          403,
        )
      }
      if (data.type === 'agentKeys') {
        check(
          actor && !this.isTrial && !url.search && request.headers.get('X-DN-Client') === 'weixin',
          '不支持此授权入口',
          403,
        )
        const { type, ...input } = data
        return json(memberAgentKeys(request, this, auth, input))
      }
      if (data.type === 'identity') {
        const { op } = data
        const polling = op === 'pairPoll' || op === 'venuePoll'
        const adminRead = op === 'venueList' || op === 'venueShow' || op === 'profile'
        this.limit(
          request,
          polling ? 'identity-poll' : adminRead ? 'identity-read' : 'identity-write',
          polling ? 2100 : adminRead ? 240 : 180,
          actor?.id,
        )
        const mp = request.headers.get('X-DN-Client') === 'weixin'
        const enabled = !this.isTrial && wechatEnabled(this.env)
        let identityHash = null
        if (
          ['wxLogin', 'wxBind', 'wxUnbind'].includes(op) ||
          (op === 'venueJoin' && mp && (data.bindWechat === true || data.wxCode !== undefined))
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
          identityAction(sql, auth, data, { memberRoute: !!actor, wechatEnabled: enabled, identityHash }),
        )
        if (!result.state) return json(result)
        if (op === 'venueJoin' || op === 'venuePoll') this.invalidate()
        return this.snapshot(result, request)
      }
      if (!actor) this.limit(request, 'login', 100)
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
          ? login(sql, data, { shared: true })
          : authenticated(sql, auth, data, { shared: true, classicAvatars: classicAvatars(request) }),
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
    result.state.agentAccess = !this.isTrial
    if (classicAvatars(request)) {
      for (const member of [result.state.me, ...result.state.members]) {
        if (member.avatar > 10) member.avatar = 1
      }
    }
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
    if (this.isTrial && (!this.trial || this.trial.expiresAt <= Date.now())) return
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
      'SELECT 1 FROM sessions s JOIN members m ON s.userId=m.id WHERE s.hash=? AND s.expires>? AND m.active=1',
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
  revisionFor(me) {
    return this.memberRevisions.get(me.id) ?? this.revision
  }
  // Some WeChat networks allow HTTPS but not sockets. Hold one short request and
  // return only an invalidation, never a member's data or a session in a URL.
  waitForChange(me, hash, signal) {
    check(this.waiters.size < 800, '实时连接繁忙，请稍后再试', 429)
    return new Promise((resolve) => {
      const finish = (changed = false) => {
        clearTimeout(timer)
        this.waiters.delete(waiter)
        signal.removeEventListener('abort', abort)
        resolve(changed)
      }
      const abort = () => finish()
      const waiter = { id: me.id, role: me.role, hash, finish }
      const timer = setTimeout(abort, 18000)
      this.waiters.add(waiter)
      signal.addEventListener('abort', abort, { once: true })
      if (signal.aborted) abort()
    })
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
    // Private changes occurring between waits must reach only their intended audience.
    const audience = recipients ? new Set(recipients) : undefined
    const notify = (info) => !audience || audience.has(info.id)
    if (audience) {
      const revision = crypto.randomUUID()
      for (const id of audience) this.memberRevisions.set(id, revision)
    } else if (!logoutHash) {
      this.revision = crypto.randomUUID()
      this.memberRevisions.clear()
    }
    for (const waiter of this.waiters) {
      if (logoutHash) {
        if (waiter.hash === logoutHash) waiter.finish(true)
      } else if (notify(waiter)) waiter.finish(true)
    }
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
