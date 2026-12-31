import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../server/database.mjs'
import { authenticated, login, applyAgentAction } from '../server/community.mjs'
import { runAgentAction } from '../server/agent-actions.mjs'
import { seedData } from '../server/seed.mjs'
import { chatRequest } from '../server/chat.mjs'
import { dueReminders } from '../server/reminders.mjs'
import { readImage, signImage } from '../server/image-access.mjs'
import { sessionHash } from '../server/access.mjs'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const original = () => ({
  kind: 'event',
  category: '兴趣生活',
  title: '周末读书会',
  body: '试读新书',
  location: '一楼',
  startsAt: Date.now() + 86400000,
  deadline: Date.now() + 3600000,
  capacity: 5,
})
const price = { feeFen: 1990, payNote: '仅付款双方可见' }
const fail = (status, fn) => assert.throws(fn, { status })
function payment(member, entryId) {
  const { id, status, updatedAt } = member.get(entryId).payments[0]
  return { entryId, paymentId: id, expectedStatus: status, expectedUpdatedAt: updatedAt }
}
function fixture(t, dbPath = ':memory:') {
  let db = openDatabase(dbPath, seedData)
  t.after(() => db.close())
  function as(options) {
    const auth = 'Bearer ' + login(db, options).token
    const call = (type, data = {}) =>
      db.transaction(!!type, () => authenticated(db, auth, type ? { ...data, type } : undefined))
    const state = () => call().state
    const get = (id) => state().entries.find((entry) => entry.id === id)
    const create = (patch = {}) => call('create', { ...original(), ...patch }).entryId
    const edit = (entryId, patch = {}) => {
      const { category, title, body, location, startsAt, deadline, capacity, images, eventVersion } =
        get(entryId)
      return call('editEvent', {
        entryId,
        category,
        title,
        body,
        location,
        startsAt,
        deadline,
        capacity,
        images,
        version: eventVersion ?? 0,
        ...patch,
      })
    }
    const hide = (entryId, hidden = true, reason = '') =>
      call('setEventHidden', { entryId, hidden, reason, version: get(entryId)?.eventVersion ?? 0 })
    const chat = (targetId, data = {}) =>
      db.transaction(true, () => chatRequest(db, auth, { kind: 'event', targetId, op: 'list', ...data })).chat
    const notices = (id) => state().notices.filter((n) => n.entryId === id)
    const me = state().me
    return { auth, me, call, create, edit, state, get, hide, chat, notices }
  }
  const admin = as({ demo: 'admin' })
  const host = as({ demo: 'member' })
  const guest = as({ demo: 'other' })
  const observer = as({ invite: admin.call('invite').invite, name: '旁观者' })
  return {
    admin,
    host,
    guest,
    observer,
    get db() {
      return db
    },
    reopen() {
      db.close()
      db = openDatabase(dbPath, () => assert.fail('must not reseed'))
    },
  }
}

