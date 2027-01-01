import assert from 'node:assert/strict'
import test from 'node:test'
import { chatRequest, chatSchema, chatSummaries } from '../server/chat.mjs'
import { authenticated, login } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'

const group = { kind: 'event', targetId: 'coffee' }
const toA = { kind: 'direct', targetId: 'member' }
const toB = { kind: 'direct', targetId: 'other' }
const reject = (fn, status) => assert.throws(fn, { status })

function setup(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  let seq = 0
  function client(demo) {
    const auth = 'Bearer ' + login(sql, { demo }).token
    const act = (type, fields) => sql.transaction(true, () => authenticated(sql, auth, { type, ...fields }))
    const chat = (room, op, fields) =>
      sql.transaction(true, () => chatRequest(sql, auth, { ...room, op, ...fields }))
    return {
      act,
      chat,
      list: (room, fields) => chat(room, 'list', fields).chat,
      send: (room, body, fields) =>
        chat(room, 'send', { body, echo: true, clientId: 'message-' + ++seq, ...fields }).chat.message,
      summary: (room) =>
        authenticated(sql, auth).state.chats.find(
          (s) => s.kind === room.kind && s.targetId === room.targetId,
        ),
      report: (messageId) => act('reportMessage', { ...group, messageId, reason: '测试违规' }),
    }
  }
  const admin = client('admin')
  const removeReported = () => {
    const [report] = admin.act('read').state.chatReports
    admin.act('resolveChatReport', { reportId: report.id, remove: true })
    return report
  }
  return { sql, a: client('member'), b: client('other'), admin, removeReported }
}

test('会话偏好只更新本人，不创建空私聊，也不改动未读或对方的偏好', (t) => {
  const { sql, a, b, admin } = setup(t)
  reject(() => a.chat(toB, 'prefs', { muted: true }), 404)
  assert.ok(!sql.get('SELECT 1 FROM chat_rooms WHERE entryId IS NULL'))
  reject(() => admin.chat(group, 'prefs', { pinned: true }), 403)
  b.send(toA, '未读消息')
  for (const fields of [{}, { muted: 1 }, { pinned: null }, { pinned: true, muted: 'false' }])
    reject(() => a.chat(toB, 'prefs', fields), 400)
  assert.deepEqual(a.chat(toB, 'prefs', { pinned: true, userId: 'other' }), {
    chat: { pinned: true, muted: false },
    recipients: ['member'],
  })
  assert.deepEqual(a.chat(toB, 'prefs', { muted: true }).chat, { pinned: true, muted: true })
  const summary = a.summary(toB)
  assert.equal(summary.unread, 1)
  assert.equal(summary.firstUnreadId, 1)
  assert.equal(summary.pinned, true)
  assert.equal(summary.muted, true)
  assert.ok(!('mentions' in summary))
  const peer = b.summary(toA)
  for (const key of ['pinned', 'muted', 'firstUnreadId', 'mentions']) assert.ok(!(key in peer))
  assert.deepEqual(a.chat(toB, 'prefs', { pinned: false }).chat, { pinned: false, muted: true })
  assert.ok(!('pinned' in a.summary(toB)))
  b.act('blockMember', { memberId: 'member', blocked: true })
  reject(() => a.chat(toB, 'prefs', { muted: false }), 403)
  reject(() => b.send(toA, '测试', { replyTo: 1 }), 403)
  reject(() => a.send(group, '测试', { mentionId: 'other' }), 422)
  reject(() => b.send(group, '测试', { mentionId: 'member' }), 422)
})

test('引用只认本房可见文本，拒绝系统消息、私聊提醒、冒充引用和无效群成员', (t) => {
  const { a, b } = setup(t)
  const message = a.send(toB, '原文' + '🌱'.repeat(998))
  const system = a.chat(toB, 'request', { wechat: 'wx_test' }).chat
  reject(() => b.send(toA, '私聊', { mentionId: 'member' }), 422)
  reject(() => b.send(group, '跨房', { replyTo: message.id }), 422)
  for (const replyTo of [null, '1', 0, -1, 1.5, system.id, 99])
    reject(() => b.send(toA, '错误引用', { replyTo }), 422)
  for (const mentionId of [null, ['other'], 'member', 'admin', 'missing', ' other '])
    reject(() => a.send(group, '错误提醒', { mentionId }), 422)
  const reply = b.send(toA, '回复', { replyTo: message.id, reply: { body: '伪造', senderId: 'admin' } })
  const original = { id: message.id, body: message.body, senderId: 'member' }
  assert.deepEqual(reply.reply, original)
  assert.deepEqual(a.list(toB, { after: system.id }).messages[0].reply, original)
  const last = a.send(toB, '再回复', { replyTo: reply.id })
  assert.deepEqual(last.reply, { id: reply.id, body: '回复', senderId: 'other' })
  assert.equal(a.list(group).lastId, 0)
  assert.doesNotMatch(JSON.stringify(b.list(toA)), /伪造|wx_test|replyTo|replySenderId/)
})

