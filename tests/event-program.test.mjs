import test from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'
import { authenticated, login } from '../server/community.mjs'
import { runAgentAction } from '../server/agent-actions.mjs'
import { chatRequest } from '../server/chat.mjs'
import { sweepAdmissions } from '../server/event-program.mjs'

const minute = 60000
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const price = { feeFen: 1800, payNote: '现场核对收款人' }
const roles = [
  { name: '领读', capacity: 1 },
  { name: '听众', capacity: 1 },
]
const questions = [
  { type: 'single', label: '到场方式', required: true, options: ['步行', '骑车'] },
  { type: 'multiple', label: '喜欢的主题', required: true, options: ['历史', '科普', '文学'] },
  { type: 'text', label: '希望分享的书', required: true },
]
const answers = [['步行'], ['历史', '科普'], ['只有发起人和申请人知道的书名']]
const denied = (fn, reason) => assert.throws(fn, (e) => [400, 403, 404, 409].includes(e.status), reason)

function draft(rules = {}, patch = {}) {
  const startsAt = Date.now() + 180 * minute
  return {
    kind: 'event',
    category: '兴趣生活',
    title: '午后读书会',
    body: '一起分享最近读过的书',
    location: '阅览室',
    startsAt,
    deadline: startsAt - 60 * minute,
    capacity: 2,
    program: {
      template: '自由活动',
      endsAt: startsAt + 90 * minute,
      blocks: [],
      rules: {
        mode: 'direct',
        minimum: 1,
        waitlist: false,
        roster: 'members',
        roles: [],
        questions: [],
        invitees: [],
        ...rules,
      },
    },
    ...patch,
  }
}

function fixture(t) {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  function advance(ms, scan = true) {
    now += ms
    if (scan) sql.transaction(true, () => sweepAdmissions(sql, now))
  }
  function as(options) {
    const { token, state } = login(sql, options)
    const auth = 'Bearer ' + token
    const call = (type, data) =>
      sql.transaction(!!type, () => authenticated(sql, auth, type ? { type, ...data } : undefined))
    const get = (id) => call().state.entries.find((entry) => entry.id === id)
    const act = (type, entryId, data) =>
      call(type, { entryId, version: get(entryId)?.eventVersion ?? 0, ...data })
    const apply = (id, data) => act('applyEvent', id, { answers: [], waitlist: false, ...data })
    const mine = (id) => get(id).admission.mine
    const chat = (targetId) =>
      sql.transaction(true, () => chatRequest(sql, auth, { kind: 'event', targetId, op: 'list' }).chat)
    const agentJoin = (entryId) =>
      sql.transaction(true, () => runAgentAction(sql, state.me, 'join_event', { entryId, version: 0 }))
    return { id: state.me.id, call, get, act, apply, mine, chat, agentJoin }
  }
  const admin = as({ demo: 'admin' })
  const host = as({ demo: 'member' })
  const guest = as({ demo: 'other' })
  const member = (name) => as({ invite: admin.call('invite').invite, name })
  const other = member('同读者')
  const create = (rules, patch) => host.call('createEvent', draft(rules, patch)).entryId
  return { admin, host, guest, other, member, create, advance }
}

