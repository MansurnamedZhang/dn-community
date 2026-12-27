import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/database.mjs'
import { blankSeed } from '../server/repository.mjs'
import { bootstrap, authorizeSession, digest, issueAdminRecovery } from '../server/access.mjs'
import { authenticated, login, logout } from '../server/community.mjs'
import { ApiError } from '../server/input.mjs'

const activation = '0123456789abcdef01234567'
const shared = { shared: true }
const now = 1800000000000
const day = 86400000
const tenMinutes = 600000
const bearer = (user) => 'Bearer ' + user.token
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const fails = (fn, status = 400) => assert.throws(fn, (e) => e instanceof ApiError && e.status === status)

function community(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const write = (fn) => sql.transaction(true, fn)
  const enter = (input) => write(() => login(sql, input, shared))
  const act = (user, type, args) => write(() => authenticated(sql, bearer(user), { type, ...args }, shared))
  const auth = (user) => authorizeSession(sql, bearer(user))
  const admin = () => enter({ invite: activation, name: '管理员' })
  const join = (owner) => enter({ invite: act(owner, 'invite').invite, name: '成员', role: 'admin' })
  write(() => bootstrap(sql, activation))
  return { sql, enter, act, auth, admin, join, write }
}

// Two requests queued together on the same synchronous SQLite transaction boundary.
async function redeemOnce(fn) {
  const attempts = await Promise.allSettled([Promise.resolve().then(fn), Promise.resolve().then(fn)])
  const winners = attempts.filter((r) => r.status === 'fulfilled')
  assert.equal(winners.length, 1)
  assert.equal(attempts.find((r) => r.status === 'rejected').reason.status, 400)
  return winners[0].value
}

test('空库禁用演示和无邀请码抢注，重复初始化不替换或复活管理员激活码', async (t) => {
  const { sql, enter, admin, write } = community(t)
  const other = 'A'.repeat(24)
  for (const demo of ['admin', 'member', 'other', null]) {
    fails(() => enter({ demo, invite: activation, name: '冒名' }), 403)
  }
  fails(() => enter({ name: '无邀请码' }))
  fails(() => enter({ invite: activation }))
  fails(() => enter({ invite: activation, name: ' ' }))
  assert.equal(
    write(() => issueAdminRecovery(sql, null)),
    false,
  )
  assert.equal(sql.all("SELECT * FROM access_codes WHERE purpose='recovery'").length, 0)
  write(() => bootstrap(sql, other))
  fails(() => enter({ invite: other, name: '抢注' }))
  assert.equal(sql.all('SELECT * FROM members').length, 0)
  const { me } = (await redeemOnce(admin)).state
  assert.match(me.id, uuid)
  assert.equal(me.role, 'admin')
  write(() => bootstrap(sql, activation))
  write(() => bootstrap(sql, other))
  fails(admin)
  fails(() => enter({ invite: other, name: '抢注' }))
  assert.equal(sql.all('SELECT * FROM members').length, 1)
})

test('重启不能续期激活码，仅未兑换且已过期的码可由运维更换', (t) => {
  const { sql, enter, admin, write } = community(t)
  t.mock.timers.setTime(now + 7 * day)
  write(() => bootstrap(sql, activation))
  fails(admin)
  const invite = 'F'.repeat(24)
  write(() => bootstrap(sql, invite))
  fails(admin)
  assert.equal(enter({ invite, name: '管理员' }).state.me.role, 'admin')
  // Even a later change to the administrator record must not reopen bootstrap.
  write(() => sql.run("UPDATE members SET role='member'"))
  write(() => bootstrap(sql, activation))
  fails(admin)
  fails(() => enter({ invite, name: '新管理员' }))
})

test('管理员签发单次邀请，成员不能提权，失败回滚后仍可兑换，邀请码七天过期', async (t) => {
  const { sql, enter, act, admin, write } = community(t)
  const owner = admin()
  const { invite } = act(owner, 'invite')
  const second = act(owner, 'invite')
  assert.match(invite, /^[A-F0-9]{12}$/)
  assert.ok(!JSON.stringify(sql.all('SELECT * FROM access_codes')).includes(invite))
  const input = { invite: invite.toLowerCase(), name: '新成员', role: 'admin', id: owner.state.me.id }
  fails(() => enter({ invite }))
  assert.throws(
    () =>
      write(() => {
        login(sql, input, shared)
        throw new Error('回滚')
      }),
    /回滚/,
  )
  t.mock.timers.setTime(now + 7 * day - 1)
  const user = await redeemOnce(() => enter(input))
  assert.match(user.state.me.id, uuid)
  assert.notEqual(user.state.me.id, owner.state.me.id)
  assert.equal(user.state.me.role, 'member')
  fails(() => act(user, 'invite'), 403)
  fails(() => act(user, 'invite', { memberId: user.state.me.id }), 403)
  fails(() => act(owner, 'invite', { memberId: owner.state.me.id }), 403)
  t.mock.timers.setTime(now + 7 * day)
  fails(() => enter({ invite: second.invite, name: '迟到' }))
})

