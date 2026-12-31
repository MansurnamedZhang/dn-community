import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { authenticated, startSession } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'
import { listenLoopback } from './loopback.mjs'

const post = { type: 'create', kind: 'topic', category: '邻里互助', title: '设备使用', body: '二楼投影仪' }
const feedback = { ...post, type: 'createTopic', topicType: 'feedback' }
const note = { type: 'create', kind: 'note', category: '日常闲聊', body: '分享一个好消息' }
const find = (state, id) => state.entries.find((e) => e.id === id)
const reject = (fn, status) =>
  assert.throws(fn, status ? { status } : (error) => error.status >= 400 && error.status < 500)

function fixture(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  function as(id) {
    const auth = 'Bearer ' + startSession(sql, id, Date.now()).token
    const send = (input) => sql.transaction(!!input, () => authenticated(sql, auth, input))
    const state = () => send().state
    const read = (entryId) => find(state(), entryId)
    return {
      send,
      state,
      read,
      notices: (id) => state().notices.filter((n) => n.entryId === id),
      create: (topicType) => send({ ...post, topicType }).entryId,
      comment: (entryId) => send({ type: 'comment', entryId, body: '试试切换信号源' }).commentId,
      respond: (entryId, enabled) => send({ type: 'topicRespond', entryId, enabled }),
      follow: (entryId, mode) => send({ type: 'topicFollow', entryId, mode }),
    }
  }
  return { sql, as, admin: as('admin'), author: as('member'), other: as('other') }
}

test('旧讨论首次写小结由作者操作，与置顶共享版本且保留原文', (t) => {
  const { admin, author, other } = fixture(t)
  const entryId = 'desk'
  const original = other.read(entryId)
  assert.equal(original.topic, undefined)
  assert.equal(author.state().topicTools, true)
  const update = { type: 'topicSummary', entryId, version: 0, summary: '结' }
  author.follow(entryId, 'result')
  for (const user of [admin, author]) reject(() => user.send(update), 403)
  for (const summary of [null, '  ', '字'.repeat(501)]) reject(() => other.send({ ...update, summary }), 400)
  for (const version of [undefined, '0', -1]) reject(() => other.send({ ...update, version }), 409)
  other.send(update)
  const first = author.read(entryId)
  assert.equal(first.engagement.summary, '结')
  assert.ok(first.engagement.updatedAt > 0)
  assert.equal(author.notices(entryId).length, 1)
  assert.equal(first.topic.version, 1)
  const pin = { type: 'topicPin', entryId, pinned: true, version: 0 }
  reject(() => admin.send(pin), 409)
  admin.send({ ...pin, version: 1 })
  reject(() => other.send({ ...update, version: 1, summary: '过期修改' }), 409)
  const summary = '答'.repeat(499) + '💡'
  other.send({ ...update, version: 2, summary })
  const current = admin.read(entryId)
  assert.equal(current.engagement.summary, summary)
  assert.equal(current.body, original.body)
  assert.ok(current.topic.pinnedAt)
  assert.equal(current.topic.version, 3)
})

test('管理员认领待处理反馈会推进状态，其他管理员不能抢占或代为释放', (t) => {
  const { sql, as, admin, author, other } = fixture(t)
  sql.run("UPDATE members SET role='admin' WHERE id='yu'")
  const second = as('yu')
  const entryId = author.create('feedback')
  const claim = { type: 'topicClaim', entryId, version: 0, claimed: true }
  for (const user of [author, other]) reject(() => user.send(claim), 403)
  reject(() => admin.send({ ...claim, claimed: 'false' }), 400)
  admin.send(claim)
  const first = other.read(entryId)
  assert.equal(first.engagement.handlerId, 'admin')
  assert.equal(first.topic.status, 'processing')
  assert.equal(first.topic.version, 1)
  for (const claimed of [true, false]) reject(() => second.send({ ...claim, version: 1, claimed }))
  const progress = { type: 'topicProgress', entryId, status: 'processing', note: '检查输入源' }
  reject(() => admin.send({ ...progress, version: 0 }), 409)
  admin.send({ ...progress, version: 1 })
  reject(() => admin.send({ ...claim, claimed: false, version: 1 }), 409)
  admin.send({ ...claim, claimed: false, version: 2 })
  assert.equal(author.read(entryId).engagement?.handlerId, undefined)
  second.send({ ...claim, version: 3 })
  assert.equal(author.read(entryId).engagement.handlerId, 'yu')
  assert.equal(author.read(entryId).topic.version, 4)
})

