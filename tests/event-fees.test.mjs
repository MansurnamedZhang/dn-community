import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { listenLoopback } from './loopback.mjs'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { closeFees, feeSchema } from '../server/event-fees.mjs'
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
  'closeUnpaid',
  'confirmPayment',
  'requestRefund',
  'confirmRefund',
])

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

test('待核实期间按报名时承诺的期限登记退出，迟到的确认只转待退款，结清后才释放名额', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const original = event({ capacity: 1 })
  const entryId = await host.create(original)
  const id = await guest.join(entryId)
  const pending = payment(entryId, id)
  await guest.act('requestRefund', pending, 409)
  await guest.act('reportPayment', pending)
  await host.act('editEvent', { ...original, entryId, version: 0, startsAt: original.startsAt - 3600000 })
  const reported = payment(entryId, id, 'reported')
  assert.equal((await guest.read(entryId)).payments[0].refundUntil, original.startsAt)
  await admin.act('requestRefund', reported, 403)
  await guest.act('requestRefund', { ...reported, expectedUpdatedAt: undefined }, 409)
  t.mock.timers.tick(original.startsAt - Date.now() - 1)
  await guest.act('requestRefund', reported)
  const [exiting] = (await host.read(entryId)).payments
  assert.equal(exiting.status, 'reported_exit')
  assert.equal(exiting.exitRequestedAt, original.startsAt - 1)
  assert.equal(exiting.closedAt, undefined)
  await guest.act('requestRefund', reported, 409)
  await host.act('confirmPayment', reported, 409)
  const exit = payment(entryId, id, 'reported_exit')
  await guest.act('requestRefund', exit, 409)
  await host.act('confirmRefund', exit, 409)
  t.mock.timers.tick(3600000)
  await host.act('remove', { entryId, version: 1 }, 409)
  await host.act('confirmPayment', exit)
  await host.act('confirmPayment', exit, 409)
  const entry = await guest.read(entryId)
  assert.equal(entry.payments[0].status, 'refund_requested')
  assert.equal(entry.payments[0].exitRequestedAt, exiting.exitRequestedAt)
  assert.deepEqual(entry.attendees, [guest.id])
  const refund = payment(entryId, id, 'refund_requested')
  await host.act('confirmRefund', refund)
  await host.act('confirmRefund', refund, 409)
  assert.deepEqual((await guest.read(entryId)).attendees, [])
})

test('待核实退出保留最后一个名额，发起人核实未收后释放，截止时刻不能补申请退出', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  await guest.act('reportPayment', payment(entryId, id))
  await guest.act('requestRefund', payment(entryId, id, 'reported'))
  assert.deepEqual((await host.read(entryId)).attendees, [guest.id])
  await admin.act('join', signup(entryId), 409)
  await guest.act('leave', payment(entryId, id, 'reported_exit'), 409)
  await host.act('resetPayment', payment(entryId, id, 'reported_exit'))
  assert.deepEqual((await host.read(entryId)).payments, [])
  const fresh = await admin.join(entryId)
  await admin.act('reportPayment', payment(entryId, fresh))
  t.mock.timers.tick(86400000)
  await admin.act('requestRefund', payment(entryId, fresh, 'reported'), 409)
  assert.equal((await host.read(entryId)).payments[0].status, 'reported')
  assert.equal((await host.read(entryId)).payments[0].exitRequestedAt, undefined)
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
    [pending]: 'cancelled_pending',
  })
  await host.act('confirmPayment', payment(entryId, pending), 409)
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
  await admin.act('resolve', { reportId, remove: true }, 409)
  await host.act('closeUnpaid', payment(entryId, pending, 'cancelled_pending'))
  await admin.act('resolve', { reportId, remove: true })
  assert.equal(await guest.read(entryId), undefined)
})

