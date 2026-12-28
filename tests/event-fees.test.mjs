import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { bootstrap } from '../server/access.mjs'
import { authenticated, login } from '../server/community.mjs'
import { executeAgent } from '../server/agent.mjs'
import { manageAgentKeys } from '../server/agent-keys.mjs'
import { ApiError } from '../server/input.mjs'
import { formatYuan, parseFen, priceLabel } from '../src/lib/money.ts'

const feeFen = 1234
const payNote = '虚构收款说明-仅报名后可见'
const event = (fields = {}) => ({
  kind: 'event',
  category: '兴趣生活',
  title: '周末手作',
  location: '示例工坊',
  startsAt: Date.now() + 86400000,
  deadline: Date.now() + 3600000,
  capacity: 2,
  feeFen,
  payNote,
  ...fields,
})
const find = (state, id) => state.entries.find((item) => item.id === id)
const signup = (entryId) => ({ entryId, agreeFeeFen: feeFen })
const payment = (entryId, paymentId, expectedStatus = 'pending') => ({ entryId, paymentId, expectedStatus })
const paymentActions = new Set([
  'leave',
  'reportPayment',
  'resetPayment',
  'confirmPayment',
  'requestRefund',
  'confirmRefund',
])

async function start(t) {
  const server = createServer({ dbPath: ':memory:' })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port + '/api/'
  async function request(path, token, input, expected = 200) {
    const response = await fetch(base + path, {
      method: input ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(input),
    })
    const result = await response.json()
    if (expected) assert.equal(response.status, expected, result.error || input?.type)
    return { ...result, status: response.status }
  }
  async function client(demo) {
    const { token } = await request('login', null, { demo })
    const state = async () => (await request('state', token)).state
    async function act(type, fields, expected) {
      const data = { type, ...fields }
      // 模拟页面从当前可见记录带上版本。显式传入旧值或 undefined 可测试过期或缺失版本。
      if (paymentActions.has(type) && data.paymentId && !Object.hasOwn(data, 'expectedUpdatedAt')) {
        const entry = find(await state(), data.entryId)
        const bill = entry?.payments?.find((row) => row.id === data.paymentId)
        data.expectedUpdatedAt = bill?.updatedAt ?? 0
      }
      return request('action', token, data, expected)
    }
    return {
      id: demo,
      state,
      act,
      read: async (id) => find(await state(), id),
      create: async (fields) => (await act('create', event(fields))).entryId,
      join: async (id) => {
        const entry = find((await act('join', signup(id))).state, id)
        const bill = entry.payments.find((item) => item.memberId === demo && item.status === 'pending')
        assert.ok(bill?.id)
        return bill.id
      },
    }
  }
  return { host: await client('member'), guest: await client('other'), admin: await client('admin') }
}

test('金额以整数分精确往返，拒绝多余小数位、科学记数法和超限金额', () => {
  for (const [value, fen] of [
    ['0', 0],
    ['0.01', 1],
    ['0.29', 29],
    [' 1.2 ', 120],
    ['999999.99', 99999999],
  ]) {
    assert.equal(parseFen(value), fen)
    assert.equal(parseFen(formatYuan(fen)), fen)
  }
  for (const value of ['', ' ', '1.', '.01', '-1', '+1', '1.001', '1e3', '1,000', 'NaN', '1000000']) {
    assert.equal(parseFen(value), null, value)
  }
  assert.equal(priceLabel(null), '面议')
  assert.equal(priceLabel(0), '免费')
  assert.equal(priceLabel(101), '¥1.01')
})

test('费用和收款说明必须同时有效，失败不留条目，免费活动兼容旧版报名和退出', async (t) => {
  const { host, guest } = await start(t)
  const before = await host.state()
  for (const invalid of [
    ...[undefined, 0, -1, 0.1, '1234', true, null, 100000000].map((feeFen) => ({ feeFen })),
    ...[undefined, '', ' ', 123, '字'.repeat(201)].map((payNote) => ({ payNote })),
    ...['note', 'topic'].map((kind) => ({ kind, body: '普通内容' })),
  ])
    await host.act('create', event(invalid), 400)
  assert.deepEqual((await host.state()).entries, before.entries)
  for (const amount of [1, 99999999]) {
    const entryId = await host.create({ feeFen: amount, payNote: '字'.repeat(200) })
    assert.equal((await guest.read(entryId)).feeFen, amount)
  }
  for (const amount of [undefined, 0]) {
    const entryId = await host.create({ feeFen: amount, payNote: undefined })
    await guest.act('join', signup(entryId), 409)
    await guest.act('join', { entryId })
    const entry = await guest.read(entryId)
    assert.deepEqual(entry.attendees, [guest.id])
    assert.equal(entry.feeFen ?? 0, 0)
    assert.ok(!entry.payments && !entry.payNote)
    await guest.act('leave', { entryId })
    assert.deepEqual((await host.read(entryId)).attendees, [])
  }
})