test('sendContext 强制携带引用或提醒，与 send 共用授权、入群版本和重试收据', (t) => {
  const { a, b, admin } = setup(t)
  const input = { body: '带上下文', clientId: 'context-01', echo: true }
  reject(() => a.chat(group, 'sendContext', input), 400)
  const mention = { ...input, mentionId: 'other' }
  reject(() => admin.chat(group, 'sendContext', mention), 403)
  reject(() => a.chat(group, 'sendContext', { ...mention, joinVersion: 99 }), 409)
  reject(() => a.chat(toB, 'sendContext', mention), 422)
  const sent = a.chat(group, 'sendContext', mention)
  assert.equal(sent.chat.id, 1)
  assert.equal(sent.chat.message.mentionId, 'other')
  assert.ok(sent.recipients.includes('other'))
  assert.deepEqual(a.chat(group, 'send', { ...mention, echo: false }), { chat: { id: 1 } })
  const combined = { ...input, replyTo: 1, mentionId: 'member' }
  const quoted = b.chat(group, 'sendContext', combined).chat.message
  assert.deepEqual(quoted.reply, { id: 1, senderId: 'member', body: input.body })
  assert.equal(quoted.mentionId, 'member')
  reject(() => b.chat(group, 'sendContext', { ...combined, replyTo: undefined }), 409)
  a.send(toB, '私聊原文')
  const direct = b.chat(toA, 'sendContext', { ...input, replyTo: 1 })
  assert.equal(direct.chat.message.reply.body, '私聊原文')
  a.act('blockMember', { memberId: 'other', blocked: true })
  reject(() => b.chat(toA, 'sendContext', { ...input, replyTo: 1 }), 403)
})

test('首次 list 显式启用 context 才提供未读位置，空私聊及只有本人发言均返回零', (t) => {
  const { a, b, admin } = setup(t)
  const page = { context: true }
  assert.equal(a.list(toB, page).firstUnreadId, 0)
  reject(() => admin.list(group, page), 403)
  const first = a.send(toB, '第一页以前的未读')
  assert.equal(a.list(toB, page).firstUnreadId, 0)
  for (let i = 0; i < 30; i++) b.send(toA, '本人消息')
  const initial = b.list(toA, page)
  assert.equal(initial.firstUnreadId, first.id)
  assert.ok(initial.messages.every((m) => m.id > first.id))
  for (const fields of [
    {},
    { context: 1 },
    { context: 'true' },
    { ...page, after: 0 },
    { ...page, before: 9 },
  ])
    assert.ok(!('firstUnreadId' in b.list(toA, fields)))
  b.chat(toA, 'read', { through: first.id })
  assert.equal(b.list(toA, page).firstUnreadId, 0)
})

test('重入不继承旧设置、引用或读标，引用按每位读者本次入群边界返回', (t) => {
  const { a, b } = setup(t)
  const entryId = group.targetId
  const { joinVersion } = b.list(group)
  b.chat(group, 'prefs', { pinned: true, muted: true, joinVersion })
  const original = a.send(group, '旧群私密正文', { mentionId: 'other' })
  b.act('leave', { entryId })
  reject(() => b.chat(group, 'prefs', { muted: false }), 403)
  reject(() => a.send(group, '已退出', { mentionId: 'other' }), 422)
  b.act('join', { entryId })
  assert.notEqual(b.list(group).joinVersion, joinVersion)
  assert.equal(b.list(group, { context: true }).firstUnreadId, 0)
  const fields = { replyTo: original.id, mentionId: 'other' }
  reject(() => b.send(group, '不可见', { replyTo: original.id }), 422)
  const reply = a.send(group, '新群正文', fields)
  assert.equal(a.list(group, { after: original.id }).messages[0].reply.body, original.body)
  const page = b.list(group, { after: 0, echo: true })
  assert.equal(page.messages.length, 1)
  assert.equal(page.messages[0].mentionId, 'other')
  assert.doesNotMatch(JSON.stringify(page), /旧群私密正文|reply/i)
  reject(() => b.chat(group, 'prefs', { pinned: true, joinVersion }), 409)
  reject(() => b.chat(group, 'read', { through: reply.id, joinVersion }), 409)
  const summary = b.summary(group)
  assert.ok(!('pinned' in summary) && !('muted' in summary))
  assert.equal(summary.unread, 1)
  assert.equal(summary.firstUnreadId, reply.id)
  assert.equal(b.list(group, { context: true }).firstUnreadId, reply.id)
  assert.equal(summary.mentions, 1)
  assert.deepEqual(b.chat(group, 'prefs', { muted: true }).chat, { pinned: false, muted: true })
})

