import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { authorizeSession, bootstrap, digest, issueAdminRecovery } from '../server/access.mjs'
import { runAgentAction } from '../server/agent-actions.mjs'
import { applyAgentAction, authenticated, login } from '../server/community.mjs'
import { blankSeed, openDatabase, schema } from '../server/database.mjs'
import { identityAction } from '../server/identity.mjs'
import { mediaSession, signImage, signVideo } from '../server/image-access.mjs'

const bearer = (user) => 'Bearer ' + user.token
const id = (user) => user.state.me.id
const find = (state, user) => state.members.find((row) => row.id === id(user))
const staff = (user, level = 'admin', version = 0) => ({
  type: 'setStaff',
  memberId: id(user),
  level,
  version,
})
const close = (user) => ({ type: 'closeAccount', memberId: id(user), confirmation: '确认注销' })
const deny = (fn) => assert.throws(fn, { status: 403 })

function community(t) {
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const write = (fn) => sql.transaction(true, fn)
  const enter = (input, identityOnly = false) =>
    write(() => login(sql, input, { shared: true, identityOnly }))
  const act = (user, input) => write(() => authenticated(sql, bearer(user), input, { shared: true }))
  const read = (user) => authenticated(sql, bearer(user)).state
  const rpc = (user, op, fields) =>
    write(() => identityAction(sql, user && bearer(user), { op, ...fields }, { memberRoute: !!user }))
  const activation = randomBytes(12).toString('hex').toUpperCase()
  write(() => bootstrap(sql, activation))
  const owner = enter({ invite: activation, name: '负责人' })
  const join = (by = owner) =>
    enter({ invite: act(by, { type: 'invite' }).invite, name: '成员', role: 'admin', management: 'owner' })
  const device = (user, phone = false) => enter({ invite: act(user, { type: 'deviceCode' }).invite }, phone)
  return { sql, write, enter, act, read, rpc, owner, join, device }
}

test('仅负责人网页可任免，拒绝伪造身份、无效参数、过期版本和不符合条件的账号', (t) => {
  const { sql, owner, join, device, act, read, write } = community(t)
  const member = join()
  const grant = staff(member)
  assert.equal(owner.state.me.management, 'owner')
  assert.equal(member.state.me.role, 'member')
  assert.equal(find(read(owner), member).staffVersion, 0)
  deny(() => act(member, { ...grant, management: 'owner', role: 'admin' }))
  deny(() => act(device(owner, true), grant))
  deny(() => act(owner, staff(owner, 'member')))
  deny(() => write(() => applyAgentAction(sql, owner.state.me, grant)))
  assert.throws(() => write(() => runAgentAction(sql, owner.state.me, 'set_staff', grant)), { status: 400 })
  for (const level of ['owner', 'reviewer', '', null])
    assert.throws(() => act(owner, { ...grant, level }), { status: 400 })
  for (const version of [undefined, '0', -1, null, 0.5])
    assert.throws(() => act(owner, { ...grant, version }), { status: 400 })
  assert.throws(() => act(owner, { ...grant, memberId: 'missing' }), { status: 404 })
  const toggle = (active) => act(owner, { type: 'membership', memberId: id(member), active })
  const suspended = find(toggle(false).state, member)
  assert.throws(() => act(owner, staff(member, 'admin', suspended.staffVersion)), { status: 409 })
  toggle(true)
  assert.throws(() => act(owner, grant), { status: 409 })
  act(member, close(member))
  assert.throws(() => act(owner, grant), { status: 404 })

  const target = join()
  const promote = staff(target)
  const badge = { label: '读书会召集人', tone: 'violet' }
  act(owner, { type: 'setBadge', memberId: id(target), version: 0, badge })
  assert.deepEqual(read(target).me.badge, badge)
  const updated = find(act(owner, promote).state, target)
  assert.equal(updated.role, 'admin')
  assert.equal(updated.management, 'admin')
  assert.equal(updated.staffVersion, 1)
  assert.equal(updated.badge, undefined)
  assert.throws(() => act(owner, staff(target, 'admin', 1)), { status: 409 })
  assert.throws(() => act(owner, staff(target, 'member', 0)), { status: 409 })
  const revoked = find(act(owner, staff(target, 'member', 1)).state, target)
  assert.equal(revoked.role, 'member')
  assert.equal(revoked.staffVersion, 2)
  assert.equal(revoked.badge, undefined)
  assert.throws(() => act(owner, staff(target, 'member', 2)), { status: 409 })
  assert.throws(() => act(owner, promote), { status: 409 })
  assert.equal(read(target).me.role, 'member')
  assert.equal(find(act(owner, staff(target, 'admin', 2)).state, target).staffVersion, 3)
  assert.throws(() => act(owner, staff(target, 'member', 1)), { status: 409 })
  assert.equal(read(target).me.management, 'admin')
})

