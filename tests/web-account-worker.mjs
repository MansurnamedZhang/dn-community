// Run against a fresh local build. Intercept every outbound Worker request in process.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { Response as WorkerResponse } from 'miniflare'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite({
  wechatLogin: true,
  outboundService(request) {
    assert.equal(new URL(request.url).origin, 'https://api.weixin.qq.com')
    return WorkerResponse.json({ openid: 'synthetic-local-web-member' })
  },
})
const web = { Origin: site.origin }
const mp = {
  'X-DN-Client': 'weixin',
  'X-DN-Avatars': 'identity-v1',
  Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
}
const username = 'localmember'
const first = randomBytes(6).toString('hex')
const second = randomBytes(64).toString('hex')
const third = randomBytes(12).toString('hex')
const secrets = [first, second, third, 'synthetic-local-web-member']
const denied = [400, 401, 403]
const conflict = [400, 409]
const account = (op, fields) => ({ type: 'webAccount', op, ...fields })
const identity = (op, fields) => ({ type: 'identity', op, ...fields })

async function send(path, body, user, expected = 200, headers = web) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...headers,
      ...(body && { 'Content-Type': 'application/json' }),
      ...(user && { Authorization: 'Bearer ' + user.token }),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
  const label = path + ' ' + (body?.op || body?.type || '')
  assert.ok([expected].flat().includes(response.status), label + ' returned ' + response.status)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const result = await response.json()
  if (!response.ok) assert.deepEqual(Object.keys(result), ['error'], label)
  const issuing =
    response.ok && body?.type === 'webAccount' && ['setup', 'change', 'rotate'].includes(body.op)
  assert.equal(Object.hasOwn(result, 'backup'), issuing, label)
  if (issuing) assert.ok(typeof result.backup === 'string' && result.backup.length > 0, label)
  const payload = JSON.stringify(result)
  assert.ok(!secrets.some((value) => payload.includes(value)), label + ' exposed a credential')
  assert.ok(!JSON.stringify(result.state || {}).includes(username), label + ' exposed login name')
  if (result.backup) secrets.push(result.backup)
  if (result.token) secrets.push(result.token)
  return result
}

const action = (user, op, fields, status, headers) =>
  send('action', account(op, fields), user, status, headers)
const signIn = (password, status, headers) =>
  send('login', account('signIn', { username, password }), null, status, headers)
const recover = (recoveryCode, password, status, headers) =>
  send('login', account('recover', { recoveryCode, password }), null, status, headers)
const device = async (user) => (await send('action', { type: 'deviceCode' }, user)).invite
const phoneFor = async (user) => send('login', { invite: await device(user) }, null, 200, mp)
const current = ({ devices }) => {
  assert.equal(devices.filter((d) => d.current).length, 1)
  assert.equal(new Set(devices.map((d) => d.id)).size, devices.length)
  for (const d of devices) assert.ok(d.id && d.label && d.expires > Date.now())
  return devices.find((d) => d.current).id
}

// Provision other ways back into the same account, including an approved but unredeemed QR login.
async function linkedAccess(user, phone) {
  const bind = identity('wxBind', { wxCode: 'local-bind' })
  assert.equal((await send('action', bind, phone, 200, mp)).bound, true)
  const { ticket, secret } = await send('login', identity('pairStart'))
  await send('action', identity('pairInspect', { ticket }), phone, 200, mp)
  await send('action', identity('pairDecision', { ticket, approve: true }), phone, 200, mp)
  const agent = await send(
    'agent/keys',
    {
      action: 'create',
      name: '本机测试',
      scopes: ['posts:read'],
      days: 7,
      requestId: randomUUID(),
    },
    user,
  )
  await send('agent/v1/me', null, agent)
  const invite = await device(user)
  return async () => {
    await send('state', null, phone, 401, mp)
    await send('login', { invite }, null, 400)
    await send('agent/v1/me', null, agent, 401)
    assert.equal((await send('login', identity('pairPoll', { ticket, secret }))).status, 'expired')
    const wx = await send('login', identity('wxLogin', { wxCode: 'local-login' }), null, 200, mp)
    assert.equal(wx.status, 'unbound')
  }
}