test('停用同时报名的发起人，删除和举报移除都不能越过本人待核账单', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const id = await host.join(entryId)
  await guest.act('report', { entryId, reason: '演练' })
  const reportId = (await admin.state()).reports.find((r) => r.entryId === entryId).id
  await admin.act('membership', { memberId: host.id, active: false })
  await admin.act('remove', { entryId }, 409)
  await admin.act('resolve', { reportId, remove: true }, 409)
  await admin.act('membership', { memberId: host.id, active: true })
  const event = await host.read(entryId)
  assert.equal(event.cancelled, true)
  assert.deepEqual(event.attendees, [])
  assert.equal(event.payments[0].id, id)
  assert.equal(event.payments[0].status, 'cancelled_pending')
  await host.act('remove', { entryId }, 409)
  await host.act('closeUnpaid', payment(entryId, id, 'cancelled_pending'))
  await admin.act('resolve', { reportId, remove: true })
  assert.equal(await guest.read(entryId), undefined)
})

test('旧库新增退出记录表后保留原状态约束和唯一索引，重启不丢关闭记录，删除按外键级联', (t) => {
  const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true })
  t.after(() => db.close())
  db.exec(`
    CREATE TABLE entries(id TEXT PRIMARY KEY, startsAt INTEGER, title TEXT);
    CREATE TABLE members(id TEXT PRIMARY KEY);
    CREATE TABLE attendees(entryId TEXT, userId TEXT);
    ${feeSchema}
    DROP TABLE event_payment_exits;
    INSERT INTO entries VALUES('e',100,'释放时的活动');
    INSERT INTO members VALUES('m');
    INSERT INTO attendees VALUES('e','m');
    INSERT INTO event_fees VALUES('e',100,'测试收款说明');
    INSERT INTO event_payments VALUES('p','e','m','pending',1,1);
    INSERT INTO event_payment_terms VALUES('p',120,NULL);
  `)
  db.exec(feeSchema)
  closeFees({ run: (query, ...args) => db.prepare(query).run(...args) }, 'e', 10)
  db.exec(feeSchema)
  const query =
    db.prepare(`SELECT p.status,x.closedAt,t.refundUntil,r.title AS releaseTitle FROM event_payments p
    JOIN event_payment_exits x ON x.paymentId=p.id JOIN event_payment_terms t ON t.paymentId=p.id
    JOIN event_payment_release_titles r ON r.paymentId=p.id`)
  assert.deepEqual(
    { ...query.get() },
    {
      status: 'pending',
      closedAt: 10,
      refundUntil: 120,
      releaseTitle: '释放时的活动',
    },
  )
  assert.throws(() => db.exec("UPDATE event_payments SET status='cancelled_pending'"), /CHECK/)
  assert.throws(() => db.exec("INSERT INTO event_payments VALUES('b','e','m','pending',2,2)"), /UNIQUE/)
  db.exec("DELETE FROM entries WHERE id='e'")
  assert.deepEqual(db.prepare('SELECT * FROM event_payment_exits').all(), [])
  assert.deepEqual(db.prepare('SELECT * FROM event_payment_release_titles').all(), [])
})

test('他人未标记转账前后均不能直接删活动或通过举报移除，取消后只有发起人能逐笔核实未收款', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const id = await guest.join(entryId)
  const pending = payment(entryId, id)
  const old = (await guest.read(entryId)).payments[0]
  await guest.act('report', { entryId, reason: '示例举报' })
  const reportId = (await admin.state()).reports.find((r) => r.entryId === entryId).id
  async function blocked() {
    await host.act('remove', { entryId }, 409)
    await admin.act('remove', { entryId }, 409)
    await admin.act('resolve', { reportId, remove: true }, 409)
  }
  await blocked()
  await host.act('closeUnpaid', pending, 409)
  assert.deepEqual((await guest.read(entryId)).attendees, [guest.id])
  await host.act('cancel', { entryId })
  await blocked()
  const closed = payment(entryId, id, 'cancelled_pending')
  await admin.act('closeUnpaid', closed, 403)
  await guest.act('closeUnpaid', closed, 403)
  await host.act('closeUnpaid', pending, 409)
  await host.act('closeUnpaid', { ...closed, expectedUpdatedAt: old.updatedAt }, 409)
  await host.act('closeUnpaid', { ...closed, expectedUpdatedAt: undefined }, 409)
  await host.act('closeUnpaid', closed)
  await guest.act('reportPayment', closed, 404)
  await host.act('closeUnpaid', closed, 404)
  assert.deepEqual((await host.read(entryId)).payments, [])
  assert.ok((await guest.state()).notices.some((n) => n.entryId === entryId && n.text.includes('未收到')))
  await admin.act('resolve', { reportId, remove: true })
  assert.equal(await guest.read(entryId), undefined)
})