test('仅提问者可采纳本帖他人的回答，取消或删除已采纳回答会重开问题', (t) => {
  const { admin, author, other } = fixture(t)
  const entryId = author.create('help')
  const commentId = other.comment(entryId)
  const own = author.comment(entryId)
  const unrelated = other.comment(author.create('help'))
  const accept = { type: 'topicAccept', entryId, version: 0, commentId }
  other.follow(entryId, 'result')
  for (const user of [admin, other]) reject(() => user.send(accept), 403)
  for (const id of [own, unrelated, 'missing', null, undefined])
    reject(() => author.send({ ...accept, commentId: id }))
  const checkAnswer = (version, status, acceptedId) => {
    const entry = admin.read(entryId)
    assert.equal(entry.topic.version, version)
    assert.equal(entry.topic.status, status)
    assert.equal(entry.engagement?.acceptedId, acceptedId)
  }
  author.send(accept)
  checkAnswer(1, 'resolved', commentId)
  assert.equal(other.notices(entryId).length, 1)
  reject(() => author.send({ ...accept, commentId: '' }), 409)
  author.send({ ...accept, version: 1, commentId: '' })
  checkAnswer(2, 'seeking')
  author.send({ ...accept, version: 2 })
  author.send({ type: 'removeComment', commentId: own })
  checkAnswer(3, 'resolved', commentId)
  other.send({ type: 'removeComment', commentId })
  checkAnswer(4, 'seeking')
  reject(() => author.send({ ...accept, version: 4 }))
})

