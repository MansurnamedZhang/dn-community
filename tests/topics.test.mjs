import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openDatabase } from '../server/database.mjs'
import { createServer } from '../server/app.mjs'
import { login, authenticated, applyAgentAction } from '../server/community.mjs'
import { seedData } from '../server/seed.mjs'
import { compareTopicPins, isTopicOpen, topicTypeOf } from '../src/lib/topics.ts'
import { listenLoopback } from './loopback.mjs'

const post = { kind: 'topic', category: '邻里互助', title: '共享空间', body: '二楼的设备' }
const find = (state, id) => state.entries.find((entry) => entry.id === id)
const fails = (status, call) => assert.throws(call, { status })
const pin = (entryId, version = 0, pinned = true) => ({ type: 'topicPin', entryId, version, pinned })
const progress = (entryId, version, status, note) => ({
  type: 'topicProgress',
  entryId,
  version,
  status,
  note,
})

function fixture(t, dbPath = ':memory:') {
  let sql = openDatabase(dbPath, seedData)
  t.after(() => sql.close())
  function as(demo) {
    const auth = 'Bearer ' + login(sql, { demo }).token
    const send = (action) => sql.transaction(!!action, () => authenticated(sql, auth, action))
    const state = () => send().state
    const read = (id) => find(state(), id)
    const create = (topicType, extra) => send({ type: 'create', ...post, topicType, ...extra }).entryId
    return { send, state, read, create }
  }
  return {
    admin: as('admin'),
    author: as('member'),
    other: as('other'),
    get db() {
      return sql
    },
    reopen() {
      sql.close()
      sql = openDatabase(dbPath, () => assert.fail('must not reseed an existing database'))
    },
  }
}