test('开场后发起人可核实未收款并移除未付款名额，不能移除待核实或已收款的报名', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const first = payment(entryId, await guest.join(entryId))
  const second = payment(entryId, await admin.join(entryId))
  t.mock.timers.tick(86400000)
  await host.act('remove', { entryId }, 409)
  await host.act('closeUnpaid', first)
  const entry = await host.read(entryId)
  assert.ok(!entry.cancelled)
  assert.deepEqual(entry.attendees, [admin.id])
  await admin.act('reportPayment', second)
  await host.act('closeUnpaid', second, 409)
  await host.act('closeUnpaid', { ...second, expectedStatus: 'reported' }, 409)
  await host.act('confirmPayment', { ...second, expectedStatus: 'reported' })
  await host.act('closeUnpaid', { ...second, expectedStatus: 'paid' }, 409)
  assert.deepEqual((await host.read(entryId)).attendees, [admin.id])
  await host.act('remove', { entryId })
})

test('取消释放未标记名额，旧版本不可补报或确认，只有本人可补报且全程不再占位', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  const [original] = (await guest.read(entryId)).payments
  await host.act('cancel', { entryId })
  const closed = payment(entryId, id, 'cancelled_pending')
  const entry = await guest.read(entryId)
  assert.deepEqual(entry.attendees, [])
  assert.equal(entry.payNote, undefined)
  assert.equal(entry.payments[0].status, closed.expectedStatus)
  assert.equal(entry.payments[0].closedAt, Date.now())
  assert.ok(entry.payments[0].updatedAt > original.updatedAt)
  assert.equal((await admin.read(entryId)).payments, undefined)
  for (const secret of [id, payNote]) assert.ok(!JSON.stringify(await admin.state()).includes(secret))
  for (const [actor, action] of [
    [guest, 'reportPayment'],
    [host, 'confirmPayment'],
  ]) {
    await actor.act(action, payment(entryId, id), 409)
    await actor.act(action, { ...closed, expectedUpdatedAt: original.updatedAt }, 409)
    await actor.act(action, { ...closed, expectedUpdatedAt: undefined }, 409)
  }
  await admin.act('reportPayment', closed, 403)
  await admin.act('confirmPayment', closed, 403)
  await host.act('resetPayment', closed, 409)
  await guest.act('requestRefund', closed, 409)
  await guest.act('leave', closed, 409)
  t.mock.timers.tick(86400000)
  await guest.act('reportPayment', closed)
  await guest.act('reportPayment', closed, 409)
  await host.act('confirmPayment', closed, 409)
  const exit = payment(entryId, id, 'reported_exit')
  const checking = await guest.read(entryId)
  await host.act('closeUnpaid', closed, 409)
  await host.act('closeUnpaid', exit, 409)
  assert.equal(checking.payments[0].status, exit.expectedStatus)
  assert.equal(checking.payments[0].exitRequestedAt, undefined)
  assert.deepEqual(checking.attendees, [])
  await host.act('remove', { entryId }, 409)
  await host.act('confirmPayment', exit)
  await admin.act('remove', { entryId }, 409)
  const billed = await guest.read(entryId)
  assert.equal(billed.payments[0].status, 'refund_requested')
  assert.deepEqual(billed.attendees, [])
  await host.act('confirmRefund', payment(entryId, id, 'refund_requested'))
  const settled = await guest.read(entryId)
  assert.equal(settled.payments[0].status, 'refunded')
  assert.equal(settled.payments[0].closedAt, entry.payments[0].closedAt)
  assert.deepEqual(settled.attendees, [])
  await host.act('remove', { entryId })
})

