// Run against a freshly built local Worker. Never use real WeChat credentials.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { Response as WorkerResponse } from 'miniflare'
import WebSocket from 'ws'
import { runtimeSite } from './runtime.mjs'

const trial = randomBytes(6).toString('hex').toUpperCase()
const trialAccess = JSON.stringify({
  id: randomBytes(16).toString('hex'),
  issuedAt: Date.now() - 1000,
  expiresAt: Date.now() + 120000,
  codeHash: createHash('sha256').update(trial).digest('hex'),
})
let exchanges = 0
const site = await runtimeSite({
  trialAccess,
  wechatLogin: true,
  outboundService(request) {
    assert.equal(new URL(request.url).origin, 'https://api.weixin.qq.com')
    exchanges++
    return WorkerResponse.json({ openid: 'synthetic-local-identity' })
  },
})
const mp = {
  'X-DN-Client': 'weixin',
  'X-DN-Avatars': 'identity-v1',
  Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
}
const web = { Origin: site.origin }
const old = { 'X-DN-Client': 'weixin', Referer: mp.Referer }
const identity = (op, fields) => ({ type: 'identity', op, ...fields })
const minimal = ({ state }, id) => {
  assert.deepEqual(Object.keys(state).sort(), ['identityOnly', 'me'])
  assert.equal(state.identityOnly, true)
  assert.deepEqual(Object.keys(state.me).sort(), ['active', 'avatar', 'id', 'name'])
  assert.equal(state.me.active, true)
  if (id) assert.equal(state.me.id, id)
}
async function send(path, body, user, headers = web, status = 200) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      ...(user && { Authorization: 'Bearer ' + user.token }),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  const result = await response.json()
  assert.equal(response.status, status, path + ' ' + (result.error || ''))
  assert.match(response.headers.get('cache-control'), /no-store/)
  if (status !== 200) assert.deepEqual(Object.keys(result), ['error'])
  assert.ok(!JSON.stringify(result).includes('synthetic-local-identity'))
  return result
}
async function socketAuth(user, expected) {
  const socket = new WebSocket(site.origin.replace('http:', 'ws:') + '/api/live', { origin: site.origin })
  const signal = AbortSignal.timeout(6000)
  try {
    await once(socket, 'open', { signal })
    socket.send(JSON.stringify({ type: 'auth', token: user.token }))
    const [message] = await once(socket, 'message', { signal })
    assert.equal(message.toString(), expected)
  } finally {
    socket.close()
  }
}