test('发起人原位修改并逐人通知，保留报名、群聊和评论，跨设备旧稿不能覆盖新版本', (t) => {
  const { db, admin, host, guest, observer } = fixture(t)
  const id = host.create()
  const old = host.get(id)
  guest.call('join', { entryId: id })
  observer.call('join', { entryId: id })
  const { commentId } = guest.call('comment', { entryId: id, body: '我带书来' })
  guest.chat(id, { op: 'send', body: '讨论材料', clientId: 'original-note' })
  const chat = host.chat(id)
  for (const u of [admin, guest]) fail(403, () => u.edit(id, { title: '他人改动' }))
  fail(403, () => applyAgentAction(db, host.me, { type: 'editEvent', entryId: id }))
  fail(409, () => host.edit(id, { capacity: 1 }))
  fail(409, () => host.edit(id, price))
  const patch = {
    startsAt: old.startsAt + 3600000,
    deadline: old.deadline + 60000,
    location: '二楼书吧',
    capacity: 2,
    body: '带上喜欢的书',
    title: '读书会第二期',
  }
  host.edit(id, patch)
  const edited = guest.get(id)
  assert.equal(edited.id, id)
  assert.equal(edited.createdAt, old.createdAt)
  assert.equal(edited.eventVersion, 1)
  assert.ok(edited.editedAt)
  for (const [key, value] of Object.entries(patch)) assert.equal(edited[key], value)
  assert.deepEqual(new Set(edited.attendees), new Set([guest.me.id, observer.me.id]))
  assert.deepEqual(host.chat(id), chat)
  assert.ok(guest.state().comments.some((c) => c.id === commentId))
  for (const u of [guest, observer]) {
    const n = u.notices(id).filter((n) => n.text.includes('已修改'))
    assert.equal(n.length, 1)
    assert.match(n[0].text, /时间改为.*二楼书吧.*名额改为 2/)
  }
  fail(409, () => host.edit(id, { version: 0, title: '旧稿' }))
  fail(409, () => admin.call('setEventHidden', { entryId: id, version: 0, hidden: true }))
  host.edit(id)
  assert.equal(host.get(id).eventVersion, 1)
  assert.equal(guest.notices(id).filter((n) => n.text.includes('已修改')).length, 1)
})

test('仅管理员可下架，旧链接、评论、图片与 Agent 一并收回，群聊与整改不受影响，恢复后才可报名', (t) => {
  const { db, host, admin, guest, observer } = fixture(t)
  const id = host.create({ images: [png] })
  guest.call('join', { entryId: id })
  guest.call('comment', { entryId: id, body: '活动公开评论' })
  const src = observer.get(id).images[0]
  const key = src.split('?')[0].split('/').at(-1)
  const session = db.get('SELECT rowid,imageKey FROM sessions WHERE hash=?', sessionHash(observer.auth))
  const variants = ['b'.repeat(48), 'c'.repeat(48)]
  db.run(
    "INSERT INTO image_index(source,imageRef,thumb,thumbMime,preview,previewMime) VALUES(?,?,?,'image/png',?,'image/png')",
    key,
    key,
    ...variants,
  )
  const urls = [src, ...variants.map((v) => signImage(session, '/api/images/' + v))]
  const read = (url) => readImage(db, url, url.split('?')[0], true)
  for (const url of urls) assert.equal(read(url).mime, 'image/png')
  fail(403, () => host.hide(id))
  fail(403, () => guest.hide(id))
  fail(400, () => admin.hide(id, true, '原'.repeat(121)))
  admin.hide(id, true, '请核对场地')
  assert.equal(observer.get(id), undefined)
  assert.ok(!observer.state().comments.some((c) => c.entryId === id))
  assert.equal(guest.get(id).hidden, true)
  assert.equal(guest.get(id).hiddenReason, undefined)
  assert.equal(host.get(id).hiddenReason, '请核对场地')
  assert.ok(!JSON.stringify(guest.state()).includes('请核对场地'))
  assert.equal(read(guest.get(id).images[0]).mime, 'image/png')
  for (const url of urls) fail(404, () => read(url))
  for (const type of ['join', 'like', 'comment'])
    fail(409, () => observer.call(type, { entryId: id, body: '不可公开' }))
  const agent = (name, params) => runAgentAction(db, observer.me, name, params)
  assert.equal(agent('list_events', { query: '周末读书会' }).items.length, 0)
  fail(404, () => agent('get_event', { entryId: id }))
  fail(409, () => agent('join_event', { entryId: id }))
  guest.chat(id, { op: 'send', body: '群聊继续', clientId: 'hidden-msg' })
  assert.equal(host.chat(id).messages.at(-1).body, '群聊继续')
  host.edit(id, { location: '三楼', title: '已整改的读书会' })
  assert.ok(host.get(id).hidden)
  assert.equal(observer.get(id), undefined)
  assert.ok(admin.notices(id).some((n) => n.text.includes('复核')))
  fail(409, () => admin.call('setEventHidden', { entryId: id, hidden: false, version: 1 }))
  fail(403, () => host.hide(id, false))
  admin.hide(id, false)
  assert.equal(observer.get(id).hidden, undefined)
  assert.equal(host.get(id).hiddenReason, undefined)
  assert.equal(observer.get(id).location, '三楼')
  for (const url of urls) assert.equal(read(url).mime, 'image/png')
  assert.equal(agent('get_event', { entryId: id }).title, '已整改的读书会')
  fail(409, () => observer.call('join', { entryId: id, version: 0 }))
  observer.call('join', { entryId: id, version: 3 })
  assert.equal(host.get(id).attendees.length, 2)
})