test('取消后发起人可直接核实到账，补报未收到款时结束该笔，不能反复补报', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const first = payment(entryId, await guest.join(entryId), 'cancelled_pending')
  const second = payment(entryId, await admin.join(entryId), 'cancelled_pending')
  await host.act('cancel', { entryId })
  await host.act('confirmPayment', first)
  await guest.act('reportPayment', first, 409)
  assert.equal((await guest.read(entryId)).payments[0].status, 'refund_requested')
  await admin.act('reportPayment', second)
  await host.act('resetPayment', { ...second, expectedStatus: 'reported_exit' })
  await admin.act('reportPayment', second, 404)
  assert.ok((await admin.state()).notices.some((n) => n.entryId === entryId && n.text.includes('未收到')))
  assert.deepEqual((await host.read(entryId)).attendees, [])
  await host.act('confirmRefund', { ...first, expectedStatus: 'refund_requested' })
  await host.act('remove', { entryId })
})

test('下架后取消只保留本人脱敏账单，可不带活动编号补报，核实和退款均不恢复详情权限', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ body: '仅原活动详情可见的说明' })
  const id = await guest.join(entryId)
  await admin.act('setEventHidden', { entryId, hidden: true, version: 0, reason: '下架私密原因' })
  await host.act('cancel', { entryId, version: 1 })
  async function verify(status) {
    const state = await guest.state()
    assert.equal(find(state, entryId), undefined)
    for (const secret of [entryId, payNote, '仅原活动详情可见的说明', '下架私密原因'])
      assert.ok(!JSON.stringify(state).includes(secret))
    assert.equal(state.closedPayments?.length, 1)
    const [bill] = state.closedPayments
    assert.deepEqual(Object.keys(bill).sort(), ['closedAt', 'feeFen', 'id', 'status', 'title', 'updatedAt'])
    assert.equal(bill.status, status)
    assert.equal(bill.id, id)
    assert.equal(bill.feeFen, feeFen)
    return { paymentId: id, expectedUpdatedAt: bill.updatedAt, expectedStatus: bill.status }
  }
  const closed = await verify('cancelled_pending')
  assert.equal((await admin.state()).closedPayments, undefined)
  assert.ok(!JSON.stringify(await admin.state()).includes(id))
  await admin.act('reportPayment', closed, 404)
  await guest.act('reportPayment', { ...closed, expectedStatus: 'pending' }, 409)
  await guest.act('reportPayment', closed)
  await guest.act('reportPayment', closed, 409)
  await verify('reported_exit')
  await host.act('confirmPayment', payment(entryId, id, 'reported_exit'))
  await verify('refund_requested')
  await host.act('confirmRefund', payment(entryId, id, 'refund_requested'))
  const final = await guest.state()
  assert.equal(final.closedPayments, undefined)
  assert.equal(final.eventRefunds[0].id, id)
  assert.ok(!JSON.stringify(final).includes(entryId))
  assert.ok(final.notices.some((n) => n.text.includes('已登记线下退款') && !n.entryId))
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
  const [suspended] = (await host.read(third)).payments
  assert.equal(suspended.status, 'cancelled_pending')
  assert.ok(suspended.closedAt)
  assert.equal(suspended.memberId, guest.id)
  await admin.act('membership', { memberId: guest.id, active: true })
  await checkSeats()
  await guest.act('join', signup(third), 409)
  await guest.act('leave', payment(third, suspended.id, 'cancelled_pending'), 409)
  assert.deepEqual((await host.read(third)).payments, [suspended])
  await guest.act('reportPayment', payment(third, suspended.id, 'cancelled_pending'))
  assert.equal((await host.read(third)).payments[0].status, 'reported_exit')
  assert.deepEqual((await host.read(third)).attendees, [])
  await host.act('confirmPayment', payment(third, suspended.id, 'reported_exit'))
  await host.act('confirmRefund', payment(third, suspended.id, 'refund_requested'))
  assert.notEqual(await guest.join(third), suspended.id)
  await guest.act('leave', payment(second, requested, 'refund_requested'), 409)
  await host.act('confirmRefund', payment(first, paid, 'refund_requested'))
  assert.deepEqual((await host.read(first)).attendees, [admin.id])
  await host.act('confirmRefund', payment(second, requested, 'refund_requested'))
  assert.deepEqual((await host.read(second)).attendees, [])
  assert.notEqual(await guest.join(first), paid)
  assert.notEqual(await guest.join(second), requested)
})

