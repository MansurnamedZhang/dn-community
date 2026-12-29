import test from 'node:test'
import assert from 'node:assert/strict'
import { listenLoopback } from './loopback.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { createServer } from '../server/app.mjs'
import { seedData } from '../server/seed.mjs'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const note = { kind: 'note', category: '日常闲聊', body: '大家好' }
function event() {
  const startsAt = Date.now() + 7200000
  return {
    kind: 'event',
    category: '运动户外',
    title: '一起去散步',
    startsAt,
    deadline: startsAt,
    capacity: 1,
    location: '楼下',
  }
}

async function start(t, options = {}) {
  const server = createServer({ dbPath: ':memory:', ...options })
  const base = await listenLoopback(server)
  async function stop() {
    if (server.listening) await new Promise((resolve) => server.close(resolve))
  }
  t.after(stop)
  async function request(path, token, data, expected = 200, headers = {}) {
    const res = await fetch(base + '/api/' + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    })
    const result = await res.json()
    if (expected) assert.equal(res.status, expected, result.error)
    if (res.status !== 200) assert.match(result.error, /[\u4e00-\u9fff]/)
    return { ...result, status: res.status }
  }
  const login = (input, expected) => request('login', null, input, expected)
  const demo = async (demo) => (await login({ demo })).token
  const state = async (token) => (await request('state', token)).state
  const act = (token, type, args, expected) => request('action', token, { type, ...args }, expected)
  return { base, stop, request, login, demo, state, act }
}

const find = (state, id) => state.entries.find((entry) => entry.id === id)

