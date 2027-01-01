import assert from 'node:assert/strict'
import { listenLoopback } from './loopback.mjs'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { chatRequest, chatSchema } from '../server/chat.mjs'
import { authenticated, login } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'

const event = (fields = {}) => ({
  kind: 'event',
  category: '运动户外',
  title: '周末散步',
  location: '社区门口',
  startsAt: Date.now() + 7200000,
  deadline: Date.now() + 3600000,
  capacity: 2,
  ...fields,
})
const group = (targetId) => ({ kind: 'event', targetId })
const direct = (targetId) => ({ kind: 'direct', targetId })
const toHost = direct('member')
const toGuest = direct('other')
const denied = [403, 404]
const summary = (state, room) =>
  state.chats.find((row) => row.kind === room.kind && row.targetId === room.targetId)
const entry = (state, id) => state.entries.find((row) => row.id === id)

function bill(state, entryId) {
  const [{ id, status, updatedAt }] = entry(state, entryId).payments
  return { entryId, paymentId: id, expectedStatus: status, expectedUpdatedAt: updatedAt }
}

async function start(t) {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = origin + '/api/'
  async function request(path, token, input, expected = 200) {
    const response = await fetch(base + path, {
      method: input ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(input),
    })
    const result = await response.json()
    assert.ok(
      [expected].flat().includes(response.status),
      `${input?.op || input?.type || path} 预期 ${expected}，收到 ${response.status} ${result.error || ''}`,
    )
    if (!response.ok) assert.deepEqual(Object.keys(result), ['error'])
    else if (input?.type === 'chat') assert.deepEqual(Object.keys(result), ['chat'])
    return result
  }
  async function client(demo) {
    const { token, state: initial } = await request('login', null, { demo })
    const act = (type, fields, expected) => request('action', token, { type, ...fields }, expected)
    const chat = async (room, op, fields, expected) =>
      (await act('chat', { ...room, op, ...fields }, expected)).chat
    return {
      initial,
      act,
      chat,
      state: async () => (await request('state', token)).state,
      logout: () => request('logout', token, {}),
      list: (room, fields, expected) => chat(room, 'list', fields, expected),
      send: (room, body, clientId, expected) => chat(room, 'send', { body, clientId }, expected),
      read: (room, through, expected) => chat(room, 'read', { through }, expected),
    }
  }
  return { host: await client('member'), guest: await client('other'), admin: await client('admin'), client }
}

async function checkDenied(user, room, through, expected = denied) {
  await user.list(room, {}, expected)
  await user.send(room, '无权发言', 'blocked-01', expected)
  await user.read(room, through, expected)
}

test('新旧活动自动建群，未报名者可以公开评论，管理员也不能查看群聊', async (t) => {
  const { host, guest, admin } = await start(t)
  assert.ok(summary(host.initial, group('coffee')))
  assert.deepEqual((await guest.list(group('coffee'))).memberIds.sort(), ['member', 'other', 'qiu', 'susu'])
  await guest.list(group('desk'), {}, 404)
  const { entryId, state } = await host.act('create', event())
  const room = group(entryId)
  assert.ok(summary(state, room))
  assert.deepEqual((await host.list(room)).memberIds, ['member'])
  const { id } = await host.send(room, '仅群内可见的集合点', 'event-msg-1')
  await host.act('join', { entryId })
  assert.deepEqual((await host.list(room)).memberIds, ['member'])
  await host.act('leave', { entryId })
  assert.equal((await host.list(room)).messages[0].id, id)
  for (const outsider of [guest, admin]) {
    const before = await outsider.state()
    assert.equal(summary(before, room), undefined)
    assert.ok(!JSON.stringify(before).includes('仅群内可见'))
    await checkDenied(outsider, room, id)
  }
  await guest.act('comment', { entryId, body: '公开咨询时间' })
  assert.ok(
    (await admin.state()).comments.some((row) => row.entryId === entryId && row.body === '公开咨询时间'),
  )
  const joined = await guest.act('join', { entryId })
  assert.ok(summary(joined.state, room))
  assert.ok(!JSON.stringify(joined.state).includes('仅群内可见'))
  assert.deepEqual((await guest.list(room)).messages, [])
  assert.deepEqual((await guest.list(room)).memberIds.sort(), ['member', 'other'])
  const sent = await guest.send(room, '我会准时到', 'event-msg-2')
  const latest = summary(await host.state(), room)
  assert.equal(latest.lastId, sent.id)
  assert.equal(latest.memberCount, 2)
  assert.equal(latest.preview, '我会准时到')
  assert.ok(latest.unread > 0)
  assert.equal((await host.list(room)).messages.at(-1).senderId, 'other')
  await host.act('cancel', { entryId })
  for (const user of [host, guest]) {
    assert.equal(summary(await user.state(), room), undefined)
    await checkDenied(user, room, sent.id)
  }
})