test('付费活动可在首次报名前调整费用，报名后冻结，隐藏期间可核对转账与完成退款', (t) => {
  const { host, admin, guest, observer } = fixture(t)
  const id = host.create()
  host.edit(id, price)
  assert.equal(guest.get(id).feeFen, price.feeFen)
  assert.equal(guest.get(id).payNote, undefined)
  host.edit(id, { feeFen: 0 })
  assert.equal(host.get(id).feeFen, undefined)
  host.edit(id, price)
  guest.call('join', { entryId: id, agreeFeeFen: price.feeFen, version: 3 })
  const bill = () => host.get(id).payments[0]
  const originalBill = bill()
  const pay = (user, type) => user.call(type, payment(guest, id))
  for (const fields of [{ feeFen: 0 }, { feeFen: 2 }, { payNote: '另一账户' }])
    fail(409, () => host.edit(id, fields))
  host.edit(id, { capacity: 1, title: '修改后的活动' })
  assert.deepEqual(bill(), originalBill)
  admin.hide(id)
  assert.equal(observer.get(id), undefined)
  assert.equal(guest.get(id).payNote, price.payNote)
  assert.equal(admin.get(id).payNote, undefined)
  assert.equal(admin.get(id).payments, undefined)
  assert.deepEqual(bill(), originalBill)
  pay(guest, 'reportPayment')
  pay(host, 'confirmPayment')
  pay(guest, 'requestRefund')
  assert.equal(bill().status, 'refund_requested')
  assert.equal(host.get(id).attendees.length, 1)
  host.edit(id, { title: '确认退款时的活动' })
  pay(host, 'confirmRefund')
  assert.equal(host.get(id).attendees.length, 0)
  assert.equal(bill().status, 'refunded')
  assert.equal(guest.get(id), undefined)
  assert.equal(guest.state().eventRefunds[0].feeFen, price.feeFen)
  assert.ok(guest.state().notices.some((n) => n.text.includes('已登记线下退款') && !n.entryId))
  assert.equal(observer.state().eventRefunds, undefined)
  host.edit(id, { title: '退款后仅限内部查看的新标题' })
  const receipt = guest.state()
  assert.equal(receipt.eventRefunds[0].title, '确认退款时的活动')
  assert.ok(!JSON.stringify(receipt).includes('退款后仅限内部查看的新标题'))
  fail(409, () => host.edit(id, { feeFen: 0 }))
  admin.hide(id, false)
  assert.equal(guest.state().eventRefunds, undefined)
  assert.equal(guest.get(id).payments[0].status, 'refunded')
  assert.equal(guest.get(id).payNote, undefined)
})

test('反复改期只延长待付款、已标记转账和已收款报名各自的退款期限', (t) => {
  const now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { host, guest, observer, admin } = fixture(t)
  const hour = 3600000
  const id = host.create({ ...price, startsAt: now + 6 * hour })
  const members = [guest, observer, admin]
  for (const member of members) member.call('join', { entryId: id, agreeFeeFen: price.feeFen })
  observer.call('reportPayment', payment(observer, id))
  host.call('confirmPayment', payment(admin, id))
  const checkTerms = (until) => {
    for (const member of members) assert.equal(member.get(id).payments[0].refundUntil, until)
    assert.deepEqual(
      host.get(id).payments.map((bill) => bill.refundUntil),
      [until, until, until],
    )
  }
  checkTerms(now + 6 * hour)
  for (const [start, until] of [
    [2, 6],
    [4, 6],
    [8, 8],
    [3, 8],
  ]) {
    host.edit(id, { startsAt: now + start * hour })
    checkTerms(now + until * hour)
  }
})