test('活动专题支持真实图片、成员、议程和链接，单改专题也更新版本，旧稿与越权修改无效', (t) => {
  const { host, guest, admin } = fixture(t)
  const data = draft({ mode: 'review' }, { images: [png] })
  const items = [{ label: '14:00', text: '开场交流' }]
  const url = 'https://example.org/reading'
  data.program.blocks = [
    { type: 'image', image: 0 },
    { type: 'guest', memberId: guest.id, text: '领读人' },
    { type: 'agenda', items },
    { type: 'link', title: '书单', url },
    { type: 'place', text: '从南门进入', point: '120.131, 30.252' },
  ]
  const id = host.call('createEvent', data).entryId
  const { blocks, endsAt } = guest.get(id).program
  assert.equal(endsAt, data.program.endsAt)
  assert.equal(blocks[0].image, 0)
  assert.equal(blocks[1].memberId, guest.id)
  assert.deepEqual(blocks[2].items, items)
  assert.equal(blocks[3].url, url)
  assert.equal(blocks[4].point, '120.131, 30.252')
  data.program.blocks = [{ type: 'text', text: '记得带书' }]
  for (const user of [guest, admin]) {
    denied(() => user.act('editEventProgram', id, { ...data, images: user.get(id).images }))
  }
  data.images = host.get(id).images
  host.act('editEventProgram', id, data)
  assert.equal(guest.get(id).eventVersion, 1)
  assert.equal(guest.get(id).program.blocks[0].text, '记得带书')
  denied(() => guest.apply(id, { version: 0 }))
  denied(() => host.act('editEventProgram', id, { ...data, version: 0, title: '旧稿' }))
  denied(() =>
    host.act('editEventProgram', id, {
      ...data,
      title: '不应保存',
      images: [],
      program: { ...data.program, blocks: [{ type: 'image', image: 0 }] },
    }),
  )
  assert.equal(host.get(id).title, data.title)
  assert.equal(host.get(id).images.length, 1)
  assert.equal(host.get(id).eventVersion, 1)
  guest.apply(id)
  assert.equal(guest.mine(id).status, 'pending')
})

test('拒绝无效时间、活动规则、内容块与越界引用，发布失败不残留活动', (t) => {
  const { host, create } = fixture(t)
  const before = host.call().state.entries.length
  const data = draft()
  const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
  const invalid = [
    { mode: 'open' },
    { roster: 'public' },
    { opensAt: data.deadline + minute },
    { minimum: 0 },
    { minimum: 3 },
    { roles: [roles[0]] },
    { roles: [roles[0], roles[0]] },
    { questions: [{ ...questions[0], options: ['仅一项'] }] },
    { questions: [{ ...questions[0], options: repeat(9, (i) => '选项' + i) }] },
    { questions: repeat(9, (i) => ({ ...questions[2], label: '问题' + i })) },
    { mode: 'invite', invitees: ['missing-member'] },
  ]
  for (const rules of invalid) denied(() => create(rules), JSON.stringify(rules))
  const tooMany = repeat(9, (i) => ({ name: '角色' + i, capacity: 1 }))
  denied(() => create({ roles: tooMany }, { capacity: 9 }))
  const invalidPrograms = [
    { endsAt: data.startsAt },
    { template: '' },
    { blocks: repeat(21, () => ({ type: 'text', text: '段落' })) },
    { blocks: [{ type: 'html', text: '<b>原始标签</b>' }] },
    { blocks: [{ type: 'image', image: 0 }] },
    { blocks: [{ type: 'place', text: '集合', point: '30.12,120.5' }] },
    { blocks: [{ type: 'place', text: '集合', point: '120,30&name=foo' }] },
    { blocks: [{ type: 'guest', memberId: 'missing-member' }] },
    { blocks: [{ type: 'text', text: '字'.repeat(1001) }] },
    { blocks: [{ type: 'faq', items: repeat(13, (i) => ({ label: '问题' + i, text: '答' })) }] },
    ...['javascript:alert(1)', 'http://example.org/', '//example.org/', 'data:text/html,hello'].map(
      (url) => ({ blocks: [{ type: 'link', title: '书单', url }] }),
    ),
  ]
  for (const patch of invalidPrograms) {
    const program = { ...data.program, ...patch }
    denied(() => host.call('createEvent', { ...data, program }), JSON.stringify(patch))
  }
  assert.equal(host.call().state.entries.length, before)
})