test('注销答主会清理已采纳回答与招募意向', (t) => {
  const { sql, as, author } = fixture(t)
  const answerer = as('yu')
  const entryId = author.create('help')
  const recruit = author.create('recruit')
  const commentId = answerer.comment(entryId)
  author.send({ type: 'topicAccept', entryId, version: 0, commentId })
  answerer.respond(recruit, true)
  assert.deepEqual(author.read(recruit).engagement.interestIds, ['yu'])
  answerer.send({ type: 'closeAccount', memberId: 'yu', confirmation: '确认注销' })
  assert.equal(author.read(entryId).engagement?.acceptedId, undefined)
  assert.equal(author.read(entryId).topic.status, 'seeking')
  const timeline = author.read(entryId).topic.updates
  assert.equal(timeline.at(-1).actorId, '')
  assert.equal(timeline.at(-1).status, 'seeking')
  assert.ok(!timeline.some((u) => u.actorId === 'yu'))
  assert.ok(!sql.get('SELECT 1 FROM notice_actors WHERE actorId=?', 'yu'))
  assert.equal(author.read(recruit).engagement?.interestIds, undefined)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('反馈仅汇总，招募意向只给作者看，同一成员在另一会话可查看并撤回自己的响应', (t) => {
  const { as, admin, author, other } = fixture(t)
  const second = as('other')
  const reader = as('yu')
  for (const type of ['feedback', 'recruit']) {
    const id = author.create(type)
    reject(() => author.respond(id, true))
    reject(() => other.respond(id, 'true'), 400)
    other.respond(id, true)
    second.respond(id, true)
    assert.equal(second.read(id).engagement.responded, true)
    if (type === 'feedback') assert.equal(second.read(id).engagement.follow, 'result')
    assert.equal(reader.read(id).engagement?.responded, undefined)
    reader.respond(id, true)
    for (const user of [admin, author, other, reader]) {
      const entry = user.read(id)
      assert.equal(entry.topic.version, 0)
      assert.equal(entry.engagement.responseCount, 2)
      if (type === 'recruit' && user === author)
        assert.deepEqual(entry.engagement.interestIds.slice().sort(), ['other', 'yu'])
      else assert.equal(entry.engagement.interestIds, undefined)
    }
    second.respond(id, false)
    assert.equal(other.read(id).engagement?.responded, undefined)
    assert.equal(author.read(id).engagement.responseCount, 1)
    if (type === 'recruit') assert.deepEqual(author.read(id).engagement.interestIds, ['yu'])
  }
})

test('已结束、双向拉黑、成员停用后都不能新增响应', (t) => {
  const { admin, author, other } = fixture(t)
  for (const [type, status] of [
    ['feedback', 'resolved'],
    ['recruit', 'closed'],
  ]) {
    const entryId = author.create(type)
    admin.send({ type: 'topicProgress', entryId, version: 0, status })
    reject(() => other.respond(entryId, true))
    assert.equal(author.read(entryId).engagement?.responseCount, undefined)
  }
  const id = author.create('recruit')
  for (const [user, memberId] of [
    [author, 'other'],
    [other, 'member'],
  ]) {
    other.follow(id, 'progress')
    other.respond(id, true)
    const block = { type: 'blockMember', memberId, blocked: true }
    user.send(block)
    reject(() => other.respond(id, true))
    reject(() => other.follow(id, 'result'))
    user.send({ ...block, blocked: false })
    assert.equal(author.read(id).engagement?.interestIds, undefined)
    assert.equal(other.read(id).engagement?.follow, undefined)
  }
  for (const memberId of ['member', 'other']) {
    other.follow(id, 'progress')
    other.respond(id, true)
    const disable = { type: 'membership', memberId, active: false }
    admin.send(disable)
    reject(() => other.respond(id, true))
    admin.send({ ...disable, active: true })
    assert.equal(author.read(id).engagement?.interestIds, undefined)
    assert.equal(other.read(id).engagement?.follow, undefined)
  }
  other.respond(id, true)
  assert.deepEqual(author.read(id).engagement.interestIds, ['other'])
})

test('进展订阅包含结果，仅结果订阅跳过普通进展，作者兼订阅者去重且不提醒操作者', (t) => {
  const { admin, author, other, as } = fixture(t)
  const result = as('yu')
  const entryId = author.create('feedback')
  reject(() => other.follow(entryId, 'all'), 400)
  for (const user of [admin, author, other]) user.follow(entryId, 'progress')
  assert.equal(as('other').read(entryId).engagement.follow, 'progress')
  assert.equal(result.read(entryId).engagement?.follow, undefined)
  result.follow(entryId, 'result')
  assert.equal(result.read(entryId).engagement.follow, 'result')
  const counts = () => [author, other, result, admin].map((user) => user.notices(entryId).length)
  assert.deepEqual(counts(), [0, 0, 0, 1])
  const progress = { type: 'topicProgress', entryId, version: 0, status: 'processing' }
  admin.send(progress)
  assert.deepEqual(counts(), [1, 1, 0, 1])
  admin.send({ ...progress, version: 1, note: '收到备件' })
  assert.deepEqual(counts(), [2, 2, 0, 1])
  admin.send({ ...progress, version: 2, status: 'resolved' })
  assert.deepEqual(counts(), [3, 3, 1, 1])
  other.follow(entryId, 'off')
  assert.equal(as('other').read(entryId).engagement?.follow, undefined)
  admin.send({ ...progress, version: 3 })
  // A reopening changes the previously announced result.
  assert.deepEqual(counts(), [4, 3, 2, 1])
  admin.send({ ...progress, version: 4, note: '重新检查中' })
  assert.deepEqual(counts(), [5, 3, 2, 1])
})

test('日常讨论、反馈、互助、招募与非话题不能混用工具', (t) => {
  const { admin, author, other } = fixture(t)
  for (const type of ['discussion', 'feedback', 'help', 'recruit', 'note', 'event']) {
    const entryId =
      type === 'event' ? 'lake' : type === 'note' ? author.send(note).entryId : author.create(type)
    const base = { entryId, version: 0 }
    if (type !== 'discussion') reject(() => author.send({ ...base, type: 'topicSummary', summary: '小结' }))
    if (type !== 'feedback') reject(() => admin.send({ ...base, type: 'topicClaim', claimed: true }))
    if (type !== 'help') {
      const commentId = other.comment(entryId)
      reject(() => author.send({ ...base, type: 'topicAccept', commentId }))
    }
    if (!['feedback', 'recruit'].includes(type)) reject(() => other.respond(entryId, true))
    if (['event', 'note'].includes(type)) reject(() => other.follow(entryId, 'result'))
  }
})

test('话题和动态的发布标识只对本人可见，同一账号跨端重试不重发且校验内容', (t) => {
  const { as, admin, author, other } = fixture(t)
  const second = as('member')
  for (const clientPostId of ['a'.repeat(15), 'a'.repeat(81), 'a'.repeat(16) + '/', 123, null])
    reject(() => author.send({ ...post, clientPostId }), 400)
  for (const [input, clientPostId] of [
    [post, 'Abc_0123456789-Z'],
    [feedback, 'f'.repeat(80)],
    [note, 'n'.repeat(16)],
  ]) {
    const request = { ...input, clientPostId }
    const { entryId } = author.send(request)
    assert.equal(second.send(request).entryId, entryId)
    assert.equal(second.read(entryId).clientPostId, clientPostId)
    for (const user of [admin, other]) assert.equal(user.read(entryId).clientPostId, undefined)
    reject(() => second.send({ ...request, body: '变更正文' }), 409)
    assert.equal(author.state().entries.filter((e) => e.clientPostId === clientPostId).length, 1)
    if (input === feedback) assert.equal(admin.notices(entryId).length, 1)
    const another = other.send(request).entryId
    assert.notEqual(another, entryId)
    assert.equal(author.read(another).clientPostId, undefined)
  }
})

test('图片参与发帖内容校验，带图重试不重复保存，删除后重放也不能恢复原帖', (t) => {
  const { sql, author } = fixture(t)
  const png =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const input = { ...note, images: [png], clientPostId: 'photo_1234567890' }
  const { entryId } = author.send(input)
  assert.equal(author.send(input).entryId, entryId)
  assert.equal(sql.get('SELECT count(*) AS n FROM images WHERE entryId=?', entryId).n, 1)
  reject(() => author.send({ ...input, images: [] }), 409)
  author.send({ type: 'remove', entryId })
  reject(() => author.send(input), 409)
  assert.equal(author.read(entryId), undefined)
  assert.equal(sql.get('SELECT 1 FROM images WHERE entryId=?', entryId), undefined)
})

test('并发重发只创建一帖，同版本认领与置顶只提交一次', async (t) => {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const request = async (body, token) => {
    const response = await fetch(origin + (token ? '/api/action' : '/api/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    })
    return { status: response.status, data: await response.json() }
  }
  const author = (await request({ demo: 'member' })).data.token
  const admin = (await request({ demo: 'admin' })).data.token
  const publish = () => request({ ...feedback, clientPostId: 'retry_1234567890' }, author)
  const [a, b] = await Promise.all([publish(), publish()])
  assert.deepEqual([a.status, b.status], [200, 200])
  const { entryId } = a.data
  assert.ok(entryId)
  assert.equal(b.data.entryId, entryId)
  const responses = await Promise.all([
    request({ type: 'topicClaim', entryId, claimed: true, version: 0 }, admin),
    request({ type: 'topicPin', entryId, pinned: true, version: 0 }, admin),
  ])
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
  const { state } = (await publish()).data
  const entry = find(state, entryId)
  assert.equal(state.entries.filter((e) => e.clientPostId === 'retry_1234567890').length, 1)
  assert.equal(entry.topic.version, 1)
  const claimed = responses[0].status === 200
  assert.equal(entry.engagement?.handlerId, claimed ? 'admin' : undefined)
  assert.equal(entry.topic.status, claimed ? 'processing' : 'pending')
  assert.equal(Boolean(entry.topic.pinnedAt), !claimed)
})

test('拉黑、恢复和停用均不暴露同感成员，撤回和注销仍会清理本人回应', (t) => {
  const { admin, author, other, as } = fixture(t)
  const id = author.create('feedback')
  const user = as('yu')
  user.respond(id, true)
  other.respond(id, true)
  const count = () => author.read(id).engagement?.responseCount ?? 0
  assert.equal(count(), 2)
  const block = (blocked) => author.send({ type: 'blockMember', memberId: 'other', blocked })
  block(true)
  assert.equal(count(), 2)
  assert.equal(other.read(id).engagement.follow, undefined)
  const n = author.notices(id).length
  other.comment(id)
  other.send({ type: 'like', entryId: id })
  assert.equal(author.notices(id).length, n)
  other.respond(id, false)
  assert.equal(count(), 1)
  reject(() => other.respond(id, true), 403)
  block(false)
  other.respond(id, true)
  for (const active of [false, true]) {
    admin.send({ type: 'membership', memberId: 'other', active })
    assert.equal(count(), 2)
  }
  user.send({ type: 'closeAccount', memberId: 'yu', confirmation: '确认注销' })
  assert.equal(count(), 1)
})

test('普通进度重开时清除采纳，删除回答后重开仍可再次采纳', (t) => {
  const { admin, author, other } = fixture(t)
  const entryId = author.create('help')
  const commentId = other.comment(entryId)
  const accept = (version, commentId) => author.send({ type: 'topicAccept', version, entryId, commentId })
  accept(0, commentId)
  admin.send({ type: 'topicProgress', entryId, version: 1, status: 'seeking' })
  assert.equal(other.read(entryId).engagement?.acceptedId, undefined)
  accept(2, commentId)
  other.send({ type: 'removeComment', commentId })
  const second = other.comment(entryId)
  accept(4, second)
  const item = other.read(entryId)
  assert.equal(item.engagement.acceptedId, second)
  assert.deepEqual(
    item.topic.updates.map((u) => u.status),
    ['resolved', 'seeking', 'resolved', 'seeking', 'resolved'],
  )
})
