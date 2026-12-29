import assert from 'node:assert/strict'
import test from 'node:test'
import { chatAudience, chatRequest, chatSchema } from '../server/chat.mjs'
import { authenticated, login } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'

const group = { kind: 'event', targetId: 'coffee' }
const direct = (targetId) => ({ kind: 'direct', targetId })
const toA = direct('member')
const toB = direct('other')
const reject = (fn, status) => assert.throws(fn, { status })

function setup(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  let seq = 0
  function client(demo) {
    const auth = 'Bearer ' + login(sql, { demo }).token
    const act = (type, fields) => sql.transaction(true, () => authenticated(sql, auth, { type, ...fields }))
    const state = () => authenticated(sql, auth).state
    const chat = (room, op, fields) =>
      sql.transaction(true, () => chatRequest(sql, auth, { ...room, op, ...fields }).chat)
    return {
      act,
      state,
      chat,
      summary: (room) => state().chats.find((c) => c.kind === room.kind && c.targetId === room.targetId),
      send: (room, body) => chat(room, 'send', { body, clientId: 'message-' + ++seq }).id,
      block: (memberId, blocked = true) => act('blockMember', { memberId, blocked }),
      report: (room, messageId, fields) =>
        act('reportMessage', { ...room, messageId, reason: '冒充客服', ...fields }),
      resolve: (reportId, remove) => act('resolveChatReport', { reportId, remove }),
    }
  }
  return { sql, a: client('member'), b: client('other'), admin: client('admin') }
}

test('双向拦截私聊和分享，互相拉黑可分别解除，待同意和已同意的微信交换均作废', (t) => {
  const { sql, a, b, admin } = setup(t)
  reject(() => a.block('member'), 400)
  reject(() => a.block('other', 'false'), 400)
  reject(() => a.block('missing'), 404)
  const first = a.send(toB, '私聊里的历史')
  for (const accepted of [false, true]) {
    a.chat(toB, 'request', { wechat: 'wx_A_123' })
    const { requestId } = b.chat(toA, 'list').exchange
    if (accepted) b.chat(toA, 'accept', { wechat: 'wx_B_456', requestId })
    const before = b.summary(toA).exchangeVersion
    const blocked = a.block('other')
    assert.deepEqual(blocked[chatAudience].sort(), ['member', 'other'])
    assert.deepEqual(blocked.state.blockedIds, ['other'])
    assert.deepEqual(b.state().blockedIds, [])
    assert.deepEqual(b.state().unavailableDirectIds, ['member'])
    assert.deepEqual(admin.state().unavailableDirectIds, [])
    assert.equal(sql.get('SELECT * FROM chat_exchanges'), undefined)
    // Reinitializing an older database must also update its audience view.
    sql.run('DROP VIEW chat_audience')
    sql.run('CREATE VIEW chat_audience AS SELECT id AS roomId,firstUser AS userId FROM chat_rooms')
    for (const stmt of chatSchema.split(';')) if (stmt.trim()) sql.run(stmt)
    for (const [user, room] of [
      [a, toB],
      [b, toA],
    ]) {
      assert.equal(user.summary(room), undefined)
      assert.doesNotMatch(JSON.stringify(user.state()), /私聊里的历史|wx_A|wx_B/)
      for (const op of ['send', 'list', 'read', 'reveal', 'request', 'accept', 'withdraw', 'decline'])
        reject(
          () =>
            user.chat(room, op, {
              requestId,
              wechat: 'wx_X',
              through: first,
              body: '【活动分享】\n/pages/share?kind=event&id=coffee',
              clientId: 'share-key',
            }),
          403,
        )
      user.send(group, '活动群仍可发言')
    }
    reject(() => b.report(toA, first), 403)
    b.block('member')
    a.block('other', false)
    reject(() => a.chat(toB, 'list'), 403)
    b.block('member', false)
    assert.equal(a.chat(toB, 'list').exchange, undefined)
    assert.ok(b.summary(toA).exchangeVersion > before)
    reject(() => a.chat(toB, 'reveal', { requestId }), 403)
    reject(() => b.chat(toA, 'accept', { requestId, wechat: 'wx_B' }), 409)
    assert.equal(b.chat(toA, 'list').messages[0].body, '私聊里的历史')
  }
})