test('各项高级报名条件均拦截旧客户端和 Agent 直接报名，开放时间生效', (t) => {
  const { create, host, guest, advance } = fixture(t)
  for (const rules of [
    { mode: 'review' },
    { mode: 'invite', invitees: [guest.id] },
    { roles },
    { questions },
    { waitlist: true },
    { opensAt: Date.now() + minute },
  ]) {
    const id = create(rules)
    denied(() => guest.act('join', id), JSON.stringify(rules))
    denied(() => guest.agentJoin(id), JSON.stringify(rules))
    assert.deepEqual(host.get(id).attendees, [])
    if (rules.opensAt) {
      denied(() => guest.apply(id))
      advance(minute)
      guest.apply(id)
      assert.deepEqual(host.get(id).attendees, [guest.id])
    }
  }
})

test('邀请活动可浏览，只有发起人看邀请名单，受限名册仅对报名成员和发起人开放', (t) => {
  const { host, guest, other, admin, create } = fixture(t)
  const invitees = [guest.id, other.id]
  const id = create({ mode: 'invite', invitees, roster: 'participants', minimum: 2 })
  assert.deepEqual(new Set(host.get(id).program.rules.invitees), new Set(invitees))
  for (const user of [guest, other, admin]) {
    const entry = user.get(id)
    assert.equal(entry.body, '一起分享最近读过的书')
    assert.equal(entry.admission.invited, invitees.includes(user.id))
    assert.deepEqual(entry.program.rules.invitees ?? [], [])
  }
  denied(() => admin.apply(id))
  guest.apply(id)
  for (const user of [other, admin]) {
    assert.deepEqual(user.get(id).attendees, [])
    assert.equal(user.get(id).attendeeCount, 1)
  }
  assert.equal(guest.get(id).admission.formed, false)
  other.apply(id)
  for (const user of [guest, other, host]) {
    assert.deepEqual(new Set(user.get(id).attendees), new Set(invitees))
    assert.equal(user.get(id).admission.formed, true)
  }
  guest.act('leave', id)
  assert.deepEqual(guest.get(id).attendees, [])
  assert.equal(host.get(id).admission.formed, false)
})

test('表单按题校验，待审不进群，申请、答案和审核权限按本人、发起人和活动隔离', (t) => {
  const { host, guest, other, admin, create } = fixture(t)
  const id = create({ mode: 'review', questions })
  for (const invalid of [
    [],
    [[], ...answers.slice(1)],
    [['步行', '骑车'], ...answers.slice(1)],
    [answers[0], ['其他'], answers[2]],
    [answers[0], answers[1], ['  ']],
    [...answers, ['多答一题']],
  ])
    denied(() => guest.apply(id, { answers: invalid }), JSON.stringify(invalid))
  guest.apply(id, { answers })
  const pending = guest.mine(id)
  assert.equal(pending.status, 'pending')
  assert.deepEqual(pending.answers, answers)
  assert.equal(host.get(id).admission.locked, true)
  assert.deepEqual(host.get(id).admission.requests[0].answers, answers)
  assert.deepEqual(host.get(id).attendees, [])
  denied(() => guest.chat(id))
  denied(() => guest.apply(id, { answers }))
  for (const user of [guest, admin, other]) {
    assert.deepEqual(user.get(id).admission.requests ?? [], [])
    denied(() => user.act('reviewEvent', id, { requestId: pending.id, approve: true }))
    if (user !== guest) {
      assert.ok(!JSON.stringify(user.call().state).includes(answers[2][0]))
      denied(() => user.act('withdrawEvent', id, { requestId: pending.id }))
    }
  }
  const review = (entryId, requestId, approve) => host.act('reviewEvent', entryId, { requestId, approve })
  const another = create({ mode: 'review', questions })
  denied(() => review(another, pending.id, true))
  assert.deepEqual(host.get(another).attendees, [])
  review(id, pending.id, false)
  assert.equal(guest.mine(id).status, 'rejected')
  denied(() => review(id, pending.id, true))
  assert.deepEqual(host.get(id).attendees, [])
  other.apply(id, { answers: [answers[0], answers[1], ['另一本书']] })
  const request = other.mine(id)
  review(id, request.id, true)
  assert.equal(other.mine(id).status, 'joined')
  assert.deepEqual(host.get(id).attendees, [other.id])
  assert.ok(other.chat(id))
  denied(() => guest.chat(id))
  assert.ok(!JSON.stringify(guest.call().state).includes('另一本书'))
  guest.apply(another, { answers })
  const requestId = guest.mine(another).id
  guest.act('withdrawEvent', another, { requestId })
  denied(() => review(another, requestId, true))
  assert.deepEqual(host.get(another).attendees, [])
})