test('提前开场后按每笔报名判断退款和删除，延期后的截止时刻不可再申请', (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { host, guest, observer, admin } = fixture(t)
  const initial = now + 6 * 3600000
  const earlier = now + 2 * 3600000
  const later = now + 4 * 3600000
  const id = host.create({ ...price, startsAt: initial })
  guest.call('join', { entryId: id, agreeFeeFen: price.feeFen })
  host.call('confirmPayment', payment(guest, id))
  host.edit(id, { startsAt: earlier })
  observer.call('join', { entryId: id, agreeFeeFen: price.feeFen, version: 1 })
  assert.equal(observer.get(id).payments[0].refundUntil, earlier)
  host.call('confirmPayment', payment(observer, id))
  host.edit(id, { startsAt: later })
  assert.equal(guest.get(id).payments[0].refundUntil, initial)
  assert.equal(observer.get(id).payments[0].refundUntil, later)
  guest.call('report', { entryId: id, reason: '活动多次改期' })
  const reportId = admin.state().reports.find((r) => r.entryId === id).id
  const resolve = () => admin.call('resolve', { reportId, remove: true, version: 2 })
  now = later
  fail(409, () => observer.call('requestRefund', payment(observer, id)))
  now = initial - 1
  fail(409, () => host.call('remove', { entryId: id, version: 2 }))
  fail(409, resolve)
  guest.call('requestRefund', payment(guest, id))
  assert.equal(guest.get(id).payments[0].status, 'refund_requested')
  host.call('confirmRefund', payment(guest, id))
  resolve()
  assert.equal(host.get(id), undefined)
})

test('同一成员退款后再报名按新时间计算，申请和删除使用同一截止时刻', (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { host, guest } = fixture(t)
  const entryId = host.create(price)
  const earlier = now + 2 * 3600000
  const enroll = (version) => {
    guest.call('join', { entryId, version, agreeFeeFen: price.feeFen })
    host.call('confirmPayment', payment(guest, entryId))
  }
  enroll(0)
  host.edit(entryId, { startsAt: earlier })
  guest.call('requestRefund', payment(guest, entryId))
  host.call('confirmRefund', payment(guest, entryId))
  enroll(1)
  assert.equal(guest.get(entryId).payments[0].refundUntil, earlier)
  const remove = () => host.call('remove', { entryId, version: 1 })
  now = earlier - 1
  fail(409, remove)
  now = earlier
  fail(409, () => guest.call('requestRefund', payment(guest, entryId)))
  remove()
  assert.equal(host.get(entryId), undefined)
})

for (const removal of ['发起人删除', '管理员处理举报移除']) {
  test(`${removal}活动后，收款和退款通知保留当时的活动名与金额，去掉失效链接`, (t) => {
    const { host, guest, admin } = fixture(t)
    const entryId = host.create(price)
    guest.call('join', { entryId, agreeFeeFen: price.feeFen })
    host.call('confirmPayment', payment(guest, entryId))
    host.edit(entryId, { title: '改期读书会' })
    guest.call('requestRefund', payment(guest, entryId))
    host.call('confirmRefund', payment(host, entryId))
    const receipts = guest.notices(entryId).filter((n) => n.text.includes('¥19.90'))
    assert.equal(receipts.length, 2)
    assert.ok(receipts.some((n) => n.text === '发布者已确认收到 「周末读书会」¥19.90'))
    assert.ok(receipts.some((n) => n.text === '发布者已登记线下退款 「改期读书会」¥19.90，请核对到账情况'))
    if (removal === '发起人删除') {
      host.call('remove', { entryId, version: 1 })
    } else {
      guest.call('report', { entryId, reason: '活动改期' })
      const reportId = admin.state().reports.find((r) => r.entryId === entryId).id
      admin.call('resolve', { reportId, remove: true, version: 1 })
    }
    const state = guest.state()
    assert.ok(!state.entries.some((entry) => entry.id === entryId))
    for (const receipt of receipts) {
      const notice = state.notices.find((n) => n.id === receipt.id)
      assert.equal(notice.text, receipt.text)
      assert.equal(notice.entryId, undefined)
      assert.equal(notice.removed, true)
    }
  })
}