test('群聊发送首次到达时已退群重报，拒绝旧版本且不生成消息或未读', async (t) => {
  const { host, guest } = await start(t)
  const { entryId } = await host.act('create', event())
  const room = group(entryId)
  await guest.act('join', { entryId })
  const first = await guest.list(room)
  const pending = { joinVersion: first.joinVersion, body: '原定安排', clientId: 'held-in-transit' }
  await guest.act('leave', { entryId })
  const joined = await guest.act('join', { entryId })
  const next = summary(joined.state, room)
  assert.equal(first.since, next.since)
  assert.notEqual(first.joinVersion, next.joinVersion)
  await guest.chat(room, 'send', pending, 409)
  assert.deepEqual((await host.list(room)).messages, [])
  assert.equal(summary(await host.state(), room).unread, 0)
  const current = { ...pending, body: '最新安排', joinVersion: next.joinVersion }
  const sent = await guest.chat(room, 'send', current)
  assert.equal((await guest.chat(room, 'send', current)).id, sent.id)
  assert.equal(summary(await host.state(), room).unread, 1)
})

test('同毫秒退群重入也不能取回旧消息，翻页、已读和重试均受本次入群边界限制', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest } = await start(t)
  const { entryId } = await host.act('create', event())
  const room = group(entryId)
  await guest.act('join', { entryId })
  const { id } = await guest.send(room, '旧群消息', 'last-session')
  const left = await guest.act('leave', { entryId })
  assert.equal(summary(left.state, room), undefined)
  await checkDenied(guest, room, id)
  assert.deepEqual((await host.list(room)).memberIds, ['member'])
  const hidden = await host.send(room, '离群期间消息', 'between-joins')
  const joined = await guest.act('join', { entryId })
  assert.doesNotMatch(JSON.stringify(joined.state), /旧群消息|离群期间消息/)
  await guest.send(room, '旧群消息', 'last-session', 409)
  const latest = await host.send(room, '新消息', 'new-session')
  await guest.read(room, hidden.id)
  assert.equal(summary(await guest.state(), room).unread, 1)
  for (const cursor of [{}, { before: latest.id }, { after: id }]) {
    const page = await guest.list(room, cursor)
    assert.ok(page.messages.every((row) => row.id > hidden.id))
    assert.equal(page.hasMore, false)
  }
  assert.equal((await guest.list(room)).messages.at(-1).body, '新消息')
  assert.ok((await host.list(room)).messages.some((row) => row.id === id))
})

test('收费活动申请退款仍占位，但立即失去群聊权限', async (t) => {
  const { host, guest, admin } = await start(t)
  const { entryId } = await host.act('create', event({ capacity: 1, feeFen: 100, payNote: '线下核对' }))
  const room = group(entryId)
  const signup = { entryId, agreeFeeFen: 100 }
  const joined = await guest.act('join', signup)
  const paid = await host.act('confirmPayment', bill(joined.state, entryId))
  const { id } = await guest.send(room, '已报名', 'paid-guest')
  const pending = await guest.act('requestRefund', bill(paid.state, entryId))
  assert.deepEqual(entry(pending.state, entryId).attendees, ['other'])
  await admin.act('join', signup, 409)
  assert.equal(summary(pending.state, room), undefined)
  assert.deepEqual((await host.list(room)).memberIds, ['member'])
  await checkDenied(guest, room, id)
})

test('待核实转账的成员被停用后恢复资格，仍占位但不能重新进入活动群', async (t) => {
  const { host, guest, admin } = await start(t)
  const { entryId } = await host.act('create', event({ feeFen: 100, payNote: '线下核对' }))
  const room = group(entryId)
  const joined = await guest.act('join', { entryId, agreeFeeFen: 100 })
  await guest.act('reportPayment', bill(joined.state, entryId))
  const { id } = await guest.send(room, '待核实', 'reported-01')
  await admin.act('membership', { memberId: 'other', active: false })
  await admin.act('membership', { memberId: 'other', active: true })
  const restored = await guest.state()
  assert.deepEqual(entry(restored, entryId).attendees, ['other'])
  assert.equal(entry(restored, entryId).payments[0].status, 'reported_exit')
  assert.equal(summary(restored, room), undefined)
  assert.deepEqual((await host.list(room)).memberIds, ['member'])
  await checkDenied(guest, room, id)
})