test('仅识别当前本机微信模拟器的同站请求，不放开普通网页或其他项目', async (t) => {
  const dir = mkdtempSync(resolve(import.meta.dirname, '../server/test-db-'))
  const projectFile = resolve(dir, 'project.config.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { request } = await start(t, { projectFile })
  // Both project IDs are synthetic and distinct. No registered AppID is needed.
  const appid = 'wx' + '0a'.repeat(8)
  const headers = {
    'Sec-Fetch-Site': 'same-site',
    'User-Agent': 'Mozilla/5.0 wechatdevtools/2.02.2612010 MicroMessenger/8.0.5',
    Referer: 'https://servicewechat.com/' + appid + '/devtools/page-frame.html',
  }
  const login = (changes, status) =>
    request('login', null, { demo: 'member' }, status, { ...headers, ...changes })
  await login({}, 403)
  writeFileSync(projectFile, JSON.stringify({ appid }))
  const { token } = await login({}, 200)
  const result = await request('state', token, undefined, 200, headers)
  assert.equal(result.state.me.id, 'member')
  await request('state', null, undefined, 401, headers)
  await login({ Origin: 'http://127.0.0.1:9000' }, 403)
  await login({ 'Sec-Fetch-Site': 'cross-site' }, 403)
  await login({ 'User-Agent': 'Mozilla/5.0' }, 403)
  await login({ Referer: headers.Referer + '.other' }, 403)
  writeFileSync(projectFile, JSON.stringify({ appid: 'wx' + '0b'.repeat(8) }))
  await login({}, 403)
})

test('登录与角色校验，拒绝跨源、无效请求和非公开文件', async (t) => {
  const { base, request, login, demo, act } = await start(t)
  await request('state', null, undefined, 401)
  await request('action', 'a'.repeat(64), { type: 'read' }, 401)
  await login({ demo: 'xiaoyu' }, 400)
  await request('login', null, { demo: 'admin' }, 403, { Origin: 'https://invalid.example' })
  await request('login', null, { demo: 'admin' }, 403, { Origin: 'null' })
  await request('login', null, { demo: 'admin' }, 415, { 'Content-Type': 'text/plain' })
  await request('login', null, { demo: 'member' }, 200, { Origin: base })
  await request('login', null, [], 400)
  await request('login', null, { name: 'x'.repeat(7 * 1024 * 1024) }, 413)
  for (const path of [
    '/server/app.mjs',
    '/%2e%2e%2fpackage.json',
    '/%5C..%5Cserver%5Cdata%5Ccommunity.sqlite',
  ]) {
    assert.equal((await fetch(base + path)).status, 404)
  }
  const member = await demo('member')
  for (const type of ['membership', 'invite', 'announcement', 'resolve']) {
    await act(member, type, { role: 'admin', userId: 'admin' }, 403)
  }
  await act(member, 'remove', { entryId: 'desk' }, 403)
  await act(member, 'removeComment', { commentId: 'c1' }, 403)
  await act(member, 'cancel', { entryId: 'lake' }, 403)
  await act(member, 'removeComment', { entryId: 'workspace' }, 400)
  await act(member, 'invalid', {}, 400)
})

test('管理员生成一次性邀请码，并发注册只成功一次，不接受客户端提权', async (t) => {
  const { demo, act, login, state } = await start(t)
  const admin = await demo('admin')
  const { invite } = await act(admin, 'invite')
  await login({ invite, name: '   ' }, 400)
  const attempts = await Promise.all(
    ['新人甲', '新人乙'].map((name) => login({ invite, name, role: 'admin' }, 0)),
  )
  assert.deepEqual(attempts.map((x) => x.status).sort(), [200, 400])
  const newcomer = attempts.find((x) => x.token)
  assert.equal(newcomer.state.me.role, 'member')
  const updated = await act(newcomer.token, 'profile', {
    name: '  小林  ',
    avatar: 10,
    tags: ['阅读', '摄影'],
    bio: '你好',
    offer: '交流',
    seek: '朋友',
    role: 'admin',
    id: 'admin',
    active: false,
  })
  assert.equal(updated.state.me.name, '小林')
  assert.equal(updated.state.me.role, 'member')
  assert.equal(updated.state.me.active, true)
  assert.deepEqual(
    (await state(admin)).members.find((m) => m.id === newcomer.state.me.id),
    updated.state.me,
  )
  for (const avatar of [11, 21, 31, 40, 1]) {
    const changed = await act(newcomer.token, 'profile', { ...updated.state.me, avatar })
    assert.equal(changed.state.me.avatar, avatar)
    assert.equal((await state(admin)).members.find((m) => m.id === newcomer.state.me.id).avatar, avatar)
  }
  for (const avatar of [0, -1, 1.5, '11', null, 41]) {
    await act(newcomer.token, 'profile', { ...updated.state.me, avatar }, 400)
  }
  assert.equal((await state(newcomer.token)).me.avatar, 1)
  await act(newcomer.token, 'profile', { ...updated.state.me, tags: ['a'.repeat(13)] }, 400)
  await act(admin, 'announcement', { text: '新公告' })
  assert.equal((await state(newcomer.token)).announcement, '新公告')
})

test('重新登录码绑定原账号，重发撤销旧码，并发兑换仅一次且立即作废旧会话', async (t) => {
  const { demo, act, login, request, state } = await start(t)
  const admin = await demo('admin')
  const registration = await act(admin, 'invite')
  await login({ invite: registration.invite }, 400)
  const original = await login({ invite: registration.invite, name: '原成员' })
  const memberId = original.state.me.id
  await act(original.token, 'invite', { memberId }, 403)
  const created = await act(original.token, 'create', note)
  const old = await act(admin, 'invite', { memberId })
  const { invite } = await act(admin, 'invite', { memberId })
  await login({ invite: old.invite }, 400)
  await login({ invite, name: '新成员' }, 400)
  await login({ invite, name: '' }, 400)
  assert.deepEqual(await state(original.token), created.state)
  const attempts = await Promise.all([login({ invite }, 0), login({ invite }, 0)])
  assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 400])
  const restored = attempts.find((result) => result.token)
  assert.notEqual(restored.token, original.token)
  assert.deepEqual(restored.state, created.state)
  await request('state', original.token, undefined, 401)
  await act(original.token, 'remove', { entryId: created.entryId }, 401)
  await act(restored.token, 'remove', { entryId: created.entryId })
  await login({ invite }, 400)
})

