import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

const toA = { kind: 'direct', targetId: 'member' }
const toB = { kind: 'direct', targetId: 'other' }
const group = { kind: 'event', targetId: 'coffee' }
const pending = { body: '  门口集合  ', clientId: 'queue-0001', echo: true }

async function setup(t) {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  async function post(path, data, token, status = 200) {
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(data),
    })
    const result = await response.json()
    assert.equal(response.status, status, result.error)
    if (!response.ok) assert.deepEqual(Object.keys(result), ['error'])
    else if (data.type === 'chat') assert.deepEqual(Object.keys(result), ['chat'])
    return result
  }
  async function client(demo) {
    const { token } = await post('login', { demo })
    const act = (type, data, status) => post('action', { type, ...data }, token, status)
    const chat = async (room, op, data, status) => (await act('chat', { ...room, op, ...data }, status)).chat
    return {
      act,
      chat,
      send: (room, data, status) => chat(room, 'send', data, status),
      list: (room, data, status) => chat(room, 'list', { echo: true, ...data }, status),
    }
  }
  return { a: await client('member'), b: await client('other'), admin: await client('admin') }
}

for (const [room, peer] of [
  [toB, toA],
  [group, group],
]) {
  test(room.kind + ' 发送回执使用入库值，重试不变，同编号仅匹配各自发送的消息', async (t) => {
    const { a, b } = await setup(t)
    const now = Date.now()
    t.mock.timers.enable({ apis: ['Date'], now })
    const first = await a.send(room, { ...pending, senderId: 'other', createdAt: 1, id: 99 })
    const row = { id: 1, senderId: 'member', body: '门口集合', createdAt: now, type: 'text' }
    assert.deepEqual(first, { id: 1, message: { ...row, clientId: pending.clientId } })
    t.mock.timers.tick(1000)
    const second = await b.send(peer, { ...pending, body: '收到' })
    const reply = { id: 2, senderId: 'other', body: '收到', createdAt: now + 1000, type: 'text' }
    assert.deepEqual(second, { id: 2, message: { ...reply, clientId: pending.clientId } })
    assert.deepEqual(await a.send(room, pending), first)
    await a.send(room, { ...pending, body: '换个地方' }, 409)
    assert.deepEqual((await a.list(room, { after: 0 })).messages, [first.message, reply])
    assert.deepEqual((await b.list(peer, { before: 3, senderId: 'member' })).messages, [row, second.message])
    for (const echo of [undefined, false, 'true', 1]) {
      assert.deepEqual(await a.send(room, { ...pending, echo }), { id: 1 })
      assert.deepEqual((await a.list(room, { echo })).messages, [row, reply])
    }
  })

  test(room.kind + ' 移除后仅原作者能用客户端编号匹配匿名占位消息', async (t) => {
    const { a, b, admin } = await setup(t)
    const { id, message } = await a.send(room, pending)
    await b.act('reportMessage', { ...peer, messageId: id, reason: '测试举报' })
    const { state } = await admin.act('read')
    const [report] = state.chatReports
    assert.ok(!('clientId' in report))
    await admin.act('resolveChatReport', { reportId: report.id, remove: true })
    const removed = {
      id,
      senderId: '',
      body: '该消息已移除',
      type: 'text',
      createdAt: message.createdAt,
      removed: true,
    }
    const own = { ...removed, clientId: pending.clientId }
    assert.deepEqual((await a.list(room)).messages, [own])
    assert.deepEqual((await b.list(peer)).messages, [removed])
    assert.deepEqual((await a.chat(room, 'list')).messages, [removed])
    await a.send(room, pending, 409)
    assert.deepEqual(await a.send(room, { ...pending, body: removed.body }), { id, message: own })
  })
}

test('私聊旧版发送可由新版重试确认，系统消息始终不带回执或客户端编号', async (t) => {
  const { a, b } = await setup(t)
  assert.deepEqual(await a.send(toB, { ...pending, echo: undefined }), { id: 1 })
  assert.deepEqual(await a.chat(toB, 'request', { wechat: 'wx_demo', echo: true }), { id: 2 })
  const { messages } = await a.list(toB)
  assert.equal(messages[0].clientId, pending.clientId)
  assert.deepEqual(await a.send(toB, pending), { id: 1, message: messages[0] })
  assert.equal(messages[1].type, 'system')
  assert.ok(!('clientId' in messages[1]))
  assert.ok((await b.list(toA)).messages.every((m) => !('clientId' in m)))
  await b.act('blockMember', { memberId: 'member', blocked: true })
  await a.list(toB, { pendingIds: [pending.clientId] }, 403)
  await a.send(toB, pending, 403)
})