test('报名必须明确确认本次费用，并发争抢最后一个名额只产生一条待付款记录', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  for (const agreeFeeFen of [undefined, 0, true, String(feeFen), feeFen - 1, feeFen + 1]) {
    const result = await guest.act('join', { entryId, agreeFeeFen }, 409)
    assert.ok(result.error.includes(priceLabel(feeFen)))
    assert.ok(!result.error.includes(payNote))
  }
  assert.deepEqual((await host.read(entryId)).payments, [])
  const contenders = [guest, admin]
  const outcomes = await Promise.all(contenders.map((client) => client.act('join', signup(entryId), 0)))
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409])
  const winner = contenders[outcomes.findIndex((r) => r.status === 200)]
  const entry = await host.read(entryId)
  assert.deepEqual(entry.attendees, [winner.id])
  assert.equal(entry.payments.length, 1)
  const [bill] = entry.payments
  assert.equal(bill.memberId, winner.id)
  assert.equal(bill.status, 'pending')
  await winner.act('leave', { entryId }, 409)
  await winner.act('leave', { entryId, paymentId: bill.id })
  assert.deepEqual((await host.read(entryId)).payments, [])
  assert.ok(!JSON.stringify(await winner.state()).includes(payNote))
  const current = await winner.join(entryId)
  assert.notEqual(current, bill.id)
  await winner.act('leave', { entryId, paymentId: bill.id }, 409)
  await host.act('confirmPayment', payment(entryId, bill.id), 404)
  assert.equal((await host.read(entryId)).payments[0].id, current)
})

test('只有本人可标记转账，只有发起人能退回核实或确认收款，管理员无额外查款权限', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const id = await guest.join(entryId)
  assert.equal((await guest.read(entryId)).payNote, payNote)
  assert.equal((await host.read(entryId)).payNote, payNote)
  const outsider = await admin.state()
  assert.equal(find(outsider, entryId).payments, undefined)
  for (const secret of [payNote, id]) assert.ok(!JSON.stringify(outsider).includes(secret))
  const second = await admin.join(entryId)
  assert.deepEqual(
    (await admin.read(entryId)).payments.map((row) => row.id),
    [second],
  )
  assert.deepEqual(
    (await guest.read(entryId)).payments.map((row) => row.id),
    [id],
  )
  assert.equal((await host.read(entryId)).payments.length, 2)
  const pending = payment(entryId, id)
  const reported = payment(entryId, id, 'reported')
  for (const other of [admin, host]) await other.act('reportPayment', pending, 403)
  await guest.act('reportPayment', pending)
  await guest.act('reportPayment', pending, 409)
  await guest.act('leave', pending, 409)
  await host.act('confirmPayment', pending, 409)
  const notices = (await host.state()).notices.filter((n) => n.entryId === entryId && n.text.includes('核实'))
  assert.equal(notices.length, 1)
  assert.ok(notices[0].text.includes(priceLabel(feeFen)))
  for (const other of [admin, guest]) {
    await other.act('resetPayment', reported, 403)
    await other.act('confirmPayment', reported, 403)
  }
  await host.act('resetPayment', reported)
  assert.equal((await guest.read(entryId)).payments[0].status, 'pending')
  assert.ok((await guest.state()).notices.some((n) => n.entryId === entryId && n.text.includes('核对')))
  await guest.act('reportPayment', pending)
  await host.act('confirmPayment', reported)
  assert.equal((await guest.read(entryId)).payments[0].status, 'paid')
  assert.equal((await admin.read(entryId)).payments[0].status, 'pending')
})