test('举报仅送审当前正文，移除后引用不泄露，原请求重试按引用与提醒去重', (t) => {
  const { a, b, removeReported } = setup(t)
  const original = a.send(group, '不应泄露的原文')
  const fields = { replyTo: original.id, mentionId: 'member', clientId: 'quoted-001' }
  const reply = b.send(group, '回复正文', fields)
  for (const changed of [
    { replyTo: undefined },
    { replyTo: reply.id },
    { mentionId: 'qiu' },
    { mentionId: undefined },
  ])
    reject(() => b.send(group, reply.body, { ...fields, ...changed }), 409)
  b.report(original.id)
  removeReported()
  reject(() => b.send(group, '再发一次', { replyTo: original.id }), 422)
  const retry = b.chat(group, 'send', { ...fields, body: reply.body, echo: true })
  assert.ok(!retry.recipients)
  assert.equal(retry.chat.id, reply.id)
  assert.equal(retry.chat.message.mentionId, 'member')
  assert.doesNotMatch(JSON.stringify([retry, a.list(group), b.list(group)]), /不应泄露的原文|reply/i)
  assert.equal(a.summary(group).mentions, 1)
  a.report(reply.id)
  const report = removeReported()
  assert.equal(report.body, reply.body)
  assert.doesNotMatch(JSON.stringify(report), /mentionId|reply/i)
  assert.equal(a.summary(group).unread, 0)
  assert.ok(!('mentions' in a.summary(group)))
  assert.doesNotMatch(JSON.stringify(a.list(group).messages), /回复正文|mentionId|reply/i)
})

test('静音不丢未读，首条未读跨页跳过本人和移除项，部分已读同步扣减提醒', (t) => {
  const { a, b, removeReported } = setup(t)
  b.chat(group, 'prefs', { muted: true })
  b.send(group, '本人')
  const removed = a.send(group, '移除', { mentionId: 'other' })
  const first = a.send(group, '提醒', { mentionId: 'other' })
  b.send(group, '本人回复')
  const second = a.send(group, '文本 @other 不算提醒', { mentionId: 'qiu' })
  for (let i = 0; i < 31; i++) a.send(group, '继续', { replyTo: first.id })
  const last = a.send(group, '末条提醒', { mentionId: 'other' })
  b.report(removed.id)
  removeReported()
  const stats = () => {
    const { unread, firstUnreadId, mentions } = b.summary(group)
    assert.equal(b.list(group, { context: true }).firstUnreadId, firstUnreadId ?? 0)
    return [unread, firstUnreadId, mentions]
  }
  assert.deepEqual(stats(), [34, first.id, 2])
  assert.equal(b.list(group).messages[0].reply.body, first.body)
  b.chat(group, 'read', { through: first.id })
  b.chat(group, 'read', { through: removed.id })
  assert.deepEqual(stats(), [33, second.id, 1])
  b.chat(group, 'read', { through: last.id })
  assert.deepEqual(stats(), [0, undefined, undefined])
})

test('停用、退款申请和活动取消立即阻止操作与接收提醒', (t) => {
  const { a, b, admin } = setup(t)
  const denied = (room) => {
    assert.equal(b.summary(room), undefined)
    reject(() => b.chat(room, 'prefs', { pinned: true }), 403)
    reject(() => b.send(room, '回复', { replyTo: 1 }), 403)
    reject(() => b.list(room), 403)
  }
  a.send(group, '活动群')
  b.chat(group, 'prefs', { muted: true })
  admin.act('membership', { memberId: 'other', active: false })
  denied(group)
  reject(() => a.send(group, '已停用', { mentionId: 'other' }), 422)
  admin.act('membership', { memberId: 'other', active: true })
  b.act('join', { entryId: group.targetId })
  assert.ok(!('muted' in b.summary(group)))
  const { entryId } = a.act('create', {
    kind: 'event',
    title: '报名测试',
    category: '运动户外',
    location: '门口',
    capacity: 2,
    startsAt: Date.now() + 7200000,
    deadline: Date.now() + 3600000,
    feeFen: 100,
    payNote: '线下核对',
  })
  const bill = ({ state }) => {
    const [payment] = state.entries.find((e) => e.id === entryId).payments
    return {
      entryId,
      paymentId: payment.id,
      expectedStatus: payment.status,
      expectedUpdatedAt: payment.updatedAt,
    }
  }
  const paidRoom = { kind: 'event', targetId: entryId }
  const paid = a.act('confirmPayment', bill(b.act('join', { entryId, agreeFeeFen: 100 })))
  a.send(paidRoom, '已付款', { mentionId: 'other' })
  b.act('requestRefund', bill(paid))
  denied(paidRoom)
  reject(() => a.send(paidRoom, '退款中', { mentionId: 'other' }), 422)
  a.act('cancel', { entryId })
  reject(() => a.chat(paidRoom, 'prefs', { pinned: true }), 403)
  reject(() => a.send(paidRoom, '已取消', { replyTo: 1 }), 403)
})