test('群聊回执不越过退群、重入和入群版本边界', async (t) => {
  const { b, admin } = await setup(t)
  const entryId = group.targetId
  const { joinVersion } = await b.list(group)
  await b.send(group, { ...pending, joinVersion })
  const pendingIds = [pending.clientId, 'queue-0002']
  assert.deepEqual((await b.list(group, { pendingIds })).matchedIds, [pending.clientId])
  await admin.list(group, { pendingIds }, 403)
  await b.act('leave', { entryId })
  await b.send(group, pending, 403)
  await b.list(group, { pendingIds }, 403)
  await b.act('join', { entryId })
  const page = await b.list(group, { after: 0, pendingIds })
  assert.deepEqual(page.messages, [])
  assert.deepEqual(page.matchedIds, [])
  await b.send(group, pending, 409)
  await b.send(group, { ...pending, clientId: 'queue-0002', joinVersion }, 409)
  await b.send(group, { ...pending, clientId: 'queue-0002', joinVersion: page.joinVersion })
  assert.deepEqual((await b.list(group, { pendingIds })).matchedIds, ['queue-0002'])
})

test('移除且滚出最近 30 条的消息仍可按本人编号对账，不返回页外正文或跨会话匹配', async (t) => {
  const { a, b, admin } = await setup(t)
  const { id } = await a.send(toB, pending)
  await b.act('reportMessage', { ...toA, messageId: id, reason: '测试移除' })
  const { state } = await admin.act('read')
  await admin.act('resolveChatReport', { reportId: state.chatReports[0].id, remove: true })
  await a.send(toB, { ...pending, body: '页外保留的正文', clientId: 'queue-0002' })
  await a.send(group, { ...pending, clientId: 'other-room' })
  for (let i = 0; i < 30; i++) await b.send(toA, { body: '回复', clientId: 'reply-id-' + i })
  const pendingIds = ['reply-id-1', 'other-room', 'missing-id', 'queue-0002', pending.clientId, 'queue-0002']
  const page = await a.list(toB, { pendingIds, senderId: 'other' })
  assert.equal(page.hasMore, true)
  assert.equal(page.messages.length, 30)
  assert.equal(page.messages[0].id, 3)
  assert.deepEqual(page.matchedIds, ['queue-0002', pending.clientId])
  assert.doesNotMatch(JSON.stringify(page), /门口集合|页外保留|reply-id|other-room|missing-id/)
  const empty = await b.list(toA, { pendingIds, after: page.lastId })
  assert.deepEqual(empty.messages, [])
  assert.deepEqual(empty.matchedIds, ['reply-id-1'])
  assert.deepEqual((await a.list(group, { pendingIds })).matchedIds, ['other-room'])
  await a.send(toB, pending, 409)
})

test('仅显式开启回执时校验待确认列表，最多 50 个合法编号，空会话也不例外', async (t) => {
  const { a } = await setup(t)
  const ids = Array.from({ length: 50 }, (_, i) => 'pending-' + i)
  assert.deepEqual((await a.list(toB, { pendingIds: ids })).matchedIds, [])
  assert.ok(!('matchedIds' in (await a.list(toB))))
  for (const pendingIds of [
    null,
    'bad',
    {},
    [1],
    ['1234567'],
    ['a'.repeat(81)],
    ['bad id!!'],
    [...ids, ids[0]],
  ])
    await a.list(toB, { pendingIds }, 400)
  for (const echo of [undefined, false, 'true', 1])
    assert.ok(!('matchedIds' in (await a.list(toB, { pendingIds: 'ignored', echo }))))
  await a.send(toB, { ...pending, clientId: ids.at(-1) })
  assert.deepEqual((await a.list(toB, { pendingIds: ids })).matchedIds, [ids.at(-1)])
  assert.deepEqual((await a.list(toB, { pendingIds: [] })).matchedIds, [])
})