test('活动删除后，暂未查到款项的旧通知仅隐藏标题，新通知保留原文', (t) => {
  const { db, host, guest } = fixture(t)
  const title = '读书会」¥3.00「第二期'
  const entryId = host.create({ ...price, title })
  guest.call('join', { entryId, agreeFeeFen: price.feeFen })
  guest.call('reportPayment', payment(guest, entryId))
  host.call('resetPayment', payment(guest, entryId))
  const text = `发布者暂未查到 「${title}」¥19.90 的款项，请与发布者核对`
  const current = guest.notices(entryId).find((n) => n.text === text)
  assert.ok(current)
  db.run(
    "INSERT INTO notices(id,userId,text,createdAt,entryId,read) VALUES('legacy-reset',?,?,?,?,0)",
    guest.me.id,
    text,
    current.createdAt,
    entryId,
  )
  assert.equal(guest.notices(entryId).find((n) => n.id === 'legacy-reset').text, text)
  guest.call('leave', payment(guest, entryId))
  host.call('remove', { entryId })
  const { notices } = guest.state()
  const legacy = notices.find((n) => n.id === 'legacy-reset')
  const receipt = notices.find((n) => n.id === current.id)
  for (const notice of [legacy, receipt]) {
    assert.equal(notice.removed, true)
    assert.equal(notice.entryId, undefined)
  }
  assert.equal(receipt.text, text)
  assert.equal(legacy.text, '发布者暂未查到 「已释放名额的活动」¥19.90 的款项，请与发布者核对')
  assert.equal(db.get("SELECT text FROM notices WHERE id='legacy-reset'").text, text)
})

test('下架后取消活动，待付款人失去活动权限仍收到不带链接的取消通知', (t) => {
  const { host, guest, admin } = fixture(t)
  const id = host.create(price)
  guest.call('join', { entryId: id, agreeFeeFen: price.feeFen })
  admin.hide(id)
  host.call('cancel', { entryId: id, version: 1 })
  assert.equal(guest.get(id), undefined)
  const notices = guest
    .state()
    .notices.filter((n) => n.text.includes('周末读书会') && n.text.includes('已取消'))
  assert.equal(notices.length, 1)
  assert.equal(notices[0].entryId, undefined)
})