test('多名管理员可协作处理邀请、停复用、公告、举报和入驻，不能任免、补码或修改管理账号', (t) => {
  const { owner, join, act, read, rpc, device } = community(t)
  const admin = join()
  const peer = join()
  act(owner, staff(admin))
  act(owner, staff(peer))
  const member = join(admin)
  const memberId = id(member)
  assert.equal(member.state.me.role, 'member')
  assert.equal(find(member.state, admin).role, 'admin')
  assert.equal(find(member.state, admin).staffVersion, undefined)
  for (const active of [false, true]) {
    act(admin, { type: 'membership', memberId, active })
    assert.equal(read(member).me.active, active)
  }
  act(admin, { type: 'announcement', text: '今日开放' })
  assert.equal(read(member).announcement, '今日开放')
  const { entryId } = act(member, { type: 'create', kind: 'note', category: '日常闲聊', body: '公告核对' })
  act(owner, { type: 'report', entryId, reason: '重复' })
  for (const user of [admin, peer, owner]) {
    const state = read(user)
    assert.ok(state.notices.some((notice) => notice.entryId === entryId && notice.text.includes('举报')))
    assert.equal(state.reports[0].entryId, entryId)
  }
  act(admin, { type: 'resolve', reportId: read(peer).reports[0].id, remove: false })
  assert.deepEqual(read(owner).reports, [])
  const { ticket } = rpc(admin, 'venueCreate', { mode: 'review', label: '前台', hours: 1, limit: 2 })
  const { claim, deviceKey } = rpc(null, 'venueInspect', { ticket })
  const application = rpc(null, 'venueJoin', { claim, deviceKey, name: '访客', kind: '常驻' })
  assert.equal(application.status, 'pending')
  const [pending] = rpc(peer, 'venueList').applications
  rpc(admin, 'venueReview', { id: pending.id, approve: true })
  const visitor = rpc(null, 'venuePoll', { claim, deviceKey })
  assert.equal(visitor.status, 'joined')
  assert.equal(rpc(null, 'venuePoll', { claim, deviceKey }).token, visitor.token)
  act(owner, staff(visitor))
  assert.deepEqual(rpc(null, 'venuePoll', { claim, deviceKey }), { status: 'expired' })
  assert.equal(read(visitor).me.management, 'admin')

  deny(() => act(admin, staff(member)))
  deny(() => act(admin, { type: 'invite', memberId }))
  deny(() => act(admin, { type: 'deviceCode', memberId }))
  deny(() => act(admin, close(admin)))
  deny(() => act(device(admin, true), close(admin)))
  for (const target of [owner, admin, peer]) {
    const memberId = id(target)
    deny(() => act(admin, staff(target, 'member', 1)))
    deny(() => act(admin, { type: 'membership', memberId, active: false }))
    deny(() => act(admin, { type: 'setBadge', memberId, version: 0, badge: null }))
    deny(() => act(owner, { type: 'invite', memberId }))
  }
  assert.ok(act(owner, { type: 'invite', memberId }).invite)
})

test('撤销管理权限释放未完成的反馈，另一名管理员可接手，过期操作无效', (t) => {
  const { owner, join, act, read } = community(t)
  const first = join()
  const next = join()
  act(owner, staff(first))
  act(owner, staff(next))
  const { entryId } = act(join(), {
    type: 'createTopic',
    kind: 'topic',
    topicType: 'feedback',
    category: '邻里互助',
    title: '投影仪',
    body: '投影仪需要检修',
  })
  const claim = { type: 'topicClaim', entryId, version: 0, claimed: true }
  act(first, claim)
  act(owner, staff(first, 'member', 1))
  const entry = () => read(next).entries.find((e) => e.id === entryId)
  assert.equal(entry().engagement?.handlerId, undefined)
  assert.equal(entry().topic.version, 2)
  assert.throws(() => act(next, { ...claim, version: 1 }), { status: 409 })
  act(next, { ...claim, version: 2 })
  assert.equal(entry().engagement.handlerId, id(next))
})

