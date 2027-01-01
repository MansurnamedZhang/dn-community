import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'
import { bootstrap, checkSessionRoute, currentSession, digest } from '../server/access.mjs'
import { login, authenticated, logout } from '../server/community.mjs'
import { identityAction } from '../server/identity.mjs'
import { mediaSession, signImage, signVideo } from '../server/image-access.mjs'
import { manageAgentKeys } from '../server/agent-keys.mjs'
import { chatRequest } from '../server/chat.mjs'

function minimal({ state }, id, legacy = false) {
  assert.deepEqual(
    Object.keys(state).sort(),
    legacy ? ['identityOnly', 'legacy', 'me'] : ['identityOnly', 'me'],
  )
  if (legacy) assert.equal(state.legacy, true)
  assert.equal(state.identityOnly, true)
  assert.deepEqual(Object.keys(state.me).sort(), ['active', 'avatar', 'id', 'name'])
  assert.equal(state.me.id, id)
  assert.equal(typeof state.me.active, 'boolean')
}
const denied = (fn) => assert.throws(fn, { status: 403 })
const bearer = ({ token }) => 'Bearer ' + token

function setup(t, seed = seedData) {
  const sql = openDatabase(':memory:', seed)
  t.after(() => sql.close())
  const write = (fn) => sql.transaction(true, fn)
  const demo = (demo, identityOnly = false) => write(() => login(sql, { demo }, { identityOnly }))
  const rpc = (op, fields = {}, user, identityOnly = false, identityHash = null) =>
    write(() =>
      identityAction(
        sql,
        user && bearer(user),
        { op, ...fields },
        {
          memberRoute: !!user,
          identityOnly,
          wechatEnabled: true,
          identityHash,
        },
      ),
    )
  return { sql, write, demo, rpc }
}