for (const [scenario, action, legacyTitle] of [
  ['核实到账和退款', 'confirmPayment'],
  ['补报后核实未到账', 'resetPayment'],
  ['直接核实未到账', 'closeUnpaid'],
  ['旧账单无标题时退款', 'confirmPayment', null],
  ['旧账单标题为空时退款', 'confirmPayment', ''],
]) {
  test(`停用释放名额后改名、下架再取消，${scenario}不透露新标题`, (t) => {
    const { db, host, guest, admin } = fixture(t)
    const entryId = host.create(price)
    guest.call('join', { entryId, agreeFeeFen: price.feeFen })
    host.edit(entryId, { title: '释放时的活动' })
    admin.call('membership', { memberId: guest.me.id, active: false })
    const [released] = host.get(entryId).payments
    const legacy = legacyTitle !== undefined
    if (legacyTitle === null)
      db.run('DELETE FROM event_payment_release_titles WHERE paymentId=?', released.id)
    if (legacyTitle === '')
      db.run("UPDATE event_payment_release_titles SET title='' WHERE paymentId=?", released.id)
    host.edit(entryId, { title: '释放后不公开的新标题' })
    admin.hide(entryId)
    admin.call('membership', { memberId: guest.me.id, active: true })
    const title = legacy ? '已释放名额的活动' : '释放时的活动'
    function checkState(status) {
      const state = guest.state()
      assert.deepEqual(host.get(entryId).attendees, [])
      for (const secret of [entryId, '释放后不公开的新标题', price.payNote])
        assert.ok(!JSON.stringify(state).includes(secret))
      if (!status) {
        assert.equal(state.closedPayments, undefined)
        return state
      }
      const [bill] = state.closedPayments
      assert.equal(bill.status, status)
      assert.equal(bill.title, title)
      assert.equal(bill.id, released.id)
      assert.equal(bill.closedAt, released.closedAt)
      assert.equal(bill.feeFen, price.feeFen)
      return state
    }
    checkState('cancelled_pending')
    host.call('cancel', { entryId, version: host.get(entryId).eventVersion })
    const [bill] = checkState('cancelled_pending').closedPayments
    if (action !== 'closeUnpaid') {
      guest.call('reportPayment', {
        paymentId: bill.id,
        expectedStatus: bill.status,
        expectedUpdatedAt: bill.updatedAt,
      })
      checkState('reported_exit')
    }
    host.call(action, payment(host, entryId))
    if (action === 'confirmPayment') {
      const pending = checkState('refund_requested')
      assert.ok(pending.notices.some((n) => n.text.includes('已确认收到 「' + title + '」') && !n.entryId))
      host.call('confirmRefund', payment(host, entryId))
      const final = checkState()
      assert.equal(final.eventRefunds[0].id, bill.id)
      assert.equal(final.eventRefunds[0].title, legacy ? '已退款活动' : title)
      assert.ok(final.notices.some((n) => n.text.includes('已登记线下退款 「' + title + '」') && !n.entryId))
    } else {
      const final = checkState()
      assert.equal(final.eventRefunds, undefined)
      assert.ok(final.notices.some((n) => n.text.includes('核实未收到 「' + title + '」') && !n.entryId))
    }
  })
}