test('旧库增量升级保留已读和消息，重复建表保留偏好与引用，删除房间时级联清理', (t) => {
  const { sql, a, b } = setup(t)
  const original = a.send(group, '旧消息')
  b.chat(group, 'read', { through: original.id })
  sql.run('DROP TABLE chat_message_context')
  sql.run('DROP TABLE chat_preferences')
  const migrate = () =>
    sql.transaction(true, () => {
      for (const statement of chatSchema.split(';')) if (statement.trim()) sql.run(statement)
    })
  migrate()
  assert.equal(b.summary(group).unread, 0)
  b.chat(group, 'prefs', { pinned: true })
  a.send(group, '新消息', { replyTo: original.id, mentionId: 'other' })
  migrate()
  const calls = []
  const summaries = chatSummaries(
    {
      all: (...args) => {
        calls.push(args[0])
        return sql.all(...args)
      },
    },
    'other',
  )
  assert.equal(calls.length, 1)
  assert.equal(summaries[0].targetId, group.targetId)
  assert.equal(summaries[0].pinned, true)
  assert.equal(summaries[0].mentions, 1)
  assert.equal(summaries[0].unread, 1)
  assert.equal(b.list(group).messages[1].reply.body, original.body)
  sql.run('DELETE FROM chat_rooms WHERE entryId=?', group.targetId)
  for (const table of ['chat_preferences', 'chat_message_context', 'chat_readers'])
    assert.ok(!sql.get('SELECT 1 FROM ' + table))
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('注销清理个人偏好和提醒，其他人的群回复不再显示已注销成员原文', (t) => {
  const { sql, a, b } = setup(t)
  const first = b.send(group, '保留的原文')
  const original = a.send(group, '注销者原文', { replyTo: first.id, mentionId: 'other' })
  b.send(group, '保留的回复', { replyTo: original.id, mentionId: 'member' })
  b.send(group, '保留的引用', { replyTo: first.id, mentionId: 'member' })
  a.chat(group, 'prefs', { muted: true })
  a.act('closeAccount', { memberId: 'member', confirmation: '确认注销' })
  const { messages } = b.list(group)
  assert.ok(messages[1].removed)
  assert.equal(messages[2].body, '保留的回复')
  assert.ok(!('reply' in messages[2]))
  assert.equal(messages[3].reply.body, first.body)
  assert.doesNotMatch(JSON.stringify(messages), /注销者原文|mentionId/)
  assert.ok(!sql.get('SELECT 1 FROM chat_preferences'))
  assert.ok(!sql.get('SELECT 1 FROM chat_message_context WHERE mentionId IS NOT NULL'))
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('注销后使用原编号补查已送达的提醒，不恢复已清理的身份', (t) => {
  const { a, b } = setup(t)
  const intent = { clientId: 'retry-closed-member', body: '一起出发', mentionId: 'member', echo: true }
  const sent = b.chat(group, 'sendContext', intent).chat
  a.act('closeAccount', { memberId: 'member', confirmation: '确认注销' })
  const current = b.list(group, { echo: true, pendingIds: [intent.clientId] })
  assert.deepEqual(current.matchedIds, [intent.clientId])
  assert.equal(current.messages.length, 1)
  assert.equal(current.messages[0].id, sent.id)
  assert.ok(!('mentionId' in current.messages[0]))
  // The stored recipient has been erased, so replay cannot safely compare it.
  reject(() => b.chat(group, 'sendContext', intent), 409)
  const check = b.list(group, { echo: true, after: sent.id, pendingIds: [intent.clientId] })
  assert.deepEqual(check.matchedIds, [intent.clientId])
  assert.deepEqual(check.messages, [])
  assert.equal(b.list(group).messages.length, 1)
})