test('私聊双方共享历史，快照仅含摘要，第三人无法读取或冒充发言', async (t) => {
  const { host, guest, admin, client } = await start(t)
  const first = await host.send(toGuest, '只在两人之间的消息', 'private-01')
  const second = await guest.send(toHost, '私聊回复', 'private-01')
  const history = await host.list(toGuest)
  assert.deepEqual(history.memberIds.sort(), ['member', 'other'])
  assert.deepEqual(history.messages, (await guest.list(toHost)).messages)
  assert.deepEqual(
    history.messages.map(({ id, senderId, body, type }) => [id, senderId, body, type]),
    [
      [first.id, 'member', '只在两人之间的消息', 'text'],
      [second.id, 'other', '私聊回复', 'text'],
    ],
  )
  for (const [state, room] of [
    [await host.state(), toGuest],
    [(await client('other')).initial, toHost],
  ]) {
    const latest = summary(state, room)
    assert.equal(latest.lastId, second.id)
    assert.equal(latest.preview, '私聊回复')
    assert.equal(latest.updatedAt, history.messages.at(-1).createdAt)
    assert.ok(!('messages' in latest))
    assert.ok(!JSON.stringify(state).includes('只在两人之间'))
  }
  assert.doesNotMatch(JSON.stringify(await admin.state()), /只在两人之间|私聊回复/)
  for (const target of [toHost, toGuest]) {
    const page = await admin.list(target, { senderId: 'member' }, [200, ...denied])
    if (page) assert.deepEqual(page.messages, [])
  }
  const forged = await admin.chat(
    toGuest,
    'send',
    { senderId: 'member', body: '伪造发言', clientId: 'spoof-001' },
    [200, 400, 403],
  )
  if (forged) assert.equal((await guest.list(direct('admin'))).messages.at(-1).senderId, 'admin')
  assert.deepEqual((await guest.list(toHost)).messages, history.messages)
  await checkDenied(host, toHost, first.id, [400, ...denied])
})

test('已读只推进到指定的本会话消息，重复、滞后、跨会话和未来序号均不能误清未读', async (t) => {
  const { host, guest, admin } = await start(t)
  const first = await host.send(toGuest, '第一条', 'read-msg-1')
  const second = await host.send(toGuest, '第二条', 'read-msg-2')
  // 序号只在会话内唯一，其他会话既有相同序号，也有尚未出现在本会话的序号。
  await admin.send(toGuest, '另一会话一', 'read-msg-1')
  await admin.send(toGuest, '另一会话二', 'read-msg-2')
  const foreign = await admin.send(toGuest, '另一会话三', 'read-msg-3')
  assert.equal(summary(await host.state(), toGuest).unread, 0)
  await guest.list(toHost)
  const noticesRead = await guest.act('read')
  assert.equal(summary(noticesRead.state, toHost).unread, 2)
  await guest.read(toHost, foreign.id, 400)
  await guest.read(toHost, Number.MAX_SAFE_INTEGER, 400)
  await guest.read(toHost, first.id)
  await guest.read(toHost, first.id)
  assert.equal(summary(await guest.state(), toHost).unread, 1)
  await guest.read(toHost, second.id)
  await guest.read(toHost, first.id)
  const state = await guest.state()
  assert.equal(summary(state, toHost).unread, 0)
  assert.equal(summary(state, direct('admin')).unread, 3)
})