try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const admin = await send('login', { invite: site.code, name: '本机管理员' })
  const { invite } = await send('action', { type: 'invite' }, admin)
  const member = await send('login', { invite, name: '本机成员' })
  const memberId = member.state.me.id
  assert.notEqual(member.state.me.webLoginSet, true)
  assert.equal((await action(member, 'info')).hasBackup, false)
  const phone = await phoneFor(member)
  assert.equal(phone.state.identityOnly, true)
  const setup = { username, password: first }
  await action(null, 'setup', setup, 401)
  await send('login', account('setup', setup), null, denied)
  for (const headers of [web, mp]) {
    await action(phone, 'info', {}, 403, headers)
    await action(phone, 'setup', setup, 403, headers)
  }
  await action(member, 'info', {}, 403, mp)
  for (const invalid of ['abc', 'a'.repeat(33), '用户名称', 'abcd ef'])
    await action(member, 'setup', { ...setup, username: invalid }, 400)
  for (const password of [first.slice(1), second + 'x'])
    await action(member, 'setup', { username, password }, 400)

  await send('action', identity('wxBind', { wxCode: 'prior-member' }), phone, 200, mp)
  const priorAgent = await send(
    'agent/keys',
    { action: 'create', name: '已有授权', scopes: ['posts:read'], days: 7, requestId: randomUUID() },
    member,
  )
  const { backup } = await action(member, 'setup', setup)
  assert.equal((await send('action', identity('profile'), phone, 200, mp)).bound, true)
  await send('agent/v1/me', null, priorAgent)
  assert.equal((await send('state', null, member)).state.me.webLoginSet, true)
  const summary = (await send('state', null, admin)).state
  assert.equal(summary.me.webLoginCount, 1)
  assert.equal(summary.members.find((u) => u.id === memberId).webLoginSet, undefined)
  assert.equal((await send('state', null, member)).state.me.webLoginCount, undefined)
  await action(member, 'setup', { username: 'replacement', password: second }, conflict)
  await action(admin, 'setup', setup, conflict)
  await signIn(first, 403, mp)
  await recover(backup, second, 403, mp)
  await send('login', account('signIn', setup), phone, [403, 409])
  await send('action', account('signIn', setup), member, denied)
  await signIn(second, denied)
  const browser = await signIn(first)
  assert.equal(browser.state.me.id, memberId)
  assert.equal(browser.state.me.webLoginSet, true)
  assert.ok(browser.state.members.length && browser.token !== member.token)
  const info = await action(member, 'info')
  assert.equal(info.username, username)
  assert.equal(info.hasBackup, true)
  const own = current(info)
  const peer = current(await action(browser, 'info'))
  assert.ok(info.devices.some((d) => d.id === peer && !d.current))
  await action(member, 'revoke', { id: own }, denied)
  await action(admin, 'revoke', { id: peer }, [400, 403, 404])
  await send('state', null, browser)
  await action(member, 'revoke', { id: peer })
  await send('state', null, browser, 401)
  assert.equal((await send('action', identity('profile'), phone, 200, mp)).bound, true)
  const other = await signIn(first)
  await action(member, 'revoke', { id: 'others' })
  await send('state', null, other, 401)
  await send('state', null, phone, 401, mp)
  assert.equal(
    (await send('login', identity('wxLogin', { wxCode: 'after-revocation' }), null, 200, mp)).status,
    'unbound',
  )
  assert.equal((await action(member, 'info')).devices.length, 1)

  const extra = await signIn(first)
  const linkedPhone = await phoneFor(member)
  const checkChange = await linkedAccess(member, linkedPhone)
  await action(member, 'rotate', { currentPassword: second }, denied)
  await action(member, 'change', { currentPassword: second, password: third }, denied)
  const rotated = await action(member, 'rotate', { currentPassword: first })
  await recover(backup, third, denied)
  await send('state', null, extra)
  assert.equal((await send('action', identity('profile'), linkedPhone, 200, mp)).bound, true)
  const changed = await action(member, 'change', { currentPassword: first, password: second })
  await send('state', null, extra, 401)
  await checkChange()
  await send('agent/v1/me', null, priorAgent, 401)
  await signIn(first, denied)
  await recover(rotated.backup, third, denied)

  const before = await signIn(second)
  const checkRecovery = await linkedAccess(member, await phoneFor(member))
  await recover(changed.backup, second, 400)
  const race = await Promise.all(
    [third, first].map((password) => recover(changed.backup, password, [200, ...denied, 409])),
  )
  assert.equal(race.filter((r) => r.token).length, 1)
  const restored = race.find((r) => r.token)
  const password = restored === race[0] ? third : first
  assert.equal(restored.state.me.id, memberId)
  assert.equal(restored.state.me.webLoginSet, true)
  await send('state', null, member, 401)
  await send('state', null, before, 401)
  await checkRecovery()
  assert.equal((await action(restored, 'info')).hasBackup, false)
  await recover(changed.backup, second, denied)
  await signIn(second, denied)
  assert.equal((await signIn(password)).state.me.id, memberId)

  const fresh = await action(restored, 'rotate', { currentPassword: password })
  const legacy = await send('action', { type: 'invite', memberId }, admin)
  const reset = await send('login', { invite: legacy.invite })
  assert.equal(reset.state.me.id, memberId)
  assert.notEqual(reset.state.me.webLoginSet, true)
  await send('state', null, restored, 401)
  await signIn(password, denied)
  await recover(fresh.backup, second, denied)
  const replacement = { username: 'newlocal', password: second }
  const replacementCode = await action(reset, 'setup', replacement)
  const login = account('signIn', replacement)
  assert.equal((await send('login', login)).state.me.id, memberId)
  await send('action', { type: 'membership', memberId, active: false }, admin)
  await send('login', login, null, denied)
  await recover(replacementCode.backup, third, denied)
  await action(reset, 'info', {}, [401, 403])
  console.log(
    'PASS web account setup, session scope, revocation, rotation, concurrent recovery and suspension',
  )
} finally {
  await site.close()
}