test('停用撤销未兑换的重新登录码，恢复资格不会让旧码复活，预置身份不允许签发', async (t) => {
  const { demo, act, login } = await start(t)
  const admin = await demo('admin')
  for (const memberId of ['admin', 'member', 'other', 'xiaoyu']) {
    await act(admin, 'invite', { memberId }, 403)
  }
  await act(admin, 'invite', { memberId: 'missing' }, 404)
  const registration = await act(admin, 'invite')
  const original = await login({ invite: registration.invite, name: '新人' })
  const memberId = original.state.me.id
  const { invite } = await act(admin, 'invite', { memberId })
  await act(admin, 'membership', { memberId, active: false })
  await act(admin, 'invite', { memberId }, 403)
  await login({ invite }, 400)
  await act(admin, 'membership', { memberId, active: true })
  await login({ invite }, 400)
  const fresh = await act(admin, 'invite', { memberId })
  assert.equal((await login({ invite: fresh.invite })).state.me.id, memberId)
})

test('旧版文件库升级保留未使用的邀请码，重新登录码跨重启有效', async (t) => {
  const dir = mkdtempSync(resolve(import.meta.dirname, '../server/test-db-'))
  const dbPath = resolve(dir, 'test.sqlite')
  let first, second
  try {
    const invite = '123456789ABC'
    const db = new DatabaseSync(dbPath)
    try {
      db.exec('CREATE TABLE invites(hash TEXT PRIMARY KEY)')
      db.prepare('INSERT INTO invites VALUES(?)').run(createHash('sha256').update(invite).digest('hex'))
    } finally {
      db.close()
    }
    first = await start(t, { dbPath })
    const original = await first.login({ invite, name: '旧成员' })
    const memberId = original.state.me.id
    const code = await first.act(await first.demo('admin'), 'invite', { memberId })
    await first.stop()
    second = await start(t, { dbPath })
    assert.deepEqual((await second.login({ invite: code.invite })).state.me, original.state.me)
    await second.request('state', original.token, undefined, 401)
  } finally {
    await first?.stop()
    await second?.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('会话到期返回 401，旧凭证不能再执行操作', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const { demo, request, act } = await start(t)
  const member = await demo('member')
  t.mock.timers.setTime(now + 30 * 86400000)
  await request('state', member, undefined, 401)
  await act(member, 'create', note, 401)
  await request('state', await demo('member'))
})

test('并发争抢最后一个名额、重复报名、退出、取消及通知', async (t) => {
  const { demo, act, state } = await start(t)
  const admin = await demo('admin')
  const users = [await demo('member'), await demo('other')]
  const created = await act(admin, 'create', { ...event(), authorId: 'other', attendees: ['member'] })
  const { entryId } = created
  assert.equal(find(created.state, entryId).authorId, 'admin')
  assert.deepEqual(find(created.state, entryId).attendees, [])
  const results = await Promise.all(users.map((user) => act(user, 'join', { entryId }, 0)))
  assert.deepEqual(results.map((x) => x.status).sort(), [200, 409])
  const winner = results.findIndex((x) => x.status === 200)
  assert.match((await act(users[winner], 'join', { entryId }, 409)).error, /已报名/)
  assert.match(results[1 - winner].error, /已满/)
  await act(users[winner], 'leave', { entryId })
  await act(users[winner], 'leave', { entryId }, 409)
  await act(users[1 - winner], 'join', { entryId })
  assert.equal(find(await state(admin), entryId).attendees.length, 1)
  assert.equal((await state(admin)).notices.filter((n) => n.entryId === entryId).length, 3)
  await act(admin, 'cancel', { entryId })
  assert.ok(
    (await state(users[1 - winner])).notices.some((n) => n.entryId === entryId && n.text.includes('取消')),
  )
  await act(users[winner], 'join', { entryId }, 409)
  await act(admin, 'cancel', { entryId }, 409)
})

test('报名截止后仍可退出，开始后禁止退出和取消，不能报名非活动', async (t) => {
  const { demo, act } = await start(t, {
    seed(now) {
      const data = seedData(now)
      find(data, 'coffee').deadline = now
      return data
    },
  })
  const member = await demo('member')
  const admin = await demo('admin')
  await act(member, 'leave', { entryId: 'coffee' })
  assert.match((await act(member, 'join', { entryId: 'coffee' }, 409)).error, /截止/)
  await act(await demo('other'), 'leave', { entryId: 'old' }, 409)
  await act(admin, 'cancel', { entryId: 'old' }, 409)
  await act(member, 'join', { entryId: 'desk' }, 400)
})

test('停用后隐藏数据、释放名额、取消未来活动，保留历史，恢复后不重复报名', async (t) => {
  const { demo, act, state } = await start(t)
  const [member, other, admin] = await Promise.all(['member', 'other', 'admin'].map(demo))
  await act(member, 'join', { entryId: 'indie' })
  await act(admin, 'membership', { memberId: 'admin', active: false }, 403)
  await act(admin, 'membership', { memberId: 'other', active: 'false' }, 400)
  const disabled = await act(admin, 'membership', { memberId: 'other', active: false })
  assert.ok(!find(disabled.state, 'lake').attendees.includes('other'))
  assert.ok(find(disabled.state, 'old').attendees.includes('other'))
  assert.ok(find(disabled.state, 'indie').cancelled)
  assert.ok((await state(member)).notices.some((n) => n.entryId === 'indie' && n.text.includes('取消')))
  const restricted = await state(other)
  assert.equal(restricted.me.active, false)
  for (const key of ['members', 'entries', 'comments', 'notices', 'reports'])
    assert.deepEqual(restricted[key], [])
  assert.equal(restricted.announcement, '')
  assert.deepEqual(await state(await demo('other')), restricted)
  await act(other, 'create', note, 403)
  await act(other, 'profile', { ...restricted.me, active: true }, 403)
  await act(admin, 'membership', { memberId: 'other', active: true })
  const restored = await state(other)
  assert.equal(restored.me.active, true)
  assert.ok(find(restored, 'desk'))
  assert.ok(!find(restored, 'lake').attendees.includes('other'))
  assert.ok(find(restored, 'indie').cancelled)
  await act(other, 'join', { entryId: 'lake' })
})

test('点赞切换、评论及回复关联、消息隔离与已读状态', async (t) => {
  const { demo, act, state } = await start(t)
  const [member, other, admin] = await Promise.all(['member', 'other', 'admin'].map(demo))
  const entryId = 'desk'
  const liked = await act(member, 'like', { entryId })
  assert.ok(find(liked.state, entryId).likes.includes('member'))
  assert.ok(!find((await act(member, 'like', { entryId })).state, entryId).likes.includes('member'))
  const result = await act(member, 'comment', { entryId, body: '感兴趣！' })
  const commentId = result.state.comments.at(-1).id
  await act(other, 'comment', { entryId: 'lake', replyTo: commentId, body: '谢谢' }, 404)
  await act(other, 'comment', { entryId, replyTo: commentId, body: '谢谢' })
  assert.ok((await state(member)).notices.some((n) => !n.read && n.text.includes('谢谢')))
  assert.ok((await act(member, 'read')).state.notices.every((n) => n.read))
  assert.equal((await state(other)).notices.filter((n) => !n.read && !('userId' in n)).length, 2)
  assert.deepEqual((await state(admin)).notices, [])
  await act(other, 'removeComment', { commentId }, 403)
  const deleted = await act(member, 'removeComment', { commentId })
  assert.equal(deleted.state.comments.at(-1).replyTo, 'deleted')
  assert.ok(!deleted.state.comments.some((comment) => comment.id === 'deleted'))
  assert.ok(!deleted.state.comments.some((comment) => 'parentRemoved' in comment))
})

test('删除评论及帖子时，所有受影响的举报人各获一次通知，原帖消息保留移除标记', async (t) => {
  const { demo, act, state } = await start(t)
  const [admin, member, other] = await Promise.all(['admin', 'member', 'other'].map(demo))
  const entryId = 'desk'
  const report = (token, commentId) => act(token, 'report', { entryId, commentId, reason: '不相关' })
  const resolved = async (token) => (await state(token)).notices.filter((n) => n.text.includes('举报已处理'))
  const { state: commented } = await act(other, 'comment', { entryId, body: '即将删除的评论' })
  const commentId = commented.comments.at(-1).id
  await report(member, commentId)
  await report(admin, commentId)
  await report(member, 'c1')
  await report(member, 'c2')
  await report(member)
  await report(admin, 'c1')
  await act(other, 'removeComment', { commentId })
  assert.equal((await state(admin)).reports.length, 4)
  for (const token of [member, admin]) {
    const notices = await resolved(token)
    assert.equal(notices.length, 1)
    assert.equal(notices[0].entryId, entryId)
    assert.ok(!notices[0].removed)
  }
  const reportId = (await state(admin)).reports.find((item) => !item.commentId).id
  await act(admin, 'resolve', { reportId, remove: true })
  assert.deepEqual((await state(admin)).reports, [])
  for (const token of [member, admin]) {
    const notices = await resolved(token)
    assert.equal(notices.length, 2)
    assert.ok(notices.every((n) => n.removed === true && !n.entryId))
  }
  assert.ok((await state(other)).notices.some((n) => n.text.includes('管理员已移除') && n.removed))
  assert.ok((await state(member)).notices.some((n) => n.entryId === 'coffee' && !n.removed))
})

test('发帖人自行删帖也会通知举报人，相关历史消息不再指向失效帖子', async (t) => {
  const { demo, act, state } = await start(t)
  const [member, other] = await Promise.all(['member', 'other'].map(demo))
  await act(member, 'report', { entryId: 'desk', reason: '内容无关' })
  await act(other, 'remove', { entryId: 'desk' })
  assert.equal(
    (await state(member)).notices.filter((n) => n.text.includes('举报已处理') && n.removed).length,
    1,
  )
  await act(member, 'remove', { entryId: 'old' })
  const before = (await state(member)).notices.find((n) => n.id === 'n2')
  assert.equal(before.removed, true)
  assert.equal(before.entryId, undefined)
  assert.equal(before.read, true)
})

test('举报仅管理员可见，可保留内容、删除被举报评论或删除整帖', async (t) => {
  const { demo, act, state } = await start(t)
  const admin = await demo('admin')
  const member = await demo('member')
  const entryId = 'desk'
  const reason = '无关内容'
  await act(member, 'report', { entryId, commentId: 'c4', reason }, 404)
  const reported = await act(member, 'report', { entryId, reason })
  assert.deepEqual(reported.state.reports, [])
  await act(member, 'report', { entryId, reason }, 409)
  const report = (await state(admin)).reports[0]
  assert.equal(report.reporterId, 'member')
  assert.equal(report.reason, reason)
  const kept = await act(admin, 'resolve', { reportId: report.id, remove: false })
  assert.ok(find(kept.state, entryId))
  assert.deepEqual(kept.state.reports, [])
  for (const commentId of ['c2', undefined]) {
    await act(member, 'report', { entryId, commentId, reason })
    const reportId = (await state(admin)).reports[0].id
    const removed = await act(admin, 'resolve', { reportId, remove: true })
    assert.deepEqual(removed.state.reports, [])
    assert.ok(!removed.state.comments.some((c) => c.id === 'c2'))
    assert.equal(Boolean(find(removed.state, entryId)), Boolean(commentId))
    await act(admin, 'resolve', { reportId, remove: true }, 404)
  }
  assert.ok(!(await state(member)).comments.some((c) => c.entryId === entryId))
})

test('服务端校验内容、日期和图片大小及文件签名', async (t) => {
  const { demo, act, state } = await start(t)
  const member = await demo('member')
  const before = await state(member)
  const valid = event()
  for (const invalid of [
    { ...note, category: '未分类' },
    { ...note, body: '   ' },
    { ...note, body: 'a'.repeat(2001) },
    { ...note, kind: 'topic' },
    { ...note, kind: 'topic', title: 'a'.repeat(61) },
    { ...valid, capacity: 0 },
    { ...valid, capacity: 1.1 },
    { ...valid, capacity: 501 },
    { ...valid, location: ' ' },
    { ...valid, deadline: valid.startsAt + 1 },
    { ...valid, deadline: Date.now() },
    { ...note, images: [png, png, png, png] },
    { ...note, images: ['https://invalid.example/a.png'] },
    { ...note, images: [png.replace('png', 'jpeg')] },
    { ...note, images: ['data:image/png;base64,AAAA'] },
  ])
    await act(member, 'create', invalid, 400)
  const big = 'data:image/jpeg;base64,' + Buffer.alloc(1.5 * 1024 * 1024).toString('base64')
  await act(member, 'create', { ...note, images: [big] }, 413)
  assert.deepEqual(await state(member), before)
  await act(member, 'create', { ...note, kind: 'topic', title: '讨论', images: [png, png, png] })
})

test('图片地址按资源与会话签名，停用、恢复、重新登录、退出和过期均不可复用旧地址', async (t) => {
  const now = Date.now()
  t.mock.timers.enable({ apis: ['Date'], now })
  const { base, demo, act, state, request, login } = await start(t)
  const admin = await demo('admin')
  const { invite } = await act(admin, 'invite')
  const { token, state: initial } = await login({ invite, name: '图文成员' })
  const memberId = initial.me.id
  const result = await act(token, 'create', { ...note, images: [png, png] })
  const urls = (snapshot) => find(snapshot, result.entryId).images
  const [first, second] = urls(result.state)
  const [path, query] = first.split('?')
  const [adminUrl] = urls(await state(admin))
  const status = async (src) => (await fetch(base + src, { method: 'HEAD' })).status
  assert.equal(await status(first), 200)
  assert.equal(await status(second), 200)
  assert.equal(await status(path), 403)
  assert.equal(await status(second.split('?')[0] + '?' + query), 403)
  assert.notEqual(adminUrl, first)
  assert.ok(!first.includes(token))
  assert.ok(!first.includes(createHash('sha256').update(token).digest('hex')))
  await act(admin, 'membership', { memberId, active: false })
  assert.equal(await status(first), 403)
  assert.equal(await status(adminUrl), 200)
  await act(admin, 'membership', { memberId, active: true })
  const [restored] = urls(await state(token))
  assert.equal(await status(first), 403)
  assert.equal(await status(restored), 200)
  const recovery = await act(admin, 'invite', { memberId })
  const current = await login({ invite: recovery.invite })
  assert.equal(await status(restored), 403)
  const [newUrl] = urls(current.state)
  assert.equal(await status(newUrl), 200)
  await request('logout', current.token, {}, 403, { Origin: 'https://invalid.example' })
  assert.equal((await request('logout', current.token, {})).ok, true)
  await request('state', current.token, undefined, 401)
  await request('logout', current.token, {}, 401)
  assert.equal(await status(newUrl), 403)
  assert.equal(await status(adminUrl), 200)
  t.mock.timers.setTime(now + 30 * 86400000)
  assert.equal(await status(adminUrl), 403)
})

test('无请求体注销也仅撤销当前会话', async (t) => {
  const { demo, request, state, base } = await start(t)
  const first = await demo('member')
  const second = await demo('member')
  const response = await fetch(base + '/api/logout', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + first },
  })
  assert.deepEqual(await response.json(), { ok: true })
  await request('state', first, undefined, 401)
  assert.equal((await state(second)).me.id, 'member')
})