async function verifyMigratedTransport(dbPath, delivered, claim, deviceKey) {
  const server = createServer({ dbPath })
  const origin = await listenLoopback(server)
  const mp = { 'X-DN-Client': 'weixin', 'X-DN-Avatars': 'identity-v1' }
  const modern = { 'X-DN-Avatars': 'web-identity-v1' }
  try {
    for (const route of ['state', 'venuePoll', 'venueJoin']) {
      const read = route === 'state'
      const send = async (headers, status) => {
        const response = await fetch(origin + (read ? '/api/state' : '/api/login'), {
          method: read ? 'GET' : 'POST',
          headers: {
            ...headers,
            ...(read ? { Authorization: bearer(delivered) } : { 'Content-Type': 'application/json' }),
          },
          body: read
            ? undefined
            : JSON.stringify({
                type: 'identity',
                op: route,
                claim,
                deviceKey,
                webIdentityVersion: 'v1',
                weixin: true,
                identityOnly: false,
                legacy: false,
              }),
        })
        assert.equal(response.status, status)
        const result = await response.json()
        if (status === 426) {
          assert.deepEqual(result, { error: '请刷新网页后继续确认原账号身份' })
          return
        }
        if (!read) {
          assert.equal(result.status, 'joined')
          assert.equal(result.token, delivered.token)
        }
        minimal(result, delivered.state.me.id, headers === modern)
      }
      await send({}, 426)
      await send({ 'X-DN-Avatars': 'v2' }, 426)
      await send({ 'X-DN-Avatars': 'identity-v1' }, 426)
      await send({ 'X-DN-Identity': 'v1' }, 426)
      await send(modern, 200)
      await send(mp, 200)
    }
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('冷启动收窄未分类会话，首次请求前旧媒体、实时与社区权限已失效，独立网页会话保持完整', async (t) => {
  const dbPath = join(import.meta.dirname, 'identity-scope-' + randomUUID() + '.sqlite')
  let sql = openDatabase(dbPath, seedData)
  t.after(() => {
    sql.close()
    rmSync(dbPath)
  })
  const write = (fn) => sql.transaction(true, fn)
  const restart = () => {
    sql.close()
    sql = openDatabase(dbPath, () => assert.fail('不得清空既有账号'))
  }
  const old = write(() => login(sql, { demo: 'admin' }))
  const web = write(() => login(sql, { demo: 'admin' }))
  const phone = write(() => login(sql, { demo: 'member' }, { identityOnly: true }))
  const auth = bearer(old)
  const hash = digest(old.token)
  const rpc = (op, fields = {}, user) =>
    write(() => identityAction(sql, user && bearer(user), { op, ...fields }, { memberRoute: !!user }))
  const { ticket } = rpc('venueCreate', { mode: 'dynamic', label: '本机前台', limit: 2, hours: 2 }, old)
  const { claim, deviceKey } = rpc('venueInspect', { ticket })
  const delivered = rpc('venueJoin', { claim, deviceKey, name: '历史用户', kind: '常驻' })
  sql.run('INSERT INTO wechat_links VALUES(?,?,?)', digest('legacy-wx'), 'admin', Date.now())
  sql.run('DELETE FROM session_scopes WHERE hash=?', digest(delivered.token))
  sql.run('DELETE FROM session_scopes WHERE hash=?', hash)
  const session = sql.get('SELECT rowid,imageKey FROM sessions WHERE hash=?', hash)
  const path = '/api/images/' + 'a'.repeat(48)
  const image = signImage(session, path)
  const video = signVideo(session, 'a'.repeat(48))
  assert.equal(mediaSession(sql, image, path).userId, 'admin')
  assert.equal(mediaSession(sql, video, path, true).userId, 'admin')
  restart()
  denied(() => currentSession(sql, auth))
  denied(() => manageAgentKeys(sql, auth, { action: 'list' }))
  denied(() => chatRequest(sql, auth, { op: 'list' }))
  denied(() => mediaSession(sql, image, path))
  denied(() => mediaSession(sql, video, path, true))
  denied(() => rpc('venueList', {}, old))
  await verifyMigratedTransport(dbPath, delivered, claim, deviceKey)
  const modern = { webIdentityVersion: 'v1' }
  assert.throws(() => authenticated(sql, auth), { status: 426 })
  minimal(authenticated(sql, auth, undefined, modern), 'admin', true)
  assert.equal(rpc('profile', {}, old).bound, true)
  checkSessionRoute(sql, '/api/state', auth, true)
  minimal(authenticated(sql, auth, undefined, { weixin: true }), 'admin')
  minimal(authenticated(sql, bearer(phone)), 'member')
  denied(() => checkSessionRoute(sql, '/api/state', bearer(web), true))
  denied(() => checkSessionRoute(sql, '/api/logout', bearer(web), true))
  assert.ok(authenticated(sql, bearer(web)).state.entries.length)
  const code = write(() => authenticated(sql, auth, { type: 'deviceCode' }, modern))
  minimal(code, 'admin', true)
  // A stale tab must not invalidate an already issued, still unused device code.
  assert.throws(() => write(() => authenticated(sql, auth, { type: 'deviceCode' })), { status: 426 })
  const restored = write(() => login(sql, { invite: code.invite }, { shared: true }))
  assert.equal(restored.state.me.role, 'admin')
  restart()
  assert.ok(authenticated(sql, bearer(restored)).state.entries.length)
  minimal(authenticated(sql, auth, undefined, modern), 'admin', true)
  assert.equal(sql.get('SELECT count(*) AS n FROM migrated_sessions').n, 2)
  write(() => logout(sql, auth))
  assert.equal(sql.get('SELECT 1 FROM session_scopes WHERE hash=?', hash), undefined)
  assert.equal(sql.get('SELECT 1 FROM migrated_sessions WHERE hash=?', hash), undefined)
})

test('本机重登恢复与停用同步撤销未使用的设备码，恢复资格不能重启旧码', (t) => {
  const { sql, write, demo } = setup(t)
  const admin = demo('admin')
  const act = (user, type, fields) => write(() => authenticated(sql, bearer(user), { type, ...fields }))
  const enter = (input, identityOnly = false) => write(() => login(sql, input, { identityOnly }))
  const { invite } = act(admin, 'invite')
  const phone = enter({ invite, name: '本机测试成员' }, true)
  const memberId = phone.state.me.id
  const expired = act(phone, 'deviceCode')
  const recovery = act(admin, 'invite', { memberId })
  const restored = enter({ invite: recovery.invite }, true)
  assert.equal(restored.state.me.id, memberId)
  assert.throws(() => enter({ invite: expired.invite }), { status: 400 })
  assert.throws(() => authenticated(sql, bearer(phone)), { status: 401 })
  const revoked = act(restored, 'deviceCode')
  act(admin, 'membership', { memberId, active: false })
  assert.equal(sql.get('SELECT 1 FROM access_codes WHERE memberId=?', memberId), undefined)
  act(admin, 'membership', { memberId, active: true })
  assert.throws(() => enter({ invite: revoked.invite }), { status: 400 })
  assert.equal(enter({ invite: act(restored, 'deviceCode').invite }).state.me.id, memberId)
})

test('会话范围写入失败时回滚设备码兑换，重试成功后原身份仍可用', (t) => {
  const { sql, write, demo } = setup(t)
  const phone = demo('member', true)
  const { invite } = write(() => authenticated(sql, bearer(phone), { type: 'deviceCode' }))
  const redeem = () => write(() => login(sql, { invite }, { shared: true }))
  sql.run(`CREATE TRIGGER reject_scope BEFORE INSERT ON session_scopes
    BEGIN SELECT RAISE(ABORT,'synthetic scope failure'); END`)
  assert.throws(redeem, /synthetic scope failure/)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM sessions').n, 1)
  sql.run('DROP TRIGGER reject_scope')
  assert.ok(redeem().state.members.length)
  minimal(authenticated(sql, bearer(phone)), 'member')
  assert.throws(redeem, { status: 400 })
})

test('同一成员不同设备分权，微信绑定和登录不泄露资料，扫码产生独立网页会话', (t) => {
  const { sql, demo, rpc } = setup(t)
  const wx = digest('synthetic')
  const phone = demo('member', true)
  assert.equal(rpc('wxBind', {}, phone, true, wx).bound, true)
  const signed = rpc('wxLogin', {}, null, true, wx)
  minimal(signed, 'member')
  assert.equal(rpc('profile', {}, signed).bound, true)
  denied(() => rpc('pairStart', {}, null, true))
  const { ticket, secret, pin } = rpc('pairStart')
  assert.equal(rpc('pairInspect', { ticket }, signed).pin, pin)
  rpc('pairDecision', { ticket, approve: true }, signed)
  denied(() => rpc('pairPoll', { ticket, secret }, null, true))
  const web = rpc('pairPoll', { ticket, secret })
  assert.notEqual(web.token, signed.token)
  assert.ok(web.state.members.length)
  assert.equal(rpc('pairPoll', { ticket, secret }).status, 'expired')
  assert.equal(rpc('wxUnbind', {}, signed, true, wx).bound, false)
  assert.equal(rpc('wxLogin', {}, null, true, wx).status, 'unbound')
  minimal(authenticated(sql, bearer(signed)), 'member')
})

test('动态与审核入驻在认领和重试时即使移除微信标记也只签发身份会话', (t) => {
  const { sql, write, demo, rpc } = setup(t)
  const admin = demo('admin')
  for (const mode of ['dynamic', 'review']) {
    const { ticket } = rpc('venueCreate', { mode, label: '测试', limit: 5, hours: 2 }, admin)
    const { claim, deviceKey } = rpc('venueInspect', { ticket }, null, true)
    const details = { claim, deviceKey, name: '测试成员', kind: '常驻' }
    let result = rpc('venueJoin', details)
    if (mode === 'review') {
      assert.equal(result.status, 'pending')
      const [{ id }] = rpc('venueList', {}, admin).applications
      rpc('venueReview', { id, approve: true }, admin)
      result = rpc('venuePoll', { claim, deviceKey })
    }
    minimal(result, result.state.me.id)
    for (const op of ['venueJoin', 'venuePoll']) {
      const replay = rpc(op, details)
      minimal(replay, result.state.me.id)
      assert.equal(replay.token, result.token)
    }
    write(() => logout(sql, bearer(result)))
    assert.equal(rpc('venuePoll', details).status, 'expired')
  }
})

test('升级前已申请绑定微信的待审记录仍可领取，且不会因缺少旧客户端标记变为网页会话', (t) => {
  const { sql, demo, rpc } = setup(t)
  const admin = demo('admin')
  const { ticket } = rpc('venueCreate', { mode: 'review', label: '测试', limit: 5, hours: 2 }, admin)
  const { claim, deviceKey } = rpc('venueInspect', { ticket }, null, true)
  const wx = digest('already-pending')
  rpc('venueJoin', { claim, deviceKey, name: '本机成员', kind: '常驻' }, null, true, wx)
  sql.run('DELETE FROM identity_claims WHERE claimHash=?', digest(claim))
  const [{ id }] = rpc('venueList', {}, admin).applications
  rpc('venueReview', { id, approve: true }, admin)
  const joined = rpc('venuePoll', { claim, deviceKey })
  minimal(joined, joined.state.me.id)
  minimal(rpc('wxLogin', {}, null, true, wx), joined.state.me.id)
})

test('未绑定微信的历史入驻申请在原小程序领取后仍为身份会话', (t) => {
  const { sql, demo, rpc } = setup(t)
  const admin = demo('admin')
  const { ticket } = rpc('venueCreate', { mode: 'review', label: '旧版前台', limit: 1, hours: 2 }, admin)
  const { claim, deviceKey } = rpc('venueInspect', { ticket }, null, true)
  const receipt = { claim, deviceKey }
  const pending = rpc('venueJoin', { ...receipt, name: '原设备成员', kind: '常驻' }, null, true)
  assert.equal(pending.status, 'pending')
  // Before the split, an unbound receipt carried no client marker.
  sql.run('DELETE FROM identity_claims WHERE claimHash=?', digest(claim))
  const [{ id }] = rpc('venueList', {}, admin).applications
  rpc('venueReview', { id, approve: true }, admin)
  const member = rpc('venuePoll', receipt, null, true)
  minimal(member, member.state.me.id)
  const retry = rpc('venuePoll', receipt)
  minimal(retry, member.state.me.id)
  assert.equal(retry.token, member.token)
  denied(() => currentSession(sql, bearer(member)))
})

test('共享社区冷启动拒绝未签发的码，普通成员仅可用邀请码和昵称入驻一次', (t) => {
  const { sql, write } = setup(t, blankSeed)
  const shared = { shared: true }
  const enter = (input) => write(() => login(sql, input, { ...shared, identityOnly: true }))
  const unknown = randomBytes(6).toString('hex').toUpperCase()
  const activation = randomBytes(12).toString('hex').toUpperCase()
  write(() => bootstrap(sql, activation))
  assert.throws(() => enter({ invite: unknown }), { status: 400 })
  assert.throws(() => enter({ invite: unknown, name: '未受邀' }), { status: 400 })
  denied(() => enter({ demo: 'member' }))
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 0)
  assert.equal(sql.get('SELECT count(*) AS n FROM sessions').n, 0)

  const admin = write(() => login(sql, { invite: activation, name: '前台' }, shared))
  const { invite } = write(() => authenticated(sql, bearer(admin), { type: 'invite' }, shared))
  assert.throws(() => enter({ invite }), { status: 400 })
  const phone = enter({ invite: invite.toLowerCase(), name: '普通成员' })
  const id = phone.state.me.id
  minimal(phone, id)
  minimal(authenticated(sql, bearer(phone)), id)
  denied(() => currentSession(sql, bearer(phone)))
  assert.equal(currentSession(sql, bearer(phone), { allowIdentity: true }).me.role, 'member')
  assert.throws(() => enter({ invite, name: '重复入驻' }), { status: 400 })
  assert.throws(() => enter({ invite }), { status: 400 })
  assert.equal(sql.get('SELECT count(*) AS n FROM members').n, 2)
  assert.equal(sql.get('SELECT count(*) AS n FROM sessions').n, 2)
})

test('本机模拟器管理员与普通成员都不能切换请求头越权，设备码仅可兑换一次且网页权限独立', async (t) => {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  async function send(path, body, user, client, status = 200, version = 'identity-v1') {
    const res = await fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        ...(user && { Authorization: bearer(user) }),
        ...(client && { 'X-DN-Client': client }),
        ...(client === 'weixin' && version && { 'X-DN-Avatars': version }),
      },
    })
    const result = await res.json()
    assert.equal(res.status, status, result.error)
    if (status !== 200) assert.deepEqual(Object.keys(result), ['error'])
    return result
  }
  for (const demo of ['admin', 'member']) {
    const phone = await send('login', { demo }, null, 'weixin')
    minimal(phone, demo)
    for (const client of ['weixin', 'web', undefined]) {
      minimal(await send('state', null, phone, client), demo)
      for (const type of ['chat', 'agentKeys', 'invite', 'create', 'announcement', 'read', 'profile'])
        await send('action', { type }, phone, client, 403)
      await send('action', { type: 'identity', op: 'venueList' }, phone, client, 403)
      for (const path of ['agent/keys', 'changes', 'live', 'images/x', 'image-tickets'])
        await send(path, null, phone, client, 403)
    }
    const code = await send('action', { type: 'deviceCode' }, phone, 'weixin')
    minimal(code, demo)
    await send('login', { invite: code.invite }, null, 'weixin', 426, '')
    await send('login', { invite: code.invite }, null, 'weixin', 426, 'v2')
    const web = await send('login', { invite: code.invite })
    assert.equal(web.state.me.id, demo)
    assert.ok(web.state.entries.length)
    await send('login', { invite: code.invite }, null, undefined, 400)
    await send('logout', {}, web, 'weixin', 403, '')
    await send('logout', {}, phone, 'weixin', 200, '')
    await send('state', null, phone, 'weixin', 401)
    assert.ok((await send('state', null, web)).state.members.length)
  }
})