try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const admin = await send('login', { invite: site.code, name: '测试前台' })
  const adminCode = await send('action', { type: 'deviceCode' }, admin)
  for (const headers of [
    old,
    { ...old, 'X-DN-Avatars': 'v2' },
    { ...old, 'X-DN-Avatars': 'web-identity-v1' },
  ]) {
    const error = await send('login', { invite: adminCode.invite }, null, headers, 426)
    assert.deepEqual(error, { error: '请更新小程序至最新版本后重试' })
    await send('login', identity('wxLogin', { wxCode: 'old-code' }), null, headers, 426)
    await send('logout', {}, admin, headers, 403)
  }
  assert.equal(exchanges, 0)
  assert.ok((await send('state', null, admin)).state.members.length)
  const adminPhone = await send('login', { invite: adminCode.invite }, null, mp)
  await send('state', null, adminPhone, old, 426)
  await send('action', { type: 'deviceCode' }, adminPhone, old, 426)
  minimal(adminPhone, admin.state.me.id)
  const invite = await send('action', { type: 'invite' }, admin)
  await send('login', { name: '本地成员', invite: invite.invite }, null, old, 426)
  const phone = await send('login', { name: '本地成员', invite: invite.invite }, null, mp)
  minimal(phone)
  for (const user of [adminPhone, phone]) {
    for (const headers of [mp, web, { 'X-DN-Client': 'web' }]) {
      minimal(await send('state', null, user, headers), user.state.me.id)
      for (const body of [
        identity('venueList'),
        identity('venueCreate'),
        { type: 'chat', op: 'list' },
        { type: 'agentKeys', action: 'list' },
        { type: 'invite' },
        { type: 'read' },
        { type: 'create' },
      ])
        await send('action', body, user, headers, 403)
      await send('agent/keys', { action: 'list' }, user, headers, 403)
      await send('changes', null, user, headers, 403)
      await send('images/example', null, user, headers, 403)
      await send('image-tickets', {}, user, headers, 403)
      await send('live', null, user, headers, 403)
    }
    await socketAuth(user, 'revoked')
  }

  const memberId = phone.state.me.id
  assert.equal((await send('action', identity('wxBind', { wxCode: 'fake-bind' }), phone, mp)).bound, true)
  const wx = await send('login', identity('wxLogin', { wxCode: 'fake-login' }), null, mp)
  minimal(wx, memberId)
  assert.equal((await send('action', identity('profile'), wx, mp)).bound, true)
  await send('login', identity('pairStart'), null, mp, 403)
  const { ticket, secret, pin } = await send('login', identity('pairStart'))
  assert.equal((await send('action', identity('pairInspect', { ticket }), wx, mp)).pin, pin)
  await send('action', identity('pairDecision', { ticket, approve: true }), wx, mp)
  await send('login', identity('pairPoll', { ticket, secret }), null, old, 426)
  await send('login', identity('pairPoll', { ticket, secret }), null, mp, 403)
  const paired = await send('login', identity('pairPoll', { ticket, secret }))
  assert.equal(paired.state.me.id, memberId)
  assert.notEqual(paired.token, wx.token)
  assert.equal((await send('login', identity('pairPoll', { ticket, secret }))).status, 'expired')
  const code = await send('action', { type: 'deviceCode' }, phone, mp)
  minimal(code, memberId)
  const browser = await send('login', { invite: code.invite })
  await send('login', { invite: code.invite }, null, web, 400)
  for (const user of [paired, browser]) {
    assert.ok(user.state.members.length && user.state.agentAccess)
    await send('agent/keys', { action: 'list' }, user)
    await socketAuth(user, 'ready')
  }
  assert.equal((await send('action', identity('wxUnbind', { wxCode: 'fake-unbind' }), wx, mp)).bound, false)
  assert.equal(exchanges, 3)
  await send('logout', {}, wx, mp)
  await send('state', null, wx, mp, 401)
  await send('action', { type: 'closeAccount', memberId, confirmation: '确认注销' }, phone, mp)
  await send('state', null, browser, web, 401)

  for (const mode of ['dynamic', 'review']) {
    const create = identity('venueCreate', { mode, label: '测试前台', hours: 1, limit: 3 })
    const { ticket } = await send('action', create, admin)
    const { claim, deviceKey } = await send('login', identity('venueInspect', { ticket }), null, mp)
    const join = identity('venueJoin', { claim, deviceKey, name: '扫码成员', kind: '常驻' })
    const poll = identity('venuePoll', { claim, deviceKey })
    await send('login', join, null, old, 426)
    await send('login', { ...join, bindWechat: true }, null, web, 403)
    await send('login', { ...join, wxCode: 'missing-client' }, null, web, 403)
    let result = await send('login', join, null, mp)
    if (mode === 'review') {
      assert.equal(result.status, 'pending')
      const { applications } = await send('action', identity('venueList'), admin)
      await send('action', identity('venueReview', { approve: true, id: applications[0].id }), admin)
      result = await send('login', poll)
    }
    minimal(result)
    const replay = await send('login', join)
    assert.equal(replay.token, result.token)
    minimal(replay, result.state.me.id)
    await send('logout', {}, result, mp)
    assert.equal((await send('login', poll)).status, 'expired')
  }

  await send('logout', {}, adminPhone, old)
  await send('state', null, adminPhone, mp, 401)
  await send('login', { invite: trial }, null, old, 426)
  const trialPhone = await send('login', { invite: trial }, null, mp)
  minimal(trialPhone)
  minimal(await send('state', null, trialPhone, mp), trialPhone.state.me.id)
  await send('state', null, trialPhone, web, 403)
  for (const body of [{ type: 'read' }, { type: 'deviceCode' }, identity('wxBind'), identity('pairInspect')])
    await send('action', body, trialPhone, mp, 403)
  await send('logout', {}, trialPhone, mp)
  assert.equal(exchanges, 3)
  console.log(
    'PASS identity-only Worker, WeChat fixture, web pairing, device codes, Agent, WebSocket and trial isolation',
  )
} finally {
  await site.close()
}