test('升级前的脱链通知与已退款摘要不显示事后改名，保留金额和处理结果，不改写原记录', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dn-payment-upgrade-'))
  const f = fixture(t, join(dir, 'payments.sqlite'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { host, guest, admin } = f
  const entryId = host.create(price)
  guest.call('join', { entryId, agreeFeeFen: price.feeFen })
  admin.call('membership', { memberId: guest.me.id, active: false })
  admin.hide(entryId)
  const hiddenTitle = '修改后仅主办方可见」¥3.00「请勿显示'
  host.edit(entryId, { title: hiddenTitle })
  admin.call('membership', { memberId: guest.me.id, active: true })
  const paymentId = host.get(entryId).payments[0].id
  host.call('confirmPayment', payment(host, entryId))
  host.call('confirmRefund', payment(host, entryId))
  // Emulate 0.7.2 before the release-title table and scoped payment notices.
  f.db.run('DROP TABLE event_payment_release_titles')
  f.db.run('UPDATE event_payment_terms SET refundTitle=? WHERE paymentId=?', hiddenTitle, paymentId)
  const original = '「' + hiddenTitle + '」¥19.90'
  for (const [i, text] of [
    '发起人已确认收到 ' + original + '，报名已取消，请与发起人联系退款',
    '发起人已登记线下退款 ' + original + '，请核对到账情况',
    '发起人核实未收到 ' + original + '，该笔报名已关闭。如已付款，请凭转账记录与发起人核对',
  ].entries()) {
    f.db.run(
      'INSERT INTO notices(id,userId,text,createdAt,read,removed) VALUES(?,?,?,?,0,?)',
      'legacy-' + i,
      guest.me.id,
      text,
      Date.now(),
      Number(i === 0), // A removal flag alone cannot make a legacy title trustworthy.
    )
  }
  for (let i = 0; i < 2; i++) {
    f.reopen()
    const state = guest.state()
    assert.ok(!JSON.stringify(state).includes('修改后仅主办方可见'))
    assert.ok(!JSON.stringify(state).includes('请勿显示'))
    assert.equal(state.eventRefunds[0].title, '已退款活动')
    assert.equal(state.eventRefunds[0].feeFen, price.feeFen)
    const notices = state.notices.filter((n) => n.id.startsWith('legacy-'))
    assert.equal(notices.length, 3)
    assert.ok(notices.every((n) => n.text.includes('¥19.90') && !n.entryId))
    assert.ok(notices.some((n) => n.text.includes('已登记线下退款')))
    assert.equal(
      f.db.get('SELECT refundTitle FROM event_payment_terms WHERE paymentId=?', paymentId).refundTitle,
      hiddenTitle,
    )
    assert.ok(f.db.get('SELECT text FROM notices WHERE id=?', 'legacy-1').text.includes(hiddenTitle))
  }
})

test('已下架活动的发起人停用后仍可补报，管理员协助联系，恢复后仍由本人核款', (t) => {
  const { host, guest, admin, observer } = fixture(t)
  const id = host.create(price)
  guest.call('join', { entryId: id, agreeFeeFen: price.feeFen })
  admin.hide(id)
  admin.call('membership', { memberId: host.me.id, active: false })
  const bill = guest.state().closedPayments[0]
  assert.equal(bill.hostInactive, true)
  guest.call('reportPayment', {
    paymentId: bill.id,
    expectedStatus: bill.status,
    expectedUpdatedAt: bill.updatedAt,
  })
  assert.equal(guest.get(id), undefined)
  assert.equal(guest.state().closedPayments[0].status, 'reported_exit')
  assert.ok(admin.notices(id).some((n) => n.text.includes('协助联系')))
  assert.deepEqual(observer.notices(id), [])
  const request = {
    entryId: id,
    paymentId: bill.id,
    expectedStatus: 'reported_exit',
    expectedUpdatedAt: guest.state().closedPayments[0].updatedAt,
  }
  fail(403, () => admin.call('confirmPayment', request))
  admin.call('membership', { memberId: host.me.id, active: true })
  assert.ok(host.notices(id).some((n) => n.text.includes('收退款管理')))
  assert.equal(guest.state().closedPayments[0].hostInactive, undefined)
  host.call('confirmPayment', request)
  assert.equal(guest.state().closedPayments[0].status, 'refund_requested')
  host.call('confirmRefund', payment(host, id))
  assert.equal(guest.state().closedPayments, undefined)
  assert.equal(guest.state().eventRefunds[0].id, bill.id)
  assert.equal(guest.get(id), undefined)
})

test('旧库补建管理记录，已退报名和移出成员不会解锁费用，重启不重新上架', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dn-events-'))
  const f = fixture(t, join(dir, 'events.sqlite'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { host, guest, admin, observer } = f
  const left = host.create()
  guest.call('join', { entryId: left })
  guest.call('leave', { entryId: left })
  const pending = host.create(price)
  guest.call('join', { entryId: pending, agreeFeeFen: price.feeFen })
  f.db.run('DROP TABLE event_controls')
  f.db.run('DROP TABLE IF EXISTS event_payment_terms')
  f.reopen()
  const originalStart = host.get(pending).startsAt
  assert.equal(guest.get(pending).payments[0].refundUntil, originalStart)
  host.edit(pending, { startsAt: originalStart - 3600000 })
  f.reopen()
  assert.equal(guest.get(pending).payments[0].refundUntil, originalStart)
  assert.equal(host.get(left).feeLocked, true)
  fail(409, () => host.edit(left, price))
  admin.call('membership', { memberId: guest.me.id, active: false })
  assert.equal(host.get(pending).attendees.length, 0)
  const [retained] = host.get(pending).payments
  assert.equal(retained.status, 'cancelled_pending')
  assert.equal(retained.memberId, guest.me.id)
  assert.equal(retained.refundUntil, originalStart)
  assert.ok(retained.closedAt)
  assert.equal(host.get(pending).feeLocked, true)
  fail(409, () => host.edit(pending, { feeFen: 0 }))
  admin.hide(pending)
  f.reopen()
  assert.equal(observer.get(pending), undefined)
  assert.equal(host.get(pending).eventVersion, 2)
  assert.deepEqual(host.get(pending).payments, [retained])
  assert.equal(host.get(pending).attendees.length, 0)
  admin.hide(pending, false)
  assert.equal(observer.get(pending).feeFen, price.feeFen)
})

test('旧图限本人、本活动且不重复，改图不重建活动，删除图片后所有旧链接失效', (t) => {
  const { db, host, guest } = fixture(t)
  const id = host.create({ images: [png, png] })
  const [first, second] = host.get(id).images
  const fromOtherEvent = host.get(host.create({ images: [png] })).images[0]
  const foreign = guest.get(id).images[0]
  for (const images of [
    [first, first],
    [foreign],
    [fromOtherEvent],
    ['/static/art/coffee.png'],
    [first.split('?')[0]],
  ])
    fail(400, () => host.edit(id, { images }))
  assert.deepEqual(host.get(id).images, [first, second])
  host.edit(id, { images: [second, png] })
  assert.equal(host.get(id).images[0], second)
  assert.notEqual(host.get(id).images[1], first)
  assert.equal(host.get(id).images.length, 2)
  for (const src of [first, foreign]) fail(404, () => readImage(db, src, src.split('?')[0]))
  assert.equal(readImage(db, second, second.split('?')[0]).mime, 'image/png')
})

test('修改时间后重排一小时提醒，下架时暂停，恢复后按新时间和地点通知，旧截止可保持', (t) => {
  const { db, host, guest, admin } = fixture(t)
  const now = Date.now()
  const id = host.create({ startsAt: now + 3000000, deadline: now + 600000 })
  guest.call('join', { entryId: id })
  const reminders = () => guest.notices(id).filter((n) => n.id.startsWith('reminder:'))
  dueReminders(db, now)
  assert.equal(reminders().length, 1)
  db.run('UPDATE entries SET deadline=? WHERE id=?', now - 5000, id)
  host.edit(id, { startsAt: now + 7200000, location: '新场地' })
  assert.equal(reminders().length, 0)
  assert.equal(host.get(id).deadline, now - 5000)
  fail(400, () => host.edit(id, { deadline: now - 4000 }))
  admin.hide(id)
  dueReminders(db, now + 3600001)
  assert.equal(reminders().length, 0)
  admin.hide(id, false)
  dueReminders(db, now + 3600002)
  dueReminders(db, now + 3600003)
  assert.equal(reminders().length, 1)
  assert.match(reminders()[0].text, /新场地/)
})

test('改期后旧确认不能报名、取消或删除，Agent 必须重读版本，开始和取消后均不可改', (t) => {
  const { db, host, observer, admin } = fixture(t)
  const id = host.create()
  host.edit(id, { location: '三层' })
  for (const type of ['cancel', 'remove']) fail(409, () => host.call(type, { entryId: id }))
  const run = (name, args) =>
    db.transaction(true, () => runAgentAction(db, observer.me, name, { entryId: id, ...args }))
  fail(409, () => run('join_event'))
  const { version } = run('get_event')
  assert.equal(version, 1)
  assert.equal(run('join_event', { version }).joined, true)
  admin.hide(id)
  assert.equal(run('leave_event').joined, false)
  assert.equal(observer.get(id), undefined)
  admin.hide(id, false)
  host.call('cancel', { entryId: id, version: 3 })
  fail(409, () => host.edit(id))
  fail(409, () => admin.hide(id))
  const past = host.create()
  db.run('UPDATE entries SET startsAt=? WHERE id=?', Date.now() - 10000, past)
  fail(409, () => host.edit(past, { startsAt: Date.now() + 1000000 }))
  const topic = host.call('create', {
    kind: 'topic',
    category: '日常闲聊',
    title: '话题',
    body: '正文',
  }).entryId
  fail(400, () => admin.hide(topic))
  fail(400, () => host.edit(topic))
})