test('同一毫秒内退回再标记转账，旧确认和旧退出即使状态相同也不能生效', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  const version = async (status) => {
    const [bill] = (await guest.read(entryId)).payments
    assert.equal(bill.id, id)
    assert.equal(bill.status, status)
    return { ...payment(entryId, id, status), expectedUpdatedAt: bill.updatedAt }
  }
  const initial = await version('pending')
  for (const action of ['leave', 'reportPayment']) {
    await guest.act(action, { ...initial, expectedUpdatedAt: undefined }, 409)
  }
  await guest.act('reportPayment', initial)
  const first = await version('reported')
  await host.act('resetPayment', first)
  const next = await version('pending')
  assert.ok(next.expectedUpdatedAt > initial.expectedUpdatedAt)
  await guest.act('leave', initial, 409)
  await guest.act('reportPayment', initial, 409)
  await guest.act('reportPayment', next)
  const latest = await version('reported')
  assert.ok(latest.expectedUpdatedAt > first.expectedUpdatedAt)
  const before = await guest.state()
  await host.act('confirmPayment', first, 409)
  await host.act('resetPayment', first, 409)
  assert.deepEqual((await guest.state()).notices, before.notices)
  assert.deepEqual(await version('reported'), latest)
  await host.act('confirmPayment', latest)
  const paid = await version('paid')
  await guest.act('requestRefund', { ...paid, expectedUpdatedAt: latest.expectedUpdatedAt }, 409)
  await guest.act('requestRefund', paid)
  const refund = await version('refund_requested')
  await host.act('confirmRefund', { ...refund, expectedUpdatedAt: paid.expectedUpdatedAt }, 409)
  assert.deepEqual((await host.read(entryId)).attendees, [guest.id])
  await host.act('confirmRefund', refund)
  assert.deepEqual((await host.read(entryId)).attendees, [])
})

test('申请退出保留已付名额，退款确认后可重新报名，旧记录不能改变新报名', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  await host.act('confirmPayment', payment(entryId, id))
  const paid = payment(entryId, id, 'paid')
  await guest.act('leave', paid, 409)
  await admin.act('requestRefund', paid, 403)
  await host.act('requestRefund', paid, 403)
  await host.act('confirmRefund', paid, 409)
  await host.act('remove', { entryId }, 409)
  await guest.act('requestRefund', paid)
  const requested = payment(entryId, id, 'refund_requested')
  assert.deepEqual((await host.read(entryId)).attendees, [guest.id])
  await admin.act('join', signup(entryId), 409)
  await guest.act('leave', requested, 409)
  await guest.act('confirmRefund', requested, 403)
  await admin.act('confirmRefund', requested, 403)
  await host.act('confirmRefund', requested)
  const refunded = await guest.read(entryId)
  assert.deepEqual(refunded.attendees, [])
  assert.equal(refunded.payments[0].status, 'refunded')
  assert.equal(refunded.payNote, undefined)
  const fresh = await guest.join(entryId)
  assert.notEqual(fresh, id)
  await host.act('confirmRefund', requested, 409)
  await host.act('confirmRefund', payment(entryId, id, 'refunded'), 409)
  await guest.act('leave', payment(entryId, id), 409)
  await guest.act('reportPayment', payment(entryId, id), 409)
  const current = await guest.read(entryId)
  assert.deepEqual(current.attendees, [guest.id])
  assert.deepEqual(
    current.payments.map((row) => [row.id, row.status]),
    [[fresh, 'pending']],
  )
})

test('取消后已收款转待退款，已报转账仍需核实，直接删除和举报移除均须等结清', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 3 })
  const reported = await guest.join(entryId)
  await guest.act('reportPayment', payment(entryId, reported))
  await admin.act('remove', { entryId }, 409)
  const paid = await admin.join(entryId)
  await host.act('confirmPayment', payment(entryId, paid))
  const pending = await host.join(entryId)
  await guest.act('report', { entryId, reason: '示例举报' })
  const reportId = (await admin.state()).reports.find((r) => r.entryId === entryId).id
  await admin.act('resolve', { reportId, remove: true }, 409)
  await admin.act('cancel', { entryId })
  const cancelled = await host.read(entryId)
  assert.equal(cancelled.cancelled, true)
  assert.deepEqual(cancelled.attendees, [guest.id, admin.id])
  assert.deepEqual(Object.fromEntries(cancelled.payments.map((p) => [p.id, p.status])), {
    [reported]: 'reported_exit',
    [paid]: 'refund_requested',
  })
  await host.act('confirmPayment', payment(entryId, pending), 404)
  await host.act('confirmRefund', payment(entryId, paid, 'refund_requested'))
  assert.deepEqual((await host.read(entryId)).attendees, [guest.id])
  await host.act('remove', { entryId }, 409)
  await host.act('confirmPayment', payment(entryId, reported, 'reported'), 409)
  await host.act('confirmPayment', payment(entryId, reported, 'reported_exit'))
  assert.equal((await guest.read(entryId)).payments[0].status, 'refund_requested')
  assert.deepEqual((await host.read(entryId)).attendees, [guest.id])
  await admin.act('resolve', { reportId, remove: true }, 409)
  await host.act('confirmRefund', payment(entryId, reported, 'refund_requested'))
  assert.deepEqual((await host.read(entryId)).attendees, [])
  await admin.act('resolve', { reportId, remove: true })
  assert.equal(await guest.read(entryId), undefined)
})