test('待审时锁定模式、问题、角色名和费用，允许修改角色人数，审批不得超卖角色', (t) => {
  const { host, guest, other, advance } = fixture(t)
  const data = draft({ mode: 'review', questions, roles, waitlist: true })
  const id = host.call('createEvent', data).entryId
  const edit = (rules, patch) =>
    host.act('editEventProgram', id, {
      ...data,
      ...patch,
      program: { ...data.program, rules: { ...data.program.rules, ...rules } },
    })
  const apply = (user) => user.apply(id, { role: '领读', answers })
  apply(guest)
  denied(() => edit({ mode: 'direct' }))
  denied(() => edit({ questions: [] }))
  denied(() => edit({ roles: [{ name: '主持', capacity: 1 }, roles[1]] }))
  denied(() => edit({}, price))
  advance(1)
  apply(other)
  for (const user of [guest, other]) {
    host.act('reviewEvent', id, { requestId: user.mine(id).id, approve: true })
  }
  assert.deepEqual(host.get(id).attendees, [guest.id])
  assert.equal(other.mine(id).status, 'waiting')
  const larger = [{ name: '领读', capacity: 2 }, roles[1]]
  edit({ roles: larger }, { capacity: 3 })
  assert.equal(host.get(id).capacity, 3)
  assert.equal(other.mine(id).status, 'offered')
  other.act('confirmSeat', id, { requestId: other.mine(id).id })
  denied(() => edit({ roles: [roles[0], { name: '听众', capacity: 2 }] }, { capacity: 3 }))
  assert.equal(host.get(id).admission.roleCounts[0].joined, 2)
})

test('角色独立计数，满额须主动候补，按顺序留位，超时后只有下一人可确认', (t) => {
  const { create, host, guest, other, admin, member, advance } = fixture(t)
  const late = member('迟到的朋友')
  const id = create({ roles, waitlist: true })
  const lead = { role: '领读' }
  denied(() => guest.apply(id))
  denied(() => guest.apply(id, { role: '主持' }))
  guest.apply(id, lead)
  denied(() => other.apply(id, lead))
  other.apply(id, { ...lead, waitlist: true })
  advance(1)
  admin.apply(id, { ...lead, waitlist: true })
  assert.equal(other.mine(id).position, 1)
  assert.equal(admin.mine(id).position, 2)
  assert.deepEqual(host.get(id).admission.roleCounts[0], { joined: 1, waiting: 2, offered: 0 })
  guest.act('leave', id)
  const first = other.mine(id)
  assert.equal(first.status, 'offered')
  assert.equal(first.expiresAt, Date.now() + 15 * minute)
  assert.equal(admin.mine(id).status, 'waiting')
  assert.deepEqual(host.get(id).admission.roleCounts[0], { joined: 0, waiting: 1, offered: 1 })
  denied(() => admin.act('confirmSeat', id, { requestId: first.id }))
  denied(() => late.apply(id, lead))
  late.apply(id, { role: '听众' })
  assert.deepEqual(host.get(id).attendees, [late.id])
  advance(15 * minute - 1)
  assert.equal(other.mine(id).status, 'offered')
  advance(2)
  assert.equal(other.mine(id).status, 'expired')
  denied(() => other.act('confirmSeat', id, { requestId: first.id }))
  const next = admin.mine(id)
  assert.equal(next.status, 'offered')
  admin.act('confirmSeat', id, { requestId: next.id })
  assert.equal(admin.mine(id).status, 'joined')
  assert.equal(host.get(id).admission.waiting, 0)
  assert.equal(host.get(id).admission.offered, 0)
  assert.deepEqual(new Set(host.get(id).attendees), new Set([late.id, admin.id]))
})