test('消息正文和客户端编号边界，并发重试去重，同编号换正文冲突，跨会话可复用', async (t) => {
  const { host, guest } = await start(t)
  for (const body of ['', '  ', null, 3, '字'.repeat(1001)]) await host.send(toGuest, body, 'test-id-1', 400)
  for (const key of [
    undefined,
    12345678,
    '1234567',
    'a'.repeat(81),
    '1234567中',
    '1234567!',
    '1234 678',
    ' 12345678',
    '12345678 ',
  ]) {
    await host.send(toGuest, '无效编号', key, 400)
  }
  const body = '🌱'.repeat(1000)
  const retry = () => host.send(toGuest, body, 'Aa-0_123')
  const [first, second] = await Promise.all([retry(), retry()])
  assert.ok(Number.isSafeInteger(first.id))
  assert.equal(first.id, second.id)
  await host.send(toGuest, '正文已变更', 'Aa-0_123', 409)
  await host.send(direct('admin'), '另一个会话', 'Aa-0_123')
  await host.send(toGuest, '新消息', 'a'.repeat(80))
  assert.equal((await retry()).id, first.id)
  assert.deepEqual(
    (await guest.list(toHost)).messages.map((row) => row.body),
    [body, '新消息'],
  )
  assert.equal(summary(await guest.state(), toHost).unread, 2)
})

test('按消息编号双向分页，每页 30 条且不遗漏、不重复', async (t) => {
  const { host, guest } = await start(t)
  const ids = []
  for (let i = 0; i < 32; i++) ids.push((await host.send(toGuest, '消息' + i, 'page-msg-' + i)).id)
  assert.ok(ids.every((id, i) => Number.isSafeInteger(id) && (!i || id > ids[i - 1])))
  async function page(cursor, expected, hasMore) {
    const result = await guest.list(toHost, cursor)
    assert.deepEqual(
      result.messages.map((row) => row.id),
      expected,
    )
    assert.equal(result.hasMore, hasMore)
  }
  await page({}, ids.slice(2), true)
  await page({ before: ids[2] }, ids.slice(0, 2), false)
  await page({ after: ids[0] }, ids.slice(1, 31), true)
  await page({ after: ids[30] }, ids.slice(31), false)
  await page({ after: ids[31] }, [], false)
  await guest.list(toHost, { before: ids[2], after: ids[0] }, 400)
  for (const value of [-1, '1', 1.5, null]) {
    await guest.list(toHost, { before: value }, 400)
    await guest.list(toHost, { after: value }, 400)
    await guest.read(toHost, value, 400)
  }
})

test('退出登录的凭证失效，停用成员无法进入会话或接收私聊', async (t) => {
  const { host, guest, admin } = await start(t)
  const { id } = await host.send(toGuest, '停用前的私聊', 'suspend-01')
  await admin.act('membership', { memberId: 'other', active: false })
  assert.deepEqual((await guest.state()).chats, [])
  await checkDenied(guest, toHost, id)
  await checkDenied(host, toGuest, id)
  assert.equal(summary(await host.state(), toGuest), undefined)
  await host.logout()
  await checkDenied(host, direct('admin'), id, 401)
})

test('升级为既有活动补建群，重复初始化保留群消息和已读位置', (t) => {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  const room = group('coffee')
  const auth = 'Bearer ' + login(sql, { demo: 'member' }).token
  const other = 'Bearer ' + login(sql, { demo: 'other' }).token
  const chat = (user, input) =>
    sql.transaction(true, () => chatRequest(sql, user, { ...room, ...input }).chat)
  const migrate = () =>
    sql.transaction(true, () => {
      for (const statement of chatSchema.split(';')) if (statement.trim()) sql.run(statement)
    })
  for (const name of ['chat_audience', 'chat_exchanges', 'chat_readers', 'chat_messages', 'chat_rooms']) {
    sql.run('DROP ' + (name === 'chat_audience' ? 'VIEW ' : 'TABLE ') + name)
  }
  migrate()
  const roster = chat(auth, { op: 'list' }).memberIds.sort()
  assert.ok(roster.includes('other'))
  const { id } = chat(auth, { op: 'send', body: '更新前的活动', clientId: 'migration-1' })
  chat(other, { op: 'read', through: id })
  migrate()
  const history = chat(other, { op: 'list' })
  assert.deepEqual(history.memberIds.sort(), roster)
  assert.equal(history.messages.length, 1)
  assert.equal(history.messages[0].body, '更新前的活动')
  assert.equal(summary(authenticated(sql, other).state, room).unread, 0)
})