test('管理员与成员均可添加设备，设备码只绑定本人，重发作废旧码，两个会话可独立退出', async (t) => {
  const { sql, enter, act, auth, admin, join, write } = community(t)
  const owner = admin()
  const user = join(owner)
  for (const [actor, other] of [
    [owner, user],
    [user, owner],
  ]) {
    const memberId = other.state.me.id
    fails(() => act(actor, 'deviceCode', { memberId }), 403)
    const old = act(actor, 'deviceCode')
    const { invite } = act(actor, 'deviceCode')
    assert.match(invite, /^[A-F0-9]{12}$/)
    fails(() => enter({ invite: old.invite }))
    fails(() => enter({ invite, name: '新成员' }))
    const second = await redeemOnce(() => enter({ invite, memberId }))
    assert.notEqual(second.token, actor.token)
    assert.deepEqual(auth(second), auth(actor))
    assert.deepEqual(second.state.me, actor.state.me)
    write(() => logout(sql, bearer(second)))
    fails(() => auth(second), 401)
    assert.deepEqual(auth(actor), {
      id: actor.state.me.id,
      role: actor.state.me.role,
      active: true,
      expires: now + 30 * day,
    })
  }
})

test('恢复码与设备码独立且十分钟过期，恢复登录撤销旧会话及未兑现的设备码', async (t) => {
  const { enter, act, auth, admin, join } = community(t)
  const owner = admin()
  const user = join(owner)
  const recover = () => act(owner, 'invite', { memberId: user.state.me.id }).invite
  const device = () => act(user, 'deviceCode').invite
  const expired = [recover(), device()]
  t.mock.timers.setTime(now + tenMinutes)
  for (const invite of expired) fails(() => enter({ invite }))
  const old = recover()
  const invite = recover()
  assert.match(invite, /^[A-F0-9]{12}$/)
  fails(() => enter({ invite: old }))
  fails(() => enter({ invite, name: '新成员' }))
  const second = enter({ invite: device() })
  const outstanding = device()
  t.mock.timers.setTime(now + 2 * tenMinutes - 1)
  const restored = await redeemOnce(() => enter({ invite }))
  assert.deepEqual(restored.state.me, user.state.me)
  fails(() => auth(user), 401)
  fails(() => auth(second), 401)
  fails(() => enter({ invite: outstanding }))
  assert.equal(auth(owner).role, 'admin')
})

test('停用撤销两类码、阻止写入，恢复资格后旧码仍无效', (t) => {
  const { enter, act, auth, admin, join } = community(t)
  const owner = admin()
  const user = join(owner)
  const memberId = user.state.me.id
  const codes = [act(owner, 'invite', { memberId }), act(user, 'deviceCode')]
  act(owner, 'membership', { memberId, active: false })
  assert.equal(auth(user).active, false)
  fails(() => act(user, 'deviceCode'), 403)
  fails(() => act(user, 'read'), 403)
  fails(() => act(owner, 'invite', { memberId }), 403)
  for (const { invite } of codes) fails(() => enter({ invite }))
  act(owner, 'membership', { memberId, active: true })
  assert.equal(auth(user).active, true)
  for (const { invite } of codes) fails(() => enter({ invite }))
})

test('运维恢复管理员不新增账号，实时通知认证拒绝无效和过期凭证', (t) => {
  const { sql, enter, auth, admin, write } = community(t)
  const invite = 'DEADBADCAFE1'
  const request = { hash: digest(invite), expires: now + tenMinutes }
  const apply = () => write(() => issueAdminRecovery(sql, request))
  assert.equal(apply(), false)
  const owner = admin()
  assert.equal(apply(), true)
  assert.equal(apply(), false)
  const restored = enter({ invite })
  assert.deepEqual(restored.state.me, owner.state.me)
  assert.equal(apply(), false)
  assert.equal(
    write(() => issueAdminRecovery(sql, { hash: digest('BADCAFE00002'), expires: now })),
    false,
  )
  fails(() => enter({ invite }))
  fails(() => auth(owner), 401)
  fails(() => authorizeSession(sql, owner.token), 401)
  fails(() => authorizeSession(sql), 401)
  t.mock.timers.setTime(now + 30 * day)
  fails(() => auth(restored), 401)
})