test('停用释放名额，隐去下架活动且保留本人账单；未核清不能注销、补报或取消不重新占位', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  const close = (who, expected) =>
    who.act('closeAccount', { memberId: who.id, confirmation: '确认注销' }, expected)
  await admin.act('setEventHidden', { entryId, hidden: true, version: 0 })
  await admin.act('membership', { memberId: guest.id, active: false })
  const closed = await host.read(entryId)
  assert.deepEqual(closed.attendees, [])
  assert.equal(closed.payments[0].status, 'cancelled_pending')
  await admin.act('membership', { memberId: guest.id, active: true })
  const state = await guest.state()
  assert.equal(find(state, entryId), undefined)
  assert.ok(!JSON.stringify(state).includes(payNote))
  assert.equal(state.closedPayments[0].id, id)
  await close(guest, 409)
  const receipt = {
    paymentId: id,
    expectedStatus: 'cancelled_pending',
    expectedUpdatedAt: state.closedPayments[0].updatedAt,
  }
  await admin.act('reportPayment', receipt, 404)
  await guest.act('reportPayment', receipt)
  assert.deepEqual((await host.read(entryId)).attendees, [])
  await host.act('cancel', { entryId, version: 1 })
  await close(host, 409)
  await host.act('confirmPayment', payment(entryId, id, 'reported_exit'))
  await close(guest, 409)
  await host.act('confirmRefund', payment(entryId, id, 'refund_requested'))
  assert.equal((await close(guest, 200)).closed, true)
})
test('开场后停用仍释放未申报名额，恢复后可补报原账单，核清前双方不能注销', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { host, guest, admin } = await start(t)
  const entryId = await host.create({ capacity: 1 })
  const id = await guest.join(entryId)
  t.mock.timers.tick(86400001)
  await admin.act('membership', { memberId: guest.id, active: false })
  const released = await host.read(entryId)
  assert.deepEqual(released.attendees, [])
  assert.equal(released.payments.length, 1)
  assert.equal(released.payments[0].id, id)
  assert.equal(released.payments[0].status, 'cancelled_pending')
  await admin.act('membership', { memberId: guest.id, active: true })
  for (const who of [guest, host]) {
    await who.act('closeAccount', { memberId: who.id, confirmation: '确认注销' }, 409)
  }
  await guest.act('reportPayment', payment(entryId, id, 'cancelled_pending'))
  const reported = await host.read(entryId)
  assert.deepEqual(reported.attendees, [])
  assert.equal(reported.payments[0].status, 'reported_exit')
  await host.act('confirmPayment', payment(entryId, id, 'reported_exit'))
  await guest.act('closeAccount', { memberId: guest.id, confirmation: '确认注销' }, 409)
  await host.act('confirmRefund', payment(entryId, id, 'refund_requested'))
  assert.equal(
    (await guest.act('closeAccount', { memberId: guest.id, confirmation: '确认注销' })).closed,
    true,
  )
})

test('先停用再取消不会重复建单，核实未收款后可注销', async (t) => {
  const { host, guest, admin } = await start(t)
  const entryId = await host.create()
  const id = await guest.join(entryId)
  await admin.act('membership', { memberId: guest.id, active: false })
  const first = (await host.read(entryId)).payments[0]
  await host.act('cancel', { entryId })
  const after = await host.read(entryId)
  assert.equal(after.payments.length, 1)
  assert.equal(after.payments[0].closedAt, first.closedAt)
  await host.act('closeAccount', { memberId: host.id, confirmation: '确认注销' }, 409)
  await host.act('closeUnpaid', payment(entryId, id, 'cancelled_pending'))
  assert.equal((await host.act('closeAccount', { memberId: host.id, confirmation: '确认注销' })).closed, true)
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