test('举报仅限真实可见的对方消息，审核不返回其他私聊、微信或系统消息', (t) => {
  const { a, b, admin } = setup(t)
  const hidden = a.send(toB, '其他上下文私密文本')
  const messageId = a.send(toB, '被举报消息原文')
  const request = a.chat(toB, 'request', { wechat: 'wx_personal_ABC' })
  const { requestId } = b.chat(toA, 'list').exchange
  b.chat(toA, 'accept', { requestId, wechat: 'wx_private_XYZ' })
  reject(() => admin.report(toA, hidden), 403)
  reject(() => b.report(toA, request.id), 404)
  reject(() => a.report(toB, messageId), 400)
  reject(() => b.report(toA, messageId + 100), 404)
  reject(() => b.report(toA, String(messageId)), 400)
  for (const reason of [' ', '字'.repeat(201)]) reject(() => b.report(toA, messageId, { reason }), 400)
  const receipt = b.report(toA, messageId, { body: '伪造文本', senderId: 'admin', reporterId: 'admin' })
  assert.deepEqual(receipt[chatAudience].sort(), ['admin', 'other'])
  assert.deepEqual(receipt.state.chatReports, [])
  assert.deepEqual(a.state().chatReports, [])
  reject(() => b.report(toA, messageId), 409)
  const queue = admin.state()
  const [report] = queue.chatReports
  assert.equal(queue.chatReports.length, 1)
  assert.deepEqual(
    { ...report },
    {
      id: report.id,
      createdAt: report.createdAt,
      kind: 'direct',
      messageId,
      senderId: 'member',
      reporterId: 'other',
      body: '被举报消息原文',
      reason: '冒充客服',
    },
  )
  assert.doesNotMatch(JSON.stringify(queue), /其他上下文私密文本|wx_personal|wx_private|伪造文本/)
  reject(() => b.resolve(report.id, true), 403)
  reject(() => admin.resolve(report.id, 'false'), 400)
  const resolved = admin.resolve(report.id, false)
  assert.deepEqual(resolved.state.chatReports, [])
  assert.doesNotMatch(JSON.stringify(resolved), /被举报消息原文|其他上下文私密文本/)
  assert.equal(a.chat(toB, 'list').messages[1].body, '被举报消息原文')
  assert.ok(b.state().notices.some((n) => n.text.includes('保留了相关消息')))
  reject(() => admin.resolve(report.id, true), 409)
  reject(() => b.report(toA, messageId), 409)
})

test('退群重入后不可举报旧消息，移除同步可见历史、未读与摘要，跨会话同号不受影响', (t) => {
  const { a, b, admin } = setup(t)
  const first = a.send(group, '入群前消息')
  const entryId = group.targetId
  reject(() => admin.report(group, first), 403)
  b.act('leave', { entryId })
  reject(() => b.report(group, first), 403)
  b.act('join', { entryId })
  reject(() => b.report(group, first), 404)
  admin.act('join', { entryId })
  const next = a.send(group, '应当撤下的消息')
  a.send(toB, '另一会话')
  assert.equal(a.send(toB, '同号不应移除'), next)
  b.report(group, next)
  admin.report(group, next)
  assert.equal(admin.state().chatReports.length, 2)
  const result = admin.resolve(admin.state().chatReports[0].id, true)
  assert.deepEqual(result.state.chatReports, [])
  assert.deepEqual(result[chatAudience].sort(), ['admin', 'member', 'other', 'qiu', 'susu'])
  assert.equal(b.summary(group).unread, 0)
  assert.equal(b.summary(group).preview, '该消息已移除')
  assert.deepEqual(b.summary(group).removedIds, [next])
  assert.equal(b.summary(toA).preview, '同号不应移除')
  assert.ok(a.state().notices.some((n) => n.text.includes('移除你的一条聊天消息')))
  assert.ok(b.state().notices.some((n) => n.text.includes('相关消息已移除')))
  for (const cursor of [{}, { before: next + 1 }, { after: first }]) {
    const page = b.chat(group, 'list', cursor)
    assert.equal(page.messages[0].removed, true)
    assert.doesNotMatch(JSON.stringify(page), /应当撤下的消息|入群前消息/)
  }
  reject(() => b.report(group, next), 404)
  b.act('leave', { entryId })
  b.act('join', { entryId })
  assert.equal(b.summary(group).removedIds, undefined)
  assert.deepEqual(b.chat(group, 'list').messages, [])
})