test('临时文件库重启后可恢复会话、内容、图片与邀请码，删帖同时删除图片', async (t) => {
  const dir = mkdtempSync(resolve(import.meta.dirname, '../server/test-db-'))
  const dbPath = resolve(dir, 'test.sqlite')
  let first, second
  try {
    first = await start(t, { dbPath })
    const token = await first.demo('member')
    const { invite } = await first.act(await first.demo('admin'), 'invite')
    const { entryId, state } = await first.act(token, 'create', { ...note, images: [png] })
    const [src] = find(state, entryId).images
    assert.match(src, /^\/api\/images\/[a-f0-9]+\?access=\d+\.[a-f0-9]{64}$/)
    await first.stop()

    second = await start(t, { dbPath, seed: () => assert.fail('重启不应覆盖已有数据') })
    assert.deepEqual(await second.state(token), state)
    const image = await fetch(second.base + src)
    assert.equal(image.headers.get('Content-Type'), 'image/png')
    assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), png.split(',')[1])
    await second.login({ invite, name: '新人' })
    await second.act(token, 'remove', { entryId })
    assert.equal((await fetch(second.base + src)).status, 404)
  } finally {
    await first?.stop()
    await second?.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('话题结论追加成链，当前结论取最新一条，演变历史按时间保序', async (t) => {
  const { demo, act, state } = await start(t)
  const other = await demo('other')
  await act(other, 'conclusion', { entryId: 'desk', text: '先约五位真实用户聊聊再推广' })
  const first = await state(other)
  const topic = find(first, 'desk')
  assert.equal(topic.conclusion.text, '先约五位真实用户聊聊再推广')
  assert.equal(topic.conclusionCount, 1)
  assert.equal(first.conclusions.length, 1)
  const [record] = first.conclusions
  assert.equal(record.topicId, 'desk')
  assert.equal(record.authorId, 'other')
  assert.equal(record.text, '先约五位真实用户聊聊再推广')
  assert.equal(typeof record.id, 'string')
  assert.ok(record.createdAt > 0)
  await act(other, 'conclusion', { entryId: 'desk', text: '试运行两周后复盘转化数据' })
  const second = await state(other)
  assert.deepEqual(
    second.conclusions.map((item) => item.text),
    ['先约五位真实用户聊聊再推广', '试运行两周后复盘转化数据'],
  )
  assert.equal(find(second, 'desk').conclusion.text, '试运行两周后复盘转化数据')
  assert.equal(find(second, 'desk').conclusionCount, 2)
})

test('管理员可管理任意话题的结论，非作者成员无权操作', async (t) => {
  const { demo, act, state } = await start(t)
  const admin = await demo('admin')
  const member = await demo('member')
  const saved = await act(admin, 'conclusion', { entryId: 'desk', text: '已汇总进资源清单，供后续参考' })
  const topic = find(saved.state, 'desk')
  assert.equal(topic.conclusion.text, '已汇总进资源清单，供后续参考')
  assert.equal(topic.conclusion.authorId, 'admin')
  assert.match((await act(member, 'conclusion', { entryId: 'desk', text: '蹭一条结论' }, 403)).error, /无权/)
  assert.equal(find(await state(member), 'desk').conclusion.text, '已汇总进资源清单，供后续参考')
})

test('只有话题可以设置结论', async (t) => {
  const { demo, act } = await start(t)
  const member = await demo('member')
  for (const entryId of ['lake', 'beans']) {
    assert.match((await act(member, 'conclusion', { entryId, text: '记录一下' }, 400)).error, /只有话题/)
  }
})

test('结论的入参校验，边界长度与空白处理', async (t) => {
  const { demo, act, state } = await start(t)
  const member = await demo('member')
  const { entryId } = await act(member, 'create', { ...note, kind: 'topic', title: '共读书架启动' })
  const conclusion = (text, expected) => act(member, 'conclusion', { entryId, text }, expected)
  assert.match((await conclusion('', 400)).error, /请填写结论/)
  assert.match((await conclusion('   ', 400)).error, /请填写结论/)
  assert.match((await conclusion('甲'.repeat(301), 400)).error, /最多 300 个字/)
  assert.match((await conclusion('结论里混入\0字符', 400)).error, /格式不正确/)
  const padded = await conclusion('  先从小范围试点开始  ')
  assert.equal(find(padded.state, entryId).conclusion.text, '先从小范围试点开始')
  await conclusion('乙'.repeat(300))
  const current = await state(member)
  assert.equal(find(current, entryId).conclusionCount, 2)
  assert.equal(find(current, entryId).conclusion.text, '乙'.repeat(300))
})

test('删除话题时结论记录随外键级联清理', async (t) => {
  const { demo, act, state } = await start(t)
  const member = await demo('member')
  const { entryId } = await act(member, 'create', { ...note, kind: 'topic', title: '周末拼桌' })
  await act(member, 'conclusion', { entryId, text: '定在周六下午两点' })
  assert.equal(find(await state(member), entryId).conclusionCount, 1)
  await act(member, 'remove', { entryId })
  const after = await state(member)
  assert.ok(!after.conclusions.some((item) => item.topicId === entryId))
  assert.ok(!find(after, entryId))
})