test('升降权同步更新已有网页会话，保留小程序身份限制，撤销旧设备码、扫码授权和媒体签名', (t) => {
  const { sql, owner, join, device, act, enter, read, rpc, write } = community(t)
  const member = join()
  const web = [member, device(member)]
  const phone = device(member, true)
  const mediaId = 'a'.repeat(48)
  const path = '/api/images/' + mediaId
  const media = (user) => {
    const session = sql.get('SELECT rowid,imageKey FROM sessions WHERE hash=?', digest(user.token))
    const image = signImage(session, path)
    const video = signVideo(session, mediaId)
    return [() => mediaSession(sql, image, path), () => mediaSession(sql, video, path, true)]
  }
  const unaffected = media(owner)
  const recovery = act(owner, { type: 'invite', memberId: id(member) }).invite
  const local = write(() => authenticated(sql, bearer(owner), { type: 'invite', memberId: id(member) }))
  for (const [version, level] of [
    [0, 'admin'],
    [1, 'member'],
  ]) {
    const { ticket, secret } = rpc(null, 'pairStart')
    const pending = rpc(null, 'pairStart')
    assert.equal(rpc(phone, 'pairInspect', { ticket: pending.ticket }).status, 'pending')
    assert.equal(rpc(phone, 'pairDecision', { ticket, approve: true }).status, 'approved')
    const { invite } = act(phone, { type: 'deviceCode' })
    const old = web.flatMap(media)
    for (const resolve of old) assert.equal(resolve().userId, id(member))
    act(owner, staff(member, level, version))
    assert.throws(() => rpc(phone, 'pairDecision', { ticket: pending.ticket, approve: true }), {
      status: 410,
    })
    assert.equal(rpc(null, 'pairPoll', pending).status, 'expired')
    for (const resolve of old) deny(resolve)
    for (const resolve of unaffected) assert.equal(resolve().userId, id(owner))
    assert.throws(() => enter({ invite }), { status: 400 })
    assert.throws(() => enter({ invite: recovery }), { status: 400 })
    assert.throws(() => write(() => login(sql, { invite: local.invite })), { status: 400 })
    assert.deepEqual(rpc(null, 'pairPoll', { ticket, secret }), { status: 'expired' })
    for (const user of web) {
      const { me } = read(user)
      assert.equal(me.role, level)
      assert.equal(authorizeSession(sql, bearer(user)).role, level)
      for (const resolve of media(user)) assert.equal(resolve().role, level)
      if (level === 'admin') {
        assert.equal(me.management, 'admin')
        assert.ok(act(user, { type: 'invite' }).invite)
      } else {
        deny(() => act(user, { type: 'invite' }))
        deny(() => rpc(user, 'venueList'))
      }
    }
    assert.deepEqual(read(phone), phone.state)
    assert.equal(phone.state.identityOnly, true)
    assert.deepEqual(Object.keys(phone.state.me).sort(), ['active', 'avatar', 'id', 'name'])
    deny(() => act(phone, { type: 'invite' }))
    deny(() => rpc(phone, 'venueList'))
    assert.equal(device(phone).state.me.role, level)
  }
})

test('旧成员表升级并重复初始化后保留授权和撤销版本，运维恢复码只对应原负责人', (t) => {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE members (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar INTEGER NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('member','admin')), active INTEGER NOT NULL,
      bio TEXT NOT NULL, tags TEXT NOT NULL, offer TEXT NOT NULL, seek TEXT NOT NULL
    );
    INSERT INTO members VALUES ('member','老成员',1,'member',1,'','[]','','');
    INSERT INTO members VALUES ('admin','原负责人',1,'admin',1,'','[]','','');
  `)
  const sql = {
    run: (query, ...args) => db.prepare(query).run(...args),
    get: (query, ...args) => db.prepare(query).get(...args),
    all: (query, ...args) => db.prepare(query).all(...args),
  }
  db.exec(schema)
  db.exec("INSERT INTO settings VALUES(1,'原公告')")
  const owner = login(sql, { demo: 'admin' })
  const member = login(sql, { demo: 'member' })
  assert.equal(owner.state.me.management, 'owner')
  assert.equal(find(owner.state, member).staffVersion, 0)
  authenticated(sql, bearer(owner), staff(member))
  db.exec(schema)
  assert.equal(authenticated(sql, bearer(member)).state.me.management, 'admin')
  assert.equal(sql.get("SELECT role FROM members WHERE id='member'").role, 'member')
  const invite = randomBytes(6).toString('hex').toUpperCase()
  assert.ok(issueAdminRecovery(sql, { hash: digest(invite), expires: Date.now() + 60000 }))
  const recovered = login(sql, { invite }, { shared: true })
  assert.equal(id(recovered), id(owner))
  assert.equal(recovered.state.me.management, 'owner')
  assert.equal(recovered.state.announcement, '原公告')
  authenticated(sql, bearer(recovered), staff(member, 'member', 1))
  db.exec(schema)
  assert.equal(authenticated(sql, bearer(member)).state.me.role, 'member')
  assert.equal(find(authenticated(sql, bearer(recovered)).state, member).staffVersion, 2)
  assert.throws(() => authenticated(sql, bearer(recovered), staff(member)), { status: 409 })
})