test('停用只释放未付款名额，已收款和已申请退款者在停用及恢复后都须等退款确认', async (t) => {
  const { host, guest, admin } = await start(t)
  const first = await host.create()
  const second = await host.create({ capacity: 1 })
  const third = await host.create()
  const paid = await guest.join(first)
  const requested = await guest.join(second)
  await guest.join(third)
  const unaffected = await admin.join(first)
  await host.act('confirmPayment', payment(first, paid))
  await host.act('confirmPayment', payment(second, requested))
  await guest.act('requestRefund', payment(second, requested, 'paid'))
  await admin.act('membership', { memberId: guest.id, active: false })
  assert.deepEqual((await guest.state()).entries, [])
  await guest.act('join', signup(first), 403)
  async function checkSeats() {
    const entry = await host.read(first)
    assert.deepEqual(entry.attendees, [guest.id, admin.id])
    assert.deepEqual(Object.fromEntries(entry.payments.map((p) => [p.id, p.status])), {
      [paid]: 'refund_requested',
      [unaffected]: 'pending',
    })
    const exiting = await host.read(second)
    assert.deepEqual(exiting.attendees, [guest.id])
    assert.equal(exiting.payments[0].status, 'refund_requested')
    for (const entryId of [first, second]) {
      await host.act('join', signup(entryId), 409)
      await host.act('remove', { entryId }, 409)
    }
  }
  await checkSeats()
  assert.deepEqual((await host.read(third)).attendees, [])
  assert.deepEqual((await host.read(third)).payments, [])
  await admin.act('membership', { memberId: guest.id, active: true })
  await checkSeats()
  await guest.act('leave', payment(second, requested, 'refund_requested'), 409)
  await host.act('confirmRefund', payment(first, paid, 'refund_requested'))
  assert.deepEqual((await host.read(first)).attendees, [admin.id])
  await host.act('confirmRefund', payment(second, requested, 'refund_requested'))
  assert.deepEqual((await host.read(second)).attendees, [])
  assert.notEqual(await guest.join(first), paid)
  assert.notEqual(await guest.join(second), requested)
})

test('停用时已报转账继续占位，未收到可直接释放，确认收到后仍须等退款', async (t) => {
  const { host, guest, admin } = await start(t)
  const first = await host.create({ capacity: 1 })
  const second = await host.create({ capacity: 1 })
  const rejected = await guest.join(first)
  const received = await guest.join(second)
  await guest.act('reportPayment', payment(first, rejected))
  await guest.act('reportPayment', payment(second, received))
  await admin.act('membership', { memberId: guest.id, active: false })
  for (const entryId of [first, second]) {
    const entry = await host.read(entryId)
    assert.deepEqual(entry.attendees, [guest.id])
    assert.equal(entry.payments[0].status, 'reported_exit')
    await admin.act('join', signup(entryId), 409)
    await host.act('remove', { entryId }, 409)
  }
  await host.act('resetPayment', payment(first, rejected, 'reported_exit'))
  assert.deepEqual((await host.read(first)).payments, [])
  assert.deepEqual((await host.read(first)).attendees, [])
  await admin.join(first)
  await admin.act('membership', { memberId: guest.id, active: true })
  assert.deepEqual((await host.read(first)).attendees, [admin.id])
  assert.equal((await guest.read(second)).payments[0].status, 'reported_exit')
  await guest.act('join', signup(second), 409)
  await guest.act('leave', payment(second, received, 'reported_exit'), 409)
  await host.act('confirmPayment', payment(second, received, 'reported_exit'))
  assert.equal((await guest.read(second)).payments[0].status, 'refund_requested')
  assert.deepEqual((await host.read(second)).attendees, [guest.id])
  await admin.act('join', signup(second), 409)
  await host.act('confirmRefund', payment(second, received, 'refund_requested'))
  assert.deepEqual((await host.read(second)).attendees, [])
  assert.notEqual(await guest.join(second), received)
})

test('停用发起人自动取消活动，管理员不能代为结算，恢复后仍可处理退款', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const id = await guest.join(entryId)
  await host.act('confirmPayment', payment(entryId, id))
  await admin.act('membership', { memberId: host.id, active: false })
  const entry = await guest.read(entryId)
  assert.equal(entry.cancelled, true)
  assert.equal(entry.payments[0].status, 'refund_requested')
  const refund = payment(entryId, id, 'refund_requested')
  await host.act('confirmRefund', refund, 403)
  await admin.act('confirmRefund', refund, 403)
  await admin.act('remove', { entryId }, 409)
  await admin.act('membership', { memberId: host.id, active: true })
  await host.act('confirmRefund', refund)
  assert.equal((await guest.read(entryId)).payments[0].status, 'refunded')
})