test('旧帖与普通讨论保持原样，首次置顶可在已有库创建扩展记录，撤销后保留版本', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dn-topic-test-'))
  // Close the SQLite handle before cleaning the Windows temporary directory.
  const f = fixture(t, join(dir, 'topics.sqlite'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { admin, other } = f
  f.db.run('DROP TABLE topic_updates')
  f.db.run('DROP TABLE topics')
  f.reopen()
  for (const id of ['desk', other.create(), other.create('discussion')]) {
    assert.equal(topicTypeOf(other.read(id)), 'discussion')
    assert.equal(other.read(id).topic, undefined)
    fails(403, () => other.send(pin(id)))
    fails(400, () => admin.send(progress(id, 0, 'resolved')))
    admin.send(pin(id))
    assert.ok(other.read(id).topic.pinnedAt)
    admin.send(pin(id, 1, false))
    assert.deepEqual(other.read(id).topic, { type: 'discussion', version: 2, updates: [] })
    fails(409, () => admin.send(pin(id, 0)))
  }
  const id = other.create('feedback')
  admin.send(progress(id, 0, 'processing', '检查中'))
  admin.send(pin(id, 1))
  const expected = other.read(id)
  f.reopen()
  assert.deepEqual(other.read(id), expected)
  assert.equal(f.db.all('PRAGMA foreign_key_check').length, 0)
})

test('发帖不接受伪造进度和置顶，活动与动态不参与话题管理，Agent 没有管理权限', (t) => {
  const { author, admin, db } = fixture(t)
  for (const extra of [{}, { topicType: 'discussion' }, { kind: 'note' }])
    fails(400, () => author.send({ ...post, ...extra, type: 'createTopic' }))
  for (const bad of [null, [], 'unknown', '__proto__', 1]) fails(400, () => author.create(bad))
  for (const key of ['topic', 'status', 'version', 'updates', 'pinnedAt', 'pinned'])
    fails(400, () => author.create('feedback', { [key]: 'forged' }))
  for (const [kind, id] of [
    ['event', 'lake'],
    ['note', 'beans'],
  ]) {
    fails(400, () => author.create('help', { kind }))
    fails(400, () => admin.send(pin(id)))
    fails(400, () => admin.send(progress(id, 0, 'processing')))
  }
  const id = author.create('help')
  fails(400, () => admin.send(pin(id, 0, 1)))
  fails(404, () => admin.send(pin('missing')))
  for (const action of [pin(id), progress(id, 0, 'resolved')])
    fails(403, () => applyAgentAction(db, admin.state().me, action))
  assert.equal(author.read(id).topic.version, 0)
})

test('反馈通知、同阶段记录、完成和重开保留历史，越权与旧版本不会写入', (t) => {
  const { admin, author, other } = fixture(t)
  const id = author.create('feedback')
  const notices = (user) => user.state().notices.filter((n) => n.entryId === id)
  const read = () => author.read(id).topic
  assert.equal(notices(admin).length, 1)
  assert.equal(notices(other).length, 0)
  assert.deepEqual(read(), { type: 'feedback', status: 'pending', version: 0, updates: [] })
  for (const user of [author, other]) fails(403, () => user.send(progress(id, 0, 'resolved')))
  for (const version of [undefined, '0', -1])
    fails(409, () => admin.send(progress(id, version, 'processing')))
  for (const status of ['seeking', 'closed', 'recruiting', null, 'pending'])
    fails(400, () => admin.send(progress(id, 0, status, '  ')))
  fails(400, () => admin.send(progress(id, 0, 'processing', '字'.repeat(201))))
  assert.equal(notices(author).length, 0)
  admin.send(progress(id, 0, 'processing', '  检查设备  '))
  fails(400, () => admin.send(progress(id, 1, 'pending', '撤销')))
  fails(400, () => admin.send(progress(id, 1, 'processing')))
  admin.send(progress(id, 1, 'processing', '已找到故障'))
  admin.send(progress(id, 2, 'resolved'))
  assert.equal(isTopicOpen(other.read(id)), false)
  admin.send(progress(id, 3, 'processing', '还需复查'))
  assert.ok(isTopicOpen(other.read(id)))
  assert.equal(read().version, 4)
  assert.equal(notices(author).length, 4)
  assert.equal(notices(other).length, 0)
  assert.deepEqual(
    read().updates.map((u) => u.note),
    ['检查设备', '已找到故障', '', '还需复查'],
  )
  assert.ok(read().updates.every((u) => u.actorId === 'admin' && u.createdAt > 0))
  admin.send({ type: 'membership', memberId: 'member', active: false })
  assert.equal(author.state().entries.length, 0)
  fails(403, () => author.send(progress(id, 4, 'resolved')))
})

test('互助与招募可由作者或管理员结束及重开，删除时清理置顶、进度和通知关联', (t) => {
  const { admin, author, other, db } = fixture(t)
  for (const [type, initial, final] of [
    ['help', 'seeking', 'resolved'],
    ['recruit', 'recruiting', 'closed'],
  ]) {
    const id = author.create(type)
    assert.equal(author.read(id).topic.status, initial)
    fails(403, () => other.send(progress(id, 0, final)))
    fails(400, () => author.send(progress(id, 0, 'processing')))
    author.send(progress(id, 0, final))
    assert.equal(author.read(id).topic.status, final)
    assert.ok(!author.state().notices.some((n) => n.entryId === id))
    admin.send(progress(id, 1, initial))
    admin.send(pin(id, 2))
    const notice = author.state().notices.find((n) => n.entryId === id)
    assert.equal(author.read(id).topic.status, initial)
    author.send({ type: 'remove', entryId: id, version: 3 })
    for (const table of ['topics', 'topic_updates'])
      assert.equal(db.get('SELECT 1 FROM ' + table + ' WHERE entryId=?', id), undefined)
    assert.equal(author.state().notices.find((n) => n.id === notice.id).removed, true)
    fails(404, () => admin.send(progress(id, 3, final)))
  }
})

test('置顶最多三条，按最近置顶优先，取消和删除都会释放位置', (t) => {
  const { admin, author } = fixture(t)
  const ids = ['feedback', 'discussion', 'help', 'recruit'].map((type) => author.create(type))
  const pins = () =>
    author
      .state()
      .entries.filter((e) => e.topic?.pinnedAt)
      .sort(compareTopicPins)
      .map((e) => e.id)
  for (const id of ids.slice(0, 3)) admin.send(pin(id))
  fails(409, () => admin.send(pin(ids[3])))
  fails(409, () => admin.send(pin(ids[0], 1)))
  assert.deepEqual(pins(), [ids[2], ids[1], ids[0]])
  admin.send(pin(ids[1], 1, false))
  admin.send(pin(ids[3]))
  author.send({ type: 'remove', entryId: ids[2], version: 1 })
  admin.send(pin(ids[1], 2))
  assert.deepEqual(pins(), [ids[1], ids[3], ids[0]])
})

test('删除确认期间有进度或置顶更新时，普通删除与举报移除都需要重新核实', (t) => {
  const { admin, author, other } = fixture(t)
  const id = author.send({ ...post, type: 'createTopic', topicType: 'feedback' }).entryId
  other.send({ type: 'report', entryId: id, reason: '内容重复' })
  const reportId = admin.state().reports.find((r) => r.entryId === id).id
  const remove = { type: 'remove', entryId: id }
  const resolve = { type: 'resolve', reportId, remove: true }
  admin.send(progress(id, 0, 'processing', '收到反馈'))
  for (const version of [undefined, 0]) {
    fails(409, () => author.send({ ...remove, version }))
    fails(409, () => admin.send({ ...resolve, version }))
  }
  assert.equal(author.read(id).topic.updates.length, 1)
  assert.ok(admin.state().reports.some((r) => r.id === reportId))
  admin.send({ ...resolve, version: 1 })
  assert.equal(author.read(id), undefined)
  const plain = author.create()
  admin.send(pin(plain))
  fails(409, () => author.send({ ...remove, entryId: plain }))
  author.send({ ...remove, entryId: plain, version: 1 })
  assert.equal(author.read(plain), undefined)
})

test('并发提交同一版本只成功一次，进度和通知与版本在一个事务提交', async (t) => {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const send = (path, body, token) =>
    fetch(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      body: JSON.stringify(body),
    })
  const token = async (demo) => (await (await send('login', { demo })).json()).token
  const author = await token('member')
  const admin = await token('admin')
  const { entryId } = await (
    await send('action', { ...post, type: 'create', topicType: 'feedback' }, author)
  ).json()
  const responses = await Promise.all(
    ['processing', 'resolved'].map((status) => send('action', progress(entryId, 0, status), admin)),
  )
  assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409])
  const { state } = await (await send('state', undefined, author)).json()
  const topic = find(state, entryId).topic
  assert.equal(topic.updates.length, 1)
  assert.equal(topic.version, 1)
  assert.equal(state.notices.filter((n) => n.entryId === entryId).length, 1)
})