test('删除活动级联清理群、消息和已读记录，保留无关私聊', (t) => {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  const { token } = login(sql, { demo: 'member' })
  const act = (input) => sql.transaction(true, () => authenticated(sql, 'Bearer ' + token, input))
  const chat = (input) => sql.transaction(true, () => chatRequest(sql, 'Bearer ' + token, input).chat)
  const { entryId } = act({ type: 'create', ...event() })
  const send = (room) => chat({ op: 'send', ...room, body: '保留测试', clientId: 'delete-01' })
  const sent = send(group(entryId))
  chat({ op: 'read', ...group(entryId), through: sent.id })
  send(toGuest)
  const { id } = sql.get('SELECT id FROM chat_rooms WHERE entryId=?', entryId)
  const rows = () => [
    sql.get('SELECT 1 FROM chat_rooms WHERE id=?', id),
    sql.get('SELECT 1 FROM chat_messages WHERE roomId=?', id),
    sql.get('SELECT 1 FROM chat_readers WHERE roomId=?', id),
  ]
  assert.ok(rows().every(Boolean))
  const { state } = act({ type: 'remove', entryId })
  assert.deepEqual(rows(), [undefined, undefined, undefined])
  assert.equal(summary(state, group(entryId)), undefined)
  assert.equal(summary(state, toGuest).preview, '保留测试')
})

const offered = 'test_only_WX-host'
const accepted = 'test_only_WX-guest'

function noWechat(...results) {
  assert.ok(!JSON.stringify(results).includes('test_only_WX-'), '微信号只能通过显式查看接口返回')
}

async function exchangeStatus({ host, guest, admin }, requestId, status, count) {
  const [sender, recipient] = await Promise.all([host.list(toGuest), guest.list(toHost)])
  const states = await Promise.all([host.state(), guest.state(), admin.state()])
  noWechat(sender, recipient, states)
  assert.ok(!JSON.stringify(states).includes(requestId))
  assert.equal(summary(states[0], toGuest).exchangeVersion, count)
  assert.equal(summary(states[1], toHost).exchangeVersion, count)
  assert.equal(sender.messages.length, count)
  assert.ok(sender.messages.every((row) => row.type === 'system'))
  assert.deepEqual(sender.messages, recipient.messages)
  if (status === 'closed') {
    assert.equal(sender.exchange, undefined)
    assert.equal(recipient.exchange, undefined)
  } else {
    assert.deepEqual(sender.exchange, { requestId, status: status === 'pending' ? 'outgoing' : 'accepted' })
    assert.deepEqual(recipient.exchange, {
      requestId,
      status: status === 'pending' ? 'incoming' : 'accepted',
    })
  }
}

async function requestWechat(host) {
  const sent = await host.chat(toGuest, 'request', { wechat: offered })
  const room = await host.list(toGuest)
  noWechat(sent, room)
  assert.ok(room.exchange.requestId)
  assert.equal(room.messages.at(-1).id, sent.id)
  return room.exchange.requestId
}

async function cannotReveal({ host, guest }, requestId) {
  await host.chat(toGuest, 'reveal', { requestId }, 403)
  await guest.chat(toHost, 'reveal', { requestId }, 403)
}

test('微信交换需双方同意，仅显式查看返回对方号码，群聊和第三人不能操作', async (t) => {
  const users = await start(t)
  const { host, guest, admin, client } = users
  await host.chat(toGuest, 'request', { wechat: '错误格式' }, 400)
  const requestId = await requestWechat(host)
  const reply = { requestId, wechat: accepted }
  await cannotReveal(users, requestId)
  await host.chat(toGuest, 'accept', reply, 403)
  await host.chat(toGuest, 'decline', { requestId }, 403)
  await guest.chat(toHost, 'withdraw', { requestId }, 403)
  await guest.chat(toHost, 'request', { wechat: accepted }, 409)
  await guest.chat(toHost, 'accept', { requestId, wechat: '' }, 400)
  for (const op of ['request', 'accept', 'decline', 'withdraw', 'reveal']) {
    await guest.chat(group('coffee'), op, reply, 403)
  }
  for (const target of [toGuest, toHost]) {
    await admin.send(target, '其他会话', 'unrelated-01')
    for (const op of ['accept', 'decline', 'withdraw']) await admin.chat(target, op, reply, 409)
  }
  await exchangeStatus(users, requestId, 'pending', 1)
  const agree = () => guest.chat(toHost, 'accept', reply, [200, 403])
  const attempts = await Promise.all([agree(), agree()])
  assert.equal(attempts.filter(Boolean).length, 1)
  noWechat(attempts, (await client('member')).initial, (await client('other')).initial)
  await exchangeStatus(users, requestId, 'accepted', 2)
  for (const target of [toGuest, toHost]) await admin.chat(target, 'reveal', { requestId }, 403)
  await guest.chat(toHost, 'reveal', {}, 403)
  assert.deepEqual(await host.chat(toGuest, 'reveal', { requestId }), { wechat: accepted })
  assert.deepEqual(await guest.chat(toHost, 'reveal', { requestId }), { wechat: offered })
  await exchangeStatus(users, requestId, 'accepted', 2)
  noWechat(await guest.chat(toHost, 'withdraw', { requestId }))
  await cannotReveal(users, requestId)
  await exchangeStatus(users, requestId, 'closed', 3)
})

