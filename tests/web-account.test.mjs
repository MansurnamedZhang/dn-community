import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { bootstrap, digest, issueAdminRecovery } from '../server/access.mjs'
import { authenticated, login, logout } from '../server/community.mjs'
import { webAccounts } from '../server/web-account.mjs'
import { identityAction } from '../server/identity.mjs'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

const bearer = (u) => 'Bearer ' + u.token
const pass = () => randomBytes(16).toString('hex')
function fixture(t) {
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const write = (fn) => sql.transaction(true, fn)
  const activation = pass().slice(0, 24)
  write(() => bootstrap(sql, activation))
  const enter = (input) => write(() => login(sql, input, { shared: true }))
  const owner = enter({ invite: activation, name: '负责人' })
  const act = (user, input) => write(() => authenticated(sql, bearer(user), input, { shared: true }))
  const join = () => enter({ invite: act(owner, { type: 'invite' }).invite, name: '同名成员' })
  const service = webAccounts(sql, write)
  const call = (user, op, fields) =>
    service({ op, ...fields }, { memberRoute: !!user, auth: user && bearer(user) })
  return { sql, write, owner, join, act, call, enter }
}

test('同名并发设置只允许一个人成功，旧会话失效不能再设置密码', async (t) => {
  const { sql, write, join, call } = fixture(t)
  const a = join(),
    b = join()
  const passwords = [pass(), pass()]
  const attempts = await Promise.allSettled(
    [a, b].map((u, i) =>
      call(u, 'setup', { username: i ? 'SAME.user' : 'same.USER', password: passwords[i] }),
    ),
  )
  assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1)
  const success = attempts.findIndex((a) => a.status === 'fulfilled')
  assert.equal(attempts[1 - success].reason.status, 409)
  const signed = await call(null, 'signIn', { username: 'SAME.USER', password: passwords[success] })
  assert.equal(signed.state.me.id, [a, b][success].state.me.id)
  const c = join()
  const setup = call(c, 'setup', { username: 'later', password: pass() })
  write(() => logout(sql, bearer(c)))
  await assert.rejects(setup, { status: 401 })
  assert.equal(sql.get('SELECT COUNT(*) n FROM web_accounts').n, 1)
})

test('负责人应急恢复与普通成员注销会清除各自的登录凭据', async (t) => {
  const { sql, write, owner, join, call, enter, act } = fixture(t)
  const credentials = { username: 'site-owner', password: pass() }
  const { backup } = await call(owner, 'setup', credentials)
  const code = pass().toUpperCase().slice(0, 12)
  write(() => issueAdminRecovery(sql, { hash: digest(code), expires: Date.now() + 60000 }))
  const restored = enter({ invite: code })
  assert.equal(restored.state.me.management, 'owner')
  assert.equal(restored.state.me.id, owner.state.me.id)
  assert.equal(restored.state.me.webLoginSet, undefined)
  await assert.rejects(call(null, 'signIn', credentials), { status: 401 })
  await assert.rejects(call(null, 'recover', { recoveryCode: backup, password: pass() }), { status: 400 })
  const member = enter({ invite: act(restored, { type: 'invite' }).invite, name: '注销测试' })
  const newer = { username: 'former.member', password: pass() }
  const issued = await call(member, 'setup', newer)
  const late = call(null, 'signIn', newer)
  act(member, { type: 'closeAccount', memberId: member.state.me.id, confirmation: '确认注销' })
  await assert.rejects(late)
  await assert.rejects(call(null, 'signIn', newer), { status: 401 })
  await assert.rejects(call(null, 'recover', { recoveryCode: issued.backup, password: pass() }))
  assert.equal(sql.get('SELECT COUNT(*) n FROM web_accounts').n, 0)
  assert.equal(sql.get('SELECT COUNT(*) n FROM web_devices').n, 0)
})

test('两次并发改密只允许一个成功，旧密码及旧备用码失效', async (t) => {
  const { join, call, sql } = fixture(t)
  const u = join()
  const credentials = { username: 'member.name', password: pass() }
  const before = await call(u, 'setup', credentials)
  const choices = [pass(), pass()]
  const attempts = await Promise.allSettled(
    choices.map((password) => call(u, 'change', { currentPassword: credentials.password, password })),
  )
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(attempts.find((r) => r.status === 'rejected').reason.status, 409)
  await assert.rejects(call(null, 'recover', { recoveryCode: before.backup, password: pass() }))
  await assert.rejects(call(null, 'signIn', credentials))
  const saved = sql.get('SELECT * FROM web_accounts')
  assert.ok(![...choices, before.backup, credentials.password].some((k) => JSON.stringify(saved).includes(k)))
})

test('改密时已发出的旧密码登录不能留下有效会话，也不能取消另一人已确认的扫码登录', async (t) => {
  const { sql, write, join, call } = fixture(t)
  const a = join(),
    b = join()
  const rpc = (user, op, fields) =>
    write(() => identityAction(sql, user && bearer(user), { op, ...fields }, { memberRoute: !!user }))
  const { ticket, secret } = rpc(null, 'pairStart')
  rpc(a, 'pairInspect', { ticket })
  rpc(b, 'pairDecision', { ticket, approve: true })
  const credentials = { username: 'web.reader', password: pass() }
  await call(a, 'setup', credentials)
  const [early, changed] = await Promise.allSettled([
    call(null, 'signIn', credentials),
    call(a, 'change', { currentPassword: credentials.password, password: pass() }),
  ])
  assert.equal(changed.status, 'fulfilled')
  if (early.status === 'fulfilled')
    assert.throws(() => authenticated(sql, bearer(early.value)), { status: 401 })
  else assert.equal(early.reason.status, 409)
  assert.equal(rpc(null, 'pairPoll', { ticket, secret }).state.me.id, b.state.me.id)
})

test('本地 HTTP 服务复用共享端验证逻辑，拒绝未知账号且限速', async (t) => {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => server.close())
  async function send(path, body, token) {
    const res = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, data: await res.json() }
  }
  const { data: user } = await send('login', { demo: 'member' })
  const credentials = { type: 'webAccount', username: 'device1', password: pass() }
  const setup = await send('action', { ...credentials, op: 'setup' }, user.token)
  assert.equal(setup.status, 200)
  const result = await send('login', { ...credentials, op: 'signIn' })
  assert.equal(result.data.state.me.id, user.state.me.id)
  for (let i = 0; i < 9; i++) {
    const denied = await send('login', { ...credentials, op: 'signIn', username: 'no-such-member' })
    assert.equal(denied.status, i === 8 ? 429 : 401)
  }
})