test('付费申请和候补确认均需同意金额，线下退款确认后才释放席位和付款信息', (t) => {
  const { host, guest, other, create } = fixture(t)
  const id = create({ waitlist: true }, { capacity: 1, ...price })
  const agree = { agreeFeeFen: price.feeFen }
  denied(() => guest.apply(id, { ...agree, waitlist: true }), '选择候补不能直接占位或生成账单')
  denied(() => guest.apply(id))
  denied(() => guest.apply(id, { agreeFeeFen: price.feeFen - 1 }))
  assert.deepEqual(host.get(id).payments, [])
  guest.apply(id, agree)
  other.apply(id, { ...agree, waitlist: true })
  assert.equal(host.get(id).payments.length, 1)
  assert.equal(other.get(id).payNote, undefined)
  const pay = (user, type) => {
    const bill = guest.get(id).payments[0]
    user.act(type, id, { paymentId: bill.id, expectedStatus: bill.status, expectedUpdatedAt: bill.updatedAt })
  }
  pay(guest, 'reportPayment')
  pay(host, 'confirmPayment')
  pay(guest, 'requestRefund')
  assert.deepEqual(host.get(id).attendees, [guest.id])
  assert.equal(other.mine(id).status, 'waiting')
  pay(host, 'confirmRefund')
  assert.equal(guest.get(id).payments[0].status, 'refunded')
  assert.equal(guest.get(id).payNote, undefined)
  assert.deepEqual(host.get(id).attendees, [])
  const { id: requestId, status } = other.mine(id)
  assert.equal(status, 'offered')
  denied(() => other.act('confirmSeat', id, { requestId }))
  denied(() => other.act('confirmSeat', id, { requestId, agreeFeeFen: 1 }))
  assert.equal(other.get(id).payNote, undefined)
  assert.equal(host.get(id).payments.length, 1)
  other.act('confirmSeat', id, { requestId, ...agree })
  assert.equal(other.get(id).payNote, price.payNote)
  assert.equal(other.get(id).payments[0].status, 'pending')
  assert.deepEqual(host.get(id).attendees, [other.id])
})

test('付费审核先确认金额，待审和拒绝不生成账单，获批后仅向报名人开放收款说明', (t) => {
  const { host, guest, other, create } = fixture(t)
  const id = create({ mode: 'review' }, price)
  denied(() => guest.apply(id))
  for (const user of [guest, other]) {
    user.apply(id, { agreeFeeFen: price.feeFen })
    assert.equal(user.mine(id).status, 'pending')
    assert.equal(user.get(id).payNote, undefined)
  }
  assert.deepEqual(host.get(id).payments, [])
  host.act('reviewEvent', id, { requestId: guest.mine(id).id, approve: false })
  assert.deepEqual(host.get(id).payments, [])
  host.act('reviewEvent', id, { requestId: other.mine(id).id, approve: true })
  assert.equal(other.get(id).payNote, price.payNote)
  assert.equal(other.get(id).payments[0].status, 'pending')
  assert.equal(host.get(id).payments.length, 1)
  assert.equal(guest.get(id).payNote, undefined)
  assert.equal(guest.get(id).payments, undefined)
})

