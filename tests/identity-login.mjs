// Exercise the same compiled store as the mini program, with all requests kept on loopback.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { Response as WorkerResponse } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { loadWeixinStore } from './weixin-fixture.mjs'

const codes = new Map()
let upstreamCalls = 0
async function exchange(request) {
  const url = new URL(request.url)
  assert.equal(url.origin + url.pathname, 'https://api.weixin.qq.com/sns/jscode2session')
  assert.equal(url.searchParams.get('appid'), site.appid)
  assert.equal(url.searchParams.get('grant_type'), 'authorization_code')
  assert.ok(url.searchParams.get('secret'))
  const code = url.searchParams.get('js_code')
  const identity = codes.get(code)
  codes.delete(code)
  upstreamCalls++
  return WorkerResponse.json(
    identity ? { openid: identity, session_key: 'fixture-only-never-return' } : { errcode: 40029 },
  )
}

const site = await runtimeSite({ wechatLogin: true, outboundService: exchange })
const siteUser = 'local-user-' + randomBytes(10).toString('hex')
const otherUser = 'other-user-' + randomBytes(10).toString('hex')
const noLeaks = (body) => {
  for (const s of [siteUser, otherUser, 'fixture-only-never-return', 'identityHash', 'session_key'])
    assert.ok(!JSON.stringify(body).includes(s), 'WeChat credential in response')
}
function client(wxUser, storage = new Map(), options = {}) {
  const pending = []
  const operations = []
  let scanValue = ''
  let path = ''
  const uni = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync(k, v) {
      options.beforeWrite?.(k)
      storage.set(k, v)
      options.afterWrite?.(k)
    },
    removeStorageSync(k) {
      options.beforeRemove?.(k)
      storage.delete(k)
      options.afterRemove?.(k)
    },
    showToast() {},
    navigateTo({ url }) {
      path = url
    },
    reLaunch() {},
    scanCode({ success, onlyFromCamera }) {
      assert.equal(onlyFromCamera, true)
      success({ result: scanValue })
    },
    login({ success }) {
      operations.push('uni.login')
      const finish = () => {
        const code = randomBytes(12).toString('hex')
        codes.set(code, wxUser)
        success({ code })
      }
      if (options.holdCode) options.holdCode(finish)
      else finish()
    },
    request({ url, method, header, data, success, fail }) {
      const route = new URL(url).pathname.replace(/^\/dn-community/, '')
      operations.push(data?.op ?? route)
      assert.ok(['/api/login', '/api/action', '/api/state', '/api/logout'].includes(route))
      const timedOut = data?.op === 'venueJoin' && options.timeoutJoin
      if (timedOut) queueMicrotask(() => fail({ errMsg: 'request:fail timeout' }))
      const task = (async () => {
        if (data?.op === 'venueJoin' && options.beforeJoin) await options.beforeJoin()
        return fetch(site.origin + route, {
          method,
          headers: { ...header, Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html' },
          body: JSON.stringify(data),
          redirect: 'error',
        })
      })()
        .then(async (r) => {
          const value = await r.json()
          noLeaks(value)
          if (value.token && options.beforeDelivery) await options.beforeDelivery(value.token)
          if (timedOut) {
            assert.equal(r.status, 200)
            return
          }
          if (options.drop && options.drop === data?.op && r.ok) {
            options.drop = ''
            fail({ errMsg: 'lost response' })
            return
          }
          success?.({ statusCode: r.status, data: value })
          options.afterResponse?.(data?.op)
        })
        .catch((err) => {
          fail?.({ errMsg: 'local request failed' })
          throw err
        })
      pending.push(task)
    },
  }
  const result = loadWeixinStore(resolve('.qa/mp-shared'), uni, options.offset)
  const { store } = result
  store.setForeground(false)
  const api = result.loadIdentity()
  return {
    storage,
    operations,
    store,
    api,
    drain: () => Promise.all(pending),
    async scan(value) {
      scanValue = value
      await api.scanAccess()
      return path
    },
  }
}
async function web(target, fields, token, expect = 200) {
  assert.match(target.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const r = await fetch(target.origin + (token ? '/api/action' : '/api/login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(fields),
    redirect: 'error',
  })
  const body = await r.json()
  noLeaks(body)
  assert.equal(r.status, expect, body.error)
  return body
}
const command = (op, fields = {}) => ({ type: 'identity', op, ...fields })
try {
  const grace = client(siteUser)
  const receipt = { ticket: 'a'.repeat(32), claim: 'b'.repeat(64), label: '本机测试' }
  const key = grace.store.pendingKey
  assert.ok(key)
  grace.storage.set(key, [{ ...receipt, until: Date.now() - 60_000 }])
  assert.equal(grace.api.pendingClaim(receipt.ticket), receipt.claim)
  grace.storage.set(key, [{ ...receipt, until: Date.now() - 121_000 }])
  assert.equal(grace.api.pendingClaim(receipt.ticket), '')
  const admin = await web(site, { invite: site.code, name: '本机前台' })
  const viaAdmin = (op, params) => web(site, command(op, params), admin.token)
  const ticket = await viaAdmin('venueCreate', { mode: 'dynamic', label: '本机测试', limit: 5, hours: 1 })
  const form = { name: '网页加入', kind: '日常办公', bio: '喜欢骑行', tags: ['骑行'] }
  const inspect = await web(site, command('venueInspect', { ticket: ticket.ticket }))
  const user = await web(
    site,
    command('venueJoin', {
      ...form,
      claim: inspect.claim,
      deviceKey: inspect.deviceKey,
      openid: siteUser,
      role: 'admin',
    }),
  )
  assert.equal(user.state.me.role, 'member')
  assert.ok(!user.state.members.some((m) => m.identityHash || m.kind))
  await web(site, command('venueList'), user.token, 403)
  await web(site, command('wxLogin', { wxCode: 'forged-code', openid: siteUser }), null, 403)
  await web(site, command('wxBind', { wxCode: 'forged-code', openid: siteUser }), user.token, 403)
  const device = await web(site, { type: 'deviceCode' }, user.token)
  const phone = client(siteUser)
  await phone.store.refresh(true)
  assert.equal(await phone.api.wechatLogin(), false)
  assert.equal(await phone.store.login({ invite: device.invite }), true)
  assert.equal(phone.store.state.me.id, user.state.me.id)
  await phone.api.wechatBinding(true)
  assert.equal((await phone.api.identityRequest('profile')).bound, true)
  // A 0.6 client had no distinct "explicit logout" marker.
  const legacy = client(siteUser, new Map([['dn-choose-identity', true]]))
  const beforeLegacy = upstreamCalls
  await legacy.store.refresh(true)
  await legacy.api.restoreWechat()
  assert.equal(legacy.store.phase.value, 'login')
  assert.equal(upstreamCalls, beforeLegacy)
  assert.equal(await legacy.api.wechatLogin(), true)
  assert.equal(legacy.store.state.me.id, user.state.me.id)
  console.log('PASS legacy signed-out device waits for explicit WeChat login')
  const firstRun = client(siteUser)
  const beforeConsent = upstreamCalls
  await firstRun.store.refresh(true)
  await firstRun.api.restoreWechat()
  assert.equal(firstRun.store.phase.value, 'login')
  assert.equal(upstreamCalls, beforeConsent, 'no automatic WeChat identity exchange on first visit')
  const renewal = new Map(phone.storage)
  for (const key of renewal.keys())
    if (key.startsWith('dn-hz-shared-session-v1') && !key.endsWith(':wechat-restore-v1')) renewal.delete(key)
  const restoreKey = [...renewal.keys()].find((key) => key.endsWith(':wechat-restore-v1'))
  assert.ok(restoreKey)
  const sessionKey = restoreKey.slice(0, -':wechat-restore-v1'.length)
  const waitingCode = Promise.withResolvers()
  const delay = { holdCode: waitingCode.resolve }
  const delayedLogin = client(siteUser, new Map(renewal), delay)
  await delayedLogin.store.refresh(true)
  delayedLogin.store.acceptPolicy()
  const beforeRestore = upstreamCalls
  const restoring = delayedLogin.api.restoreWechat()
  const finishCode = await Promise.race([waitingCode.promise, restoring])
  assert.equal(typeof finishCode, 'function')
  delayedLogin.store.withdrawPolicy()
  delete delay.holdCode
  finishCode()
  await restoring
  assert.deepEqual(delayedLogin.operations, ['capabilities', 'uni.login'])
  assert.equal(upstreamCalls, beforeRestore)
  assert.equal(delayedLogin.store.phase.value, 'login')
  assert.equal(delayedLogin.store.policyAccepted.value, false)
  assert.equal(delayedLogin.storage.has(sessionKey), false)
  assert.equal(delayedLogin.storage.has(restoreKey), false)
  assert.equal(delayedLogin.storage.get('dn-explicit-logout'), true)
  const reopenedGuest = client(siteUser, delayedLogin.storage)
  await reopenedGuest.store.refresh(true)
  await reopenedGuest.api.restoreWechat()
  assert.deepEqual(reopenedGuest.operations, [])
  assert.equal(await delayedLogin.api.wechatLogin(), true)
  assert.equal(delayedLogin.store.state.me.id, user.state.me.id)
  assert.equal(delayedLogin.storage.get(restoreKey), true)
  assert.equal(delayedLogin.store.policyAccepted.value, false)
  delayedLogin.store.logout()
  await delayedLogin.drain()
  console.log('PASS withdrawal during uni.login blocks automatic exchange and still allows manual login')

  for (const step of ['capabilities', 'wxLogin']) {
    const raced = client(siteUser, new Map(renewal), {
      afterResponse(op) {
        if (op === step) raced.store.withdrawPolicy()
      },
    })
    await raced.store.refresh(true)
    await raced.api.restoreWechat()
    await raced.drain()
    assert.equal(raced.store.phase.value, 'login')
    assert.equal(raced.storage.has(sessionKey), false)
    assert.equal(raced.storage.has(restoreKey), false)
    if (step === 'capabilities') assert.deepEqual(raced.operations, ['capabilities'])
    else assert.deepEqual(raced.operations, ['capabilities', 'uni.login', 'wxLogin', '/api/logout'])
  }
  const shared = new Map(renewal)
  const signingOut = client(siteUser, shared)
  signingOut.store.acceptPolicy()
  const lateToken = client(siteUser, shared, { beforeDelivery: () => signingOut.store.logout() })
  await lateToken.store.refresh(true)
  await lateToken.api.restoreWechat()
  await lateToken.drain()
  assert.equal(lateToken.store.phase.value, 'login')
  assert.equal(shared.has(sessionKey), false)
  assert.equal(shared.has(restoreKey), false)
  assert.equal(shared.get('dn-explicit-logout'), true)
  assert.equal(lateToken.store.policyAccepted.value, true)
  assert.deepEqual(lateToken.operations, ['capabilities', 'uni.login', 'wxLogin', '/api/logout'])
  console.log('PASS withdrawal after responses and cross-tab logout before delivery cancel stale renewal')

  const returning = client(siteUser, renewal)
  await returning.store.refresh(true)
  await returning.api.restoreWechat()
  assert.equal(returning.store.state.me.id, user.state.me.id)
  assert.ok(!JSON.stringify([...returning.storage]).includes(siteUser))
  returning.store.logout()
  await returning.drain()
  const signedOut = client(siteUser, returning.storage)
  const calls = upstreamCalls
  await signedOut.store.refresh(true)
  await signedOut.api.restoreWechat()
  assert.equal(signedOut.store.phase.value, 'login')
  assert.equal(upstreamCalls, calls)
  assert.equal(await signedOut.api.wechatLogin(), true)
  console.log(
    'PASS web registration, device link, WeChat binding, automatic return, deliberate logout and explicit login',
  )

  const pair = await web(site, command('pairStart', { device: '电脑浏览器' }))
  const valid = phone.api.webOrigin + '/#/pages/access?pair=' + pair.ticket
  assert.match(valid, /^https:\/\/[^/]+\/#\/pages\/access\?pair=[0-9a-f]{32}$/)
  assert.deepEqual(Object.keys(phone.store.state), ['me'])
  await assert.rejects(phone.api.identityRequest('pairPoll', pair), /身份服务/)
  await assert.rejects(phone.api.identityRequest('venueList'), /身份服务/)
  assert.equal(await phone.store.act('chat'), null)
  assert.equal(phone.store.openChat, undefined)
  assert.equal(await phone.scan(valid), '/pages/access?pair=' + pair.ticket)
  await assert.rejects(phone.scan(valid + '&from=any'))
  await assert.rejects(phone.scan(valid.replace(/^https:\/\/[^/]+/, 'https://foreign.example.invalid')))
  const inspected = await phone.api.identityRequest('pairInspect', { ticket: pair.ticket })
  assert.equal(inspected.pin, pair.pin)
  await phone.api.identityRequest('pairDecision', { ticket: pair.ticket, approve: true })
  const matched = await web(site, command('pairPoll', pair))
  assert.equal(matched.state.me.id, user.state.me.id)
  assert.notEqual(matched.token, user.token)
  assert.equal((await web(site, command('pairPoll', pair))).status, 'expired')
  console.log(
    'PASS compiled scanner rejects off-site links, pair confirmation creates one independent browser session',
  )

  // Exercise the same storage races on the device's own WeChat exchange.
  // Only the browser can redeem a pair now (see identity-ui.mjs).
  for (const [when, target, action = 'withdraw'] of [
    ['beforeWrite', sessionKey],
    ['afterWrite', sessionKey],
    ['afterWrite', sessionKey, 'withdrawAndReplace'],
    ['afterRemove', restoreKey],
    ['beforeWrite', 'dn-had-member'],
    ['afterWrite', 'dn-had-member'],
    ['beforeRemove', 'dn-explicit-logout'],
    ['afterRemove', 'dn-explicit-logout'],
    ['beforeRemove', 'dn-choose-identity'],
    ['afterRemove', 'dn-choose-identity'],
    ['afterWrite', 'dn-had-member', 'replace'],
  ]) {
    const local = new Map()
    const sibling = client(siteUser, local)
    sibling.store.acceptPolicy()
    let issued
    const phoneAttempt = client(siteUser, local, {
      beforeDelivery(token) {
        issued = token
      },
      [when](key) {
        if (key !== target) return
        if (action !== 'replace') sibling.store.withdrawPolicy()
        if (action !== 'withdraw') local.set(sessionKey, matched.token)
        if (action === 'replace') local.set(restoreKey, true)
      },
    })
    await phoneAttempt.store.refresh(true)
    await assert.rejects(phoneAttempt.api.wechatLogin(), /撤回同意/)
    await phoneAttempt.drain()
    assert.equal(phoneAttempt.store.phase.value, 'login')
    assert.equal(phoneAttempt.store.state.me.id, '')
    assert.equal(local.get(sessionKey), action === 'withdraw' ? undefined : matched.token)
    assert.equal(local.get('dn-explicit-logout'), action === 'replace' ? undefined : true)
    if (action === 'withdraw') assert.equal(local.get('dn-choose-identity'), true)
    assert.equal(local.has(restoreKey), action === 'replace')
    assert.equal(local.has(sessionKey + ':policy-v' + phoneAttempt.store.policyVersion), action === 'replace')
    assert.equal(phoneAttempt.operations.filter((op) => op === '/api/logout').length, 1)
    assert.ok(issued)
    await web(site, command('profile'), issued, 401)
  }
  await web(site, command('profile'), matched.token)
  console.log('PASS late withdrawal and session replacement revoke only the provisional session')

  const held = Promise.withResolvers()
  const deliver = Promise.withResolvers()
  const storage = new Map()
  const delayedGuest = client('delayed-withdrawal', storage, {
    beforeDelivery() {
      held.resolve()
      return deliver.promise
    },
  })
  await delayedGuest.store.refresh(true)
  const draft = await delayedGuest.api.identityRequest('venueInspect', { ticket: ticket.ticket })
  const inFlight = delayedGuest.api.identityRequest(
    'venueJoin',
    {
      ...form,
      name: '撤回同意测试',
      claim: draft.claim,
    },
    undefined,
    undefined,
    false,
    true,
  )
  await held.promise
  const peer = client('delayed-withdrawal', storage)
  await peer.store.refresh(true)
  peer.store.withdrawPolicy()
  deliver.resolve()
  await assert.rejects(inFlight, /撤回同意/)
  await delayedGuest.drain()
  assert.equal(delayedGuest.store.phase.value, 'login')
  assert.equal(delayedGuest.store.policyAccepted.value, false)
  assert.equal(delayedGuest.api.pendingPaths().length, 0)
  console.log(
    'PASS withdrawal in another tab prevents a delayed admission from restoring a session or consent',
  )

  const other = client(otherUser)
  await other.store.refresh(true)
  const info = await other.api.identityRequest('venueInspect', { ticket: ticket.ticket })
  await other.api.identityRequest(
    'venueJoin',
    { ...form, name: '小程序加入', claim: info.claim },
    undefined,
    undefined,
    true,
  )
  assert.equal((await other.api.identityRequest('profile')).bound, true)
  assert.notEqual(other.store.state.me.id, user.state.me.id)

  const dropped = { drop: 'venueJoin' }
  const weak = client('local-weak-network', new Map(), dropped)
  await weak.store.refresh(true)
  const weakDraft = await weak.api.identityRequest('venueInspect', { ticket: ticket.ticket })
  const callsBeforeSkip = upstreamCalls
  const slow = await weak.api.identityRequest('venueJoin', {
    ...form,
    name: '断网恢复',
    claim: weakDraft.claim,
  })
  assert.equal(dropped.drop, '')
  assert.equal(slow.status, 'joined')
  assert.equal(weak.store.state.me.name, '断网恢复')
  assert.equal(weak.api.pendingPaths().length, 0)
  assert.equal(upstreamCalls, callsBeforeSkip, 'no WeChat call without the optional binding')
  assert.equal((await weak.api.identityRequest('profile')).bound, false)
  const paper = await viaAdmin('venueCreate', { mode: 'review', label: '慢验证', limit: 4, hours: 2 })
  const sent = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const waiting = client('local-processing', new Map(), {
    timeoutJoin: true,
    beforeJoin: () => {
      sent.resolve()
      return resume.promise
    },
  })
  await waiting.store.refresh(true)
  const paperDraft = await waiting.api.identityRequest('venueInspect', { ticket: paper.ticket })
  const target = { kind: 'topic', id: 'bookclub' }
  const started = waiting.api.identityRequest(
    'venueJoin',
    { ...form, name: '等待入驻', claim: paperDraft.claim },
    undefined,
    target,
    true,
    true,
  )
  await sent.promise
  const duringSubmit = client('local-processing', waiting.storage)
  assert.equal(duringSubmit.api.pendingShare, undefined)
  assert.doesNotMatch(JSON.stringify([...waiting.storage]), /bookclub/)
  assert.equal((await started).status, 'processing')
  const reopened = client('local-processing', waiting.storage)
  await reopened.store.refresh(true)
  const follow = () => reopened.api.identityRequest('venuePoll', { claim: paperDraft.claim })
  assert.equal((await follow()).status, 'processing')
  const delayed = client('local-processing', waiting.storage, { offset: 60000 })
  await delayed.store.refresh(true)
  assert.equal(
    (await delayed.api.identityRequest('venuePoll', { claim: paperDraft.claim })).status,
    'processing',
  )
  assert.equal(reopened.api.pendingClaim(paper.ticket), paperDraft.claim)
  assert.deepEqual(
    [...reopened.api.pendingPaths()].map((p) => p.path),
    ['/pages/access?join=' + paper.ticket],
  )
  resume.resolve()
  await waiting.drain()
  assert.equal(reopened.store.policyAccepted.value, false)
  assert.equal((await follow()).status, 'pending')
  assert.equal(
    reopened.store.policyAccepted.value,
    true,
    'consent restored only from the original admission receipt',
  )
  const { applications } = await viaAdmin('venueList')
  assert.equal(applications.length, 1)
  await viaAdmin('venueReview', { id: applications[0].id, approve: true })
  assert.equal((await follow()).status, 'joined')
  assert.equal(reopened.store.state.me.name, '等待入驻')
  assert.equal((await reopened.api.identityRequest('profile')).bound, true)
  console.log(
    'PASS lost admission response and early + delayed polling before verification, no duplicate account',
  )
  const switcher = client('local-device-login')
  await switcher.store.refresh(true)
  const altDraft = await switcher.api.identityRequest('venueInspect', { ticket: paper.ticket })
  const submitted = await switcher.api.identityRequest('venueJoin', {
    ...form,
    name: '设备切换测试',
    claim: altDraft.claim,
  })
  assert.equal(submitted.status, 'pending')
  const entry = (await viaAdmin('venueList')).applications.find((item) => item.name === '设备切换测试')
  assert.ok(entry)
  const codeAgain = await web(site, { type: 'deviceCode' }, user.token)
  assert.ok(await switcher.store.login({ invite: codeAgain.invite }))
  assert.equal(switcher.store.state.me.id, user.state.me.id)
  assert.equal(switcher.api.pendingPaths().length, 0)
  assert.ok(!(await viaAdmin('venueList')).applications.some((item) => item.id === entry.id))
  console.log('PASS device sign-in releases the abandoned application on the server')
  const untrusted = client(siteUser)
  await untrusted.store.refresh(true)
  const claim = (await untrusted.api.identityRequest('venueInspect', { ticket: ticket.ticket })).claim
  await assert.rejects(
    untrusted.api.identityRequest('venueJoin', { ...form, claim }, undefined, undefined, true),
    /已有账号/,
  )
  const another = client(otherUser, new Map(phone.storage))
  await another.store.refresh(true)
  await assert.rejects(another.api.wechatBinding(true), /已关联/)
  await assert.rejects(another.api.wechatBinding(false), /绑定的微信/)
  const invalid = client(null)
  await invalid.store.refresh(true)
  await assert.rejects(invalid.api.wechatLogin(), /无法验证/)
  const recover = await web(site, { type: 'invite', memberId: user.state.me.id }, admin.token)
  const recovered = await web(site, { invite: recover.invite })
  assert.equal(recovered.state.me.id, user.state.me.id)
  assert.equal(await untrusted.api.wechatLogin(), false)
  await web(site, command('profile'), matched.token, 401)
  await other.api.wechatBinding(false)
  assert.equal((await other.api.identityRequest('profile')).bound, false)
  console.log(
    'PASS duplicate prevention, cross-account binding rejection, invalid codes, unbind and recovery revocation',
  )
} finally {
  await site.close()
}

const bare = await runtimeSite({ outboundService: () => new WorkerResponse(null, { status: 403 }) })
try {
  const capability = await web(bare, command('capabilities'))
  assert.equal(capability.wechatEnabled, false)
  const admin = await web(bare, { invite: bare.code, name: '未配置微信登录' })
  const site = await web(
    bare,
    command('venueCreate', { mode: 'dynamic', label: '前台', limit: 2, hours: 1 }),
    admin.token,
  )
  const { claim, deviceKey } = await web(bare, command('venueInspect', { ticket: site.ticket }))
  const user = await web(bare, command('venueJoin', { claim, deviceKey, name: '仅网页', kind: '短期体验' }))
  assert.equal(user.state.me.name, '仅网页')
  console.log('PASS missing WeChat secret does not block on-site web access')
} finally {
  await bare.close()
}