test('付款记录不能跨活动操作，活动开始后仍须保留待核实或待退款款项', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const first = await host.create()
  const second = await host.create()
  const reported = await guest.join(first)
  const requested = await guest.join(second)
  await host.act('confirmPayment', payment(second, reported), 404)
  await guest.act('reportPayment', payment(first, requested), 404)
  await guest.act('reportPayment', payment(first, reported))
  await host.act('confirmPayment', payment(second, requested))
  await guest.act('requestRefund', payment(second, requested, 'paid'))
  t.mock.timers.tick(86400000)
  for (const entryId of [first, second]) {
    await admin.act('remove', { entryId }, 409)
    await host.act('cancel', { entryId }, 409)
  }
  await host.act('confirmPayment', payment(first, reported, 'reported'))
  await guest.act('requestRefund', payment(first, reported, 'paid'), 409)
  assert.equal((await guest.read(first)).payments[0].status, 'paid')
  await host.act('confirmRefund', payment(second, requested, 'refund_requested'))
  assert.equal((await guest.read(second)).payments[0].status, 'refunded')
})

test('Agent 可见公开费用，不代办收费报名或退出，不读取收款说明、账单或橱窗', (t) => {
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const tx = (fn) => sql.transaction(true, fn)
  const shared = { shared: true }
  const enter = (invite, name) => 'Bearer ' + tx(() => login(sql, { invite, name }, shared)).token
  const act = (auth, type, data) => tx(() => authenticated(sql, auth, { type, ...data }, shared))
  const activation = 'a'.repeat(24)
  tx(() => bootstrap(sql, activation))
  const host = enter(activation, '模拟发起人')
  const guest = enter(act(host, 'invite').invite, '模拟报名人')
  const grant = tx(() =>
    manageAgentKeys(sql, guest, {
      action: 'create',
      name: '模拟助手',
      days: 7,
      requestId: crypto.randomUUID(),
      scopes: ['events:read', 'events:rsvp', 'events:create', 'posts:read', 'comments:create'],
    }),
  )
  const call = (name, args = {}) => executeAgent(sql, tx, 'Bearer ' + grant.token, name, args).data
  const denied = (fn, status) => assert.throws(fn, (e) => e instanceof ApiError && e.status === status)
  const { entryId } = act(host, 'create', event())
  const listing = act(guest, 'createListing', {
    title: '虚构橱窗',
    category: '服务',
    priceFen: feeFen,
    body: '活动摄影',
    contact: '虚构联系方式',
  })
  const item = { entryId: listing.entryId }
  assert.deepEqual(call('list_posts').items, [])
  denied(() => call('get_post', item), 404)
  denied(() => call('comment', { ...item, body: '留言' }), 404)
  denied(() => call('join_event', item), 404)
  denied(() => act(guest, 'join', signup(item.entryId)), 404)
  denied(
    () =>
      call('create_event', {
        title: '聚会',
        startsAt: new Date(event().startsAt).toISOString(),
        location: '工坊',
        feeFen,
        payNote,
      }),
    400,
  )
  for (const dryRun of [true, false]) denied(() => call('join_event', { entryId, dryRun }), 403)
  denied(() => call('join_event', signup(entryId)), 400)
  assert.equal(call('get_event', { entryId }).attendeeCount, 0)
  const entry = find(act(guest, 'join', signup(entryId)).state, entryId)
  assert.equal(entry.payNote, payNote)
  const id = entry.payments[0].id
  for (const dryRun of [true, false]) denied(() => call('leave_event', { entryId, dryRun }), 403)
  denied(() => call('reportPayment', payment(entryId, id)), 404)
  const list = call('list_events').items
  assert.equal(list.length, 1)
  for (const result of [list[0], call('get_event', { entryId })]) {
    assert.equal(result.feeFen, feeFen)
    assert.equal(result.joined, true)
    assert.equal(result.attendeeCount, 1)
    for (const secret of [payNote, id, 'payNote', 'payments', '虚构联系方式']) {
      assert.ok(!JSON.stringify(result).includes(secret))
    }
  }
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_receipts').n, 0)
  const free = act(host, 'create', event({ feeFen: undefined, payNote: undefined }))
  assert.equal(call('join_event', { entryId: free.entryId }).joined, true)
  assert.equal(call('leave_event', { entryId: free.entryId }).joined, false)
})