test('截止时尚未清理的付费待审申请，延期后仍须过期并清空问卷，不能获批占位或生成账单', (t) => {
  const { host, guest, advance } = fixture(t)
  const data = draft({ mode: 'review', questions }, { ...price, deadline: Date.now() + 5 * minute })
  const id = host.call('createEvent', data).entryId
  guest.apply(id, { answers, agreeFeeFen: price.feeFen })
  const requestId = guest.mine(id).id
  advance(5 * minute, false)
  host.act('editEventProgram', id, { ...data, deadline: data.deadline + minute })
  const expired = guest.mine(id)
  assert.equal(expired.status, 'expired')
  assert.deepEqual(expired.answers, [])
  denied(() => host.act('reviewEvent', id, { requestId, approve: true }))
  const event = host.get(id)
  assert.equal(event.deadline, data.deadline + minute)
  assert.equal(event.admission.offered, 0)
  assert.deepEqual(event.attendees, [])
  assert.deepEqual(event.payments, [])
})

test('截止前延期保留付费待审申请和问卷，原截止时间后仍能获批', (t) => {
  const { host, guest, advance } = fixture(t)
  const data = draft({ mode: 'review', questions }, { ...price, deadline: Date.now() + 5 * minute })
  const id = host.call('createEvent', data).entryId
  guest.apply(id, { answers, agreeFeeFen: price.feeFen })
  const requestId = guest.mine(id).id
  advance(5 * minute - 1, false)
  host.act('editEventProgram', id, { ...data, deadline: data.deadline + minute })
  advance(1)
  assert.equal(guest.mine(id).status, 'pending')
  assert.deepEqual(guest.mine(id).answers, answers)
  host.act('reviewEvent', id, { requestId, approve: true })
  assert.deepEqual(host.get(id).attendees, [guest.id])
  assert.equal(host.get(id).payments.length, 1)
})

test('付费候补在审核前空出名额也须本人再次确认，不能关闭仍在审核的候补', (t) => {
  const { host, guest, other } = fixture(t)
  const data = draft({ mode: 'review', waitlist: true }, { ...price, capacity: 1 })
  const id = host.call('createEvent', data).entryId
  const agree = { agreeFeeFen: price.feeFen }
  guest.apply(id, agree)
  host.act('reviewEvent', id, { requestId: guest.mine(id).id, approve: true })
  other.apply(id, { ...agree, waitlist: true })
  const bill = guest.get(id).payments[0]
  guest.act('leave', id, { paymentId: bill.id, expectedUpdatedAt: bill.updatedAt })
  const requestId = other.mine(id).id
  denied(() =>
    host.act('editEventProgram', id, {
      ...data,
      program: { ...data.program, rules: { ...data.program.rules, waitlist: false } },
    }),
  )
  host.act('reviewEvent', id, { requestId, approve: true })
  assert.equal(other.mine(id).status, 'offered')
  assert.deepEqual(host.get(id).payments, [])
  assert.equal(other.get(id).payNote, undefined)
  denied(() => other.chat(id))
  other.act('confirmSeat', id, { requestId, ...agree })
  assert.equal(other.get(id).payNote, price.payNote)
})

test('先到期再下架不会让超时者插队，隐藏后修改的标题不出现在过期通知里', (t) => {
  const { host, guest, other, admin, advance } = fixture(t)
  const data = draft({ waitlist: true }, { capacity: 1 })
  const id = host.call('createEvent', data).entryId
  guest.apply(id)
  other.apply(id, { waitlist: true })
  admin.apply(id, { waitlist: true })
  guest.act('leave', id)
  advance(16 * minute, false)
  admin.act('setEventHidden', id, { hidden: true })
  admin.act('setEventHidden', id, { hidden: false })
  assert.equal(other.mine(id).status, 'expired')
  assert.equal(admin.mine(id).status, 'offered')
  other.apply(id, { waitlist: true })
  admin.act('setEventHidden', id, { hidden: true })
  const title = '只有内部成员可见的改名'
  host.act('editEventProgram', id, { ...data, title })
  advance(120 * minute)
  assert.ok(!JSON.stringify(other.call().state).includes(title))
})