test('拒绝、撤回后旧微信请求不能复用，也不能更改或查看下一次交换', async (t) => {
  const users = await start(t)
  const { host, guest } = users
  const declined = await requestWechat(host)
  noWechat(await guest.chat(toHost, 'decline', { requestId: declined }))
  await cannotReveal(users, declined)
  await exchangeStatus(users, declined, 'closed', 2)
  const withdrawn = await requestWechat(host)
  noWechat(await host.chat(toGuest, 'withdraw', { requestId: withdrawn }))
  await cannotReveal(users, withdrawn)
  await exchangeStatus(users, withdrawn, 'closed', 4)
  const requestId = await requestWechat(host)
  assert.equal(new Set([declined, withdrawn, requestId]).size, 3)
  for (const stale of [declined, withdrawn]) {
    await guest.chat(toHost, 'accept', { requestId: stale, wechat: accepted }, 409)
    await guest.chat(toHost, 'decline', { requestId: stale }, 409)
    await host.chat(toGuest, 'withdraw', { requestId: stale }, 409)
  }
  await exchangeStatus(users, requestId, 'pending', 5)
  noWechat(await guest.chat(toHost, 'accept', { requestId, wechat: accepted }))
  for (const stale of [declined, withdrawn]) await cannotReveal(users, stale)
  await exchangeStatus(users, requestId, 'accepted', 6)
  noWechat(await host.chat(toGuest, 'withdraw', { requestId }))
  await cannotReveal(users, requestId)
  await exchangeStatus(users, requestId, 'closed', 7)
})

test('停用任一方后恢复资格，待同意和已同意的微信交换均失效', async (t) => {
  const users = await start(t)
  const { host, guest, admin } = users
  for (const memberId of ['member', 'other']) {
    const requestId = await requestWechat(host)
    const reply = { requestId, wechat: accepted }
    if (memberId === 'other') {
      noWechat(await guest.chat(toHost, 'accept', reply))
      assert.deepEqual(await guest.chat(toHost, 'reveal', { requestId }), { wechat: offered })
    }
    const disabled = await admin.act('membership', { memberId, active: false })
    noWechat(disabled, await host.state(), await guest.state())
    await cannotReveal(users, requestId)
    noWechat(await admin.act('membership', { memberId, active: true }))
    await cannotReveal(users, requestId)
    await guest.chat(toHost, 'accept', reply, 409)
    await exchangeStatus(users, requestId, 'closed', memberId === 'member' ? 2 : 5)
    assert.equal((await guest.list(toHost)).messages.at(-1).body, '本次微信交换已结束')
  }
})

test('单击通知只读本人的这一条，重复操作幂等，不影响其他通知、聊天和其他账号', async (t) => {
  const { host, guest } = await start(t)
  const { entryId } = await host.act('create', event())
  await guest.act('comment', { entryId, body: '可以带小狗吗？' })
  await guest.send(toHost, '下午见', 'notice-test-01')
  const pending = (await host.state()).notices.filter((n) => !n.read)
  assert.ok(pending.length >= 2)
  const noticeId = pending.find((n) => n.entryId === entryId).id
  await guest.act('readNotice', { noticeId })
  await host.act('readNotice', { noticeId: '' }, 400)
  assert.equal((await host.state()).notices.filter((n) => !n.read).length, pending.length)
  for (let i = 0; i < 2; i++) {
    const { state } = await host.act('readNotice', { noticeId })
    assert.ok(state.notices.find((n) => n.id === noticeId).read)
    assert.equal(state.notices.filter((n) => !n.read).length, pending.length - 1)
    assert.equal(summary(state, toGuest).unread, 1)
  }
  const { state } = await host.act('read')
  assert.ok(state.notices.every((n) => n.read))
  assert.equal(summary(state, toGuest).unread, 1)
})