test('旧客户端重排图片会保持原正文引用，删除所引用图片须回到新版修改', (t) => {
  const { host } = fixture(t)
  const data = draft({}, { images: [png, png] })
  data.program.blocks = [{ type: 'image', image: 1 }]
  const id = host.call('createEvent', data).entryId
  const [first, second] = host.get(id).images
  const { program, ...legacy } = data
  host.act('editEvent', id, { ...legacy, images: [second, first] })
  assert.equal(host.get(id).program.blocks[0].image, 0)
  denied(() => host.act('editEvent', id, { ...legacy, images: [first] }))
  assert.equal(host.get(id).images[0], second)
})

test('候补撤回后不再递补，留位不越过截止，未达成团门槛也不自动取消', (t) => {
  const { host, guest, other, admin, create, advance } = fixture(t)
  const deadline = Date.now() + 5 * minute
  const id = create({ roles, waitlist: true, minimum: 2 }, { deadline })
  const role = '领读'
  guest.apply(id, { role })
  other.apply(id, { role, waitlist: true })
  advance(1)
  admin.apply(id, { role, waitlist: true })
  other.act('withdrawEvent', id, { requestId: other.mine(id).id })
  assert.equal(host.get(id).admission.waiting, 1)
  guest.act('leave', id)
  const offer = admin.mine(id)
  assert.equal(offer.status, 'offered')
  assert.equal(offer.expiresAt, deadline)
  advance(deadline - Date.now())
  denied(() => admin.act('confirmSeat', id, { requestId: offer.id }))
  denied(() => guest.apply(id, { role }))
  const event = host.get(id)
  assert.equal(event.admission.offered, 0)
  assert.equal(event.admission.formed, false)
  assert.ok(!event.cancelled)
  assert.deepEqual(event.attendees, [])
})

test('下架与取消阻断申请和审核，不能凭之前的留位确认报名', (t) => {
  const { host, guest, other, admin, create } = fixture(t)
  const id = create({ mode: 'review' })
  guest.apply(id)
  const requestId = guest.mine(id).id
  denied(() => other.act('setEventHidden', id, { hidden: true }))
  admin.act('setEventHidden', id, { hidden: true })
  assert.equal(other.get(id), undefined)
  denied(() => other.apply(id, { version: host.get(id).eventVersion }))
  denied(() => host.act('reviewEvent', id, { requestId, approve: true }))
  assert.deepEqual(host.get(id).attendees, [])
  admin.act('setEventHidden', id, { hidden: false })
  host.act('cancel', id)
  denied(() => host.act('reviewEvent', id, { requestId, approve: true }))
  denied(() => other.apply(id))
  const full = create({ waitlist: true }, { capacity: 1 })
  guest.apply(full)
  other.apply(full, { waitlist: true })
  guest.act('leave', full)
  const offer = other.mine(full)
  assert.equal(offer.status, 'offered')
  host.act('cancel', full)
  denied(() => other.act('confirmSeat', full, { requestId: offer.id }))
  assert.deepEqual(host.get(full).attendees, [])
})

test('旧活动沿用原编辑和报名流程，无高级条件的专题同样可直接报名和退出', (t) => {
  const { host, guest, create } = fixture(t)
  const { program, ...legacy } = draft()
  const old = host.call('create', legacy).entryId
  assert.equal(host.get(old).program, undefined)
  host.act('editEvent', old, { ...legacy, title: '改期读书会' })
  assert.equal(guest.get(old).title, '改期读书会')
  const simple = create({ minimum: 2 })
  assert.equal(guest.get(simple).program.endsAt, program.endsAt)
  for (const id of [old, simple]) {
    guest.act('join', id)
    assert.deepEqual(host.get(id).attendees, [guest.id])
    assert.ok(guest.chat(id))
    guest.act('leave', id)
    assert.deepEqual(host.get(id).attendees, [])
  }
})
