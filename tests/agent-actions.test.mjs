import assert from 'node:assert/strict'
import test from 'node:test'
import { runAgentAction } from '../server/agent-actions.mjs'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { ApiError } from '../server/input.mjs'

const now = Date.parse('2028-01-01T00:00:00Z')
const outing = { title: ' 骑行 ', startsAt: '2028-02-29 10:30', location: ' 西湖 ' }
const topic = { title: '装备', body: ' 讨论装备 ' }
const member = (id) => ({ id, name: id + '-name', role: 'member', active: true })
const me = member('private-me')
const other = member('private-other')
const fails = (fn, status = 400) => assert.throws(fn, (e) => e instanceof ApiError && e.status === status)

function community(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', () => ({
    ...blankSeed(),
    members: [me, other].map((user) => ({
      ...user,
      avatar: 1,
      bio: 'private-bio',
      tags: [],
      offer: '',
      seek: '',
    })),
  }))
  t.after(() => sql.close())
  function run(name, args = {}, user = me) {
    // Mirror the caller's dry-run transaction, including rollback of notices.
    const rollback = new Error('preview')
    let result
    try {
      sql.transaction(true, () => {
        result = runAgentAction(sql, user, name, args)
        if (args.dryRun) throw rollback
      })
    } catch (error) {
      if (error !== rollback) throw error
    }
    return result
  }
  return { sql, run }
}

test('发布活动统一为北京时间，预览和正式回执的默认值一致', (t) => {
  const { run, sql } = community(t)
  const summary = {
    kind: 'event',
    title: '骑行',
    category: '兴趣生活',
    capacity: 12,
    location: '西湖',
    startsAt: '2028-02-29T10:30:00.000+08:00',
    deadline: '2028-02-29T10:30:00.000+08:00',
  }
  assert.deepEqual(run('create_event', { ...outing, dryRun: true }), {
    dryRun: true,
    preview: { ...summary, body: '' },
  })
  assert.deepEqual(run('list_events'), { items: [] })
  const { entryId, ...receipt } = run('create_event', outing)
  assert.deepEqual(receipt, summary)
  const saved = sql.get('SELECT * FROM entries WHERE id=?', entryId)
  assert.equal(saved.authorId, me.id)
  assert.equal(saved.startsAt, Date.parse('2028-02-29T02:30:00Z'))
  assert.equal(saved.deadline, saved.startsAt)
  const event = run('create_event', {
    ...outing,
    startsAt: '2028-02-28T21:30:00-05:00',
    deadline: '2028-02-29T01:00Z',
    category: '运动户外',
    capacity: 3,
  })
  assert.equal(event.startsAt, summary.startsAt)
  assert.equal(event.deadline, '2028-02-29T09:00:00.000+08:00')
  assert.equal(event.capacity, 3)
})

test('严格拒绝无效日期、模糊时区和违反社区发布规则的输入', (t) => {
  const { run } = community(t)
  for (const startsAt of [
    '2029-02-29 09:30',
    '2028-04-31T12:00:00+08:00',
    '2028-02-29 24:00',
    '2028-02-29T10:30',
    '2028-02-29T08:90:00Z',
    '2028-02-29T08:00+08:60',
    '2028-02-29T08:00:00.1234Z',
    '2028-02-29T08:00+0800',
    '2027-10-01 18:00',
    null,
    now + 50000,
  ])
    fails(() => run('create_event', { ...outing, startsAt }))
  for (const changes of [
    { location: ' ' },
    { title: '' },
    { capacity: 0 },
    { capacity: 501 },
    { capacity: '10' },
    { deadline: '2028-02-29 10:31' },
    { deadline: '2027-12-01 10:00' },
    { deadline: null },
    { category: '无效' },
    { category: null },
    { dryRun: 1 },
    { dryRun: true, capacity: 1.5 },
  ])
    fails(() => run('create_event', { ...outing, ...changes }))
  for (const args of [
    { body: '缺标题' },
    { title: '缺正文' },
    { kind: 'note', body: ' ' },
    { ...topic, kind: 'event' },
    { ...topic, kind: null },
    { ...topic, title: '字'.repeat(61) },
    { ...topic, body: '字'.repeat(2001) },
  ])
    fails(() => run('create_post', args))
  assert.deepEqual(run('list_events'), { items: [] })
  assert.deepEqual(run('list_posts'), { items: [] })
})

test('列表分流、排序、搜索和截断，详情按类型读取且不暴露身份或名单', (t) => {
  const { run, sql } = community(t)
  const { entryId } = run('create_event', outing, other)
  const earlier = run('create_event', { ...outing, startsAt: '2028-01-02 11:00' })
  run('join_event', { entryId }, other)
  sql.run('INSERT INTO likes VALUES(?,?)', entryId, other.id)
  assert.equal(run('list_events', { query: '西湖', limit: 1 }).items[0].entryId, earlier.entryId)
  t.mock.timers.setTime(Date.parse('2028-01-03T00:00Z'))
  assert.deepEqual(
    run('list_events').items.map((e) => e.entryId),
    [entryId],
  )
  assert.equal(run('list_events', { includePast: true }).items.length, 2)
  const detail = run('get_event', { entryId })
  assert.equal(detail.joined, false)
  assert.equal(detail.attendeeCount, 1)
  assert.equal(detail.likeCount, 1)
  assert.equal(detail.cancelled, false)
  assert.equal(run('get_event', { entryId }, other).joined, true)
  assert.doesNotMatch(JSON.stringify(detail), /private-|authorId|attendees|images|members|notices|reports/)
  fails(() => run('get_post', { entryId }), 404)
  fails(() => run('get_event', { entryId: 'missing' }), 404)

  assert.deepEqual(run('create_post', { ...topic, dryRun: true }), {
    dryRun: true,
    preview: { kind: 'topic', category: '日常闲聊', title: '装备', body: '讨论装备' },
  })
  assert.deepEqual(run('list_posts'), { items: [] })
  for (let i = 0; i < 12; i++) run('create_post', topic)
  const body = '🚲'.repeat(190) + 'SQL%_'
  const note = run('create_post', { kind: 'note', body }, other)
  const { items } = run('list_posts')
  assert.equal(items.length, 10)
  assert.equal(items[0].entryId, note.entryId)
  assert.equal(items[0].excerpt, '🚲'.repeat(180))
  assert.equal(items[0].body, undefined)
  assert.equal(run('list_posts', { query: 'sql%_' }).items.length, 1)
  assert.equal(run('list_posts', { query: '%' }).items.length, 1)
  assert.equal(run('list_posts', { limit: 30 }).items.length, 13)
  const post = run('get_post', { entryId: note.entryId })
  assert.equal(post.body, body)
  assert.doesNotMatch(
    JSON.stringify([post, items]),
    /private-|authorId|attendees|images|members|notices|reports/,
  )
  fails(() => run('get_event', { entryId: note.entryId }), 404)
})

test('评论回执仅含编号，预览无新编号和通知，回复须同帖，详情只含最近 20 条', (t) => {
  const { run, sql } = community(t)
  const { entryId } = run('create_post', topic, other)
  const args = { entryId, body: '留言' }
  assert.deepEqual(run('comment', { ...args, dryRun: true }), { dryRun: true, preview: args })
  assert.equal(sql.get('SELECT count(*) AS n FROM notices').n, 0)
  assert.equal(run('get_post', { entryId }).commentCount, 0)
  const first = run('comment', args)
  assert.ok(first.commentId)
  assert.deepEqual(first, { entryId, commentId: first.commentId })
  assert.equal(sql.get('SELECT userId FROM notices').userId, other.id)
  const second = run('create_post', topic)
  fails(() => run('comment', { ...args, entryId: second.entryId, replyTo: first.commentId }), 404)
  fails(() => run('comment', { ...args, body: '字'.repeat(501) }))
  for (let i = 1; i <= 21; i++) run('comment', { entryId, body: String(i), replyTo: first.commentId }, other)
  const detail = run('get_post', { entryId })
  assert.equal(detail.commentCount, 22)
  assert.equal(detail.comments.length, 20)
  assert.equal(detail.comments[0].body, '21')
  assert.equal(detail.comments[0].replyTo, first.commentId)
  assert.doesNotMatch(JSON.stringify(detail), /private-|authorId|members|notices/)
})

test('编辑仅限活跃原作者的帖子，预览和提交同样拒绝越权、篡改字段和版本冲突', (t) => {
  const { run } = community(t)
  const { entryId } = run('create_post', topic)
  const event = run('create_event', outing)
  const edit = { entryId, version: 0, body: '新正文' }
  const before = run('get_post', { entryId })
  assert.equal(before.mine, true)
  assert.equal(before.version, 0)
  assert.equal(run('get_post', { entryId }, other).mine, false)
  assert.equal(run('list_posts', {}, other).items[0].mine, false)
  for (const dryRun of [true, false]) {
    const input = { ...edit, dryRun }
    for (const actor of [other, { ...other, role: 'admin' }, { ...me, active: false }]) {
      fails(() => run('edit_post', input, actor), 403)
    }
    for (const id of [event.entryId, 'missing']) fails(() => run('edit_post', { ...input, entryId: id }), 404)
    fails(() => run('edit_post', { ...input, version: 1 }), 409)
    fails(() => run('edit_post', { entryId, version: 0, dryRun }))
    for (const patch of [
      { version: undefined },
      { version: '0' },
      { version: -1 },
      { title: '' },
      { body: ' ' },
      { category: null },
      { kind: 'topic' },
      { topicType: 'help' },
      { pinned: true },
      { video: null },
      { images: [] },
      { likes: [] },
    ]) {
      fails(() => run('edit_post', { ...input, ...patch }))
    }
  }
  assert.deepEqual(run('get_post', { entryId }), before)
})

test('动态可清空标题，分类和正文可独立更新，不改变内容时不增加版本', (t) => {
  const { run } = community(t)
  const { entryId } = run('create_post', { kind: 'note', ...topic })
  const edit = (version, patch) => run('edit_post', { entryId, version, ...patch })
  const summary = { entryId, kind: 'note', title: '', category: '日常闲聊', version: 1 }
  assert.deepEqual(edit(0, { title: '' }), summary)
  assert.deepEqual(edit(1, { body: topic.body }), summary)
  assert.deepEqual(edit(1, { category: '运动户外' }), { ...summary, category: '运动户外', version: 2 })
  fails(() => edit(1, { body: '旧草稿' }), 409)
  const post = run('get_post', { entryId })
  assert.equal(post.body, topic.body.trim())
  assert.equal(post.title, '')
  assert.equal(post.version, 2)
  const item = run('list_posts').items[0]
  assert.equal(item.version, 2)
  assert.equal(item.mine, true)
})

test('报名和退出只返回本人状态，预览回滚，满员、重复报名和已开始沿用社区规则', (t) => {
  const { run, sql } = community(t)
  const { entryId } = run('create_event', { ...outing, capacity: 1 }, other)
  const args = { entryId }
  fails(() => run('leave_event', args), 409)
  assert.deepEqual(run('join_event', { ...args, dryRun: true }), {
    dryRun: true,
    preview: { entryId, joined: true },
  })
  assert.equal(run('get_event', args).attendeeCount, 0)
  assert.deepEqual(run('join_event', args), { entryId, joined: true })
  fails(() => run('join_event', args), 409)
  fails(() => run('join_event', { ...args, dryRun: true }, other), 409)
  assert.deepEqual(run('leave_event', { ...args, dryRun: true }), {
    dryRun: true,
    preview: { entryId, joined: false },
  })
  assert.equal(run('get_event', args).joined, true)
  assert.deepEqual(run('leave_event', args), { entryId, joined: false })
  assert.equal(sql.get('SELECT count(*) AS n FROM notices').n, 2)
  t.mock.timers.setTime(Date.parse('2028-03-01T00:00Z'))
  fails(() => run('join_event', args), 409)
})

test('逐操作拒绝多余字段、伪造身份、管理操作以及参数类型错误', (t) => {
  const { run } = community(t)
  const { entryId } = run('create_event', outing)
  const post = run('create_post', topic)
  for (const [name, args] of Object.entries({
    list_events: {},
    list_posts: {},
    get_post: { entryId: post.entryId },
    get_event: { entryId },
    create_post: topic,
    edit_post: { entryId: post.entryId, version: 0, body: '更新' },
    create_event: outing,
    comment: { entryId, body: '留言' },
    join_event: { entryId },
    leave_event: { entryId },
  })) {
    for (const key of ['authorId', 'userId', 'role', 'memberId', 'type', 'images', '__proto__', 'unknown']) {
      fails(() => run(name, { ...args, [key]: 'x' }))
    }
  }
  for (const name of ['constructor', 'toString', 'invite', 'remove', 'cancel', 'membership'])
    fails(() => run(name))
  for (const args of [
    null,
    [],
    'abc',
    { query: 1 },
    { query: '字'.repeat(61) },
    { query: 'a\0b' },
    { includePast: 1 },
    { limit: null },
    { limit: 0 },
    { limit: 31 },
    { limit: 1.5 },
    { limit: '1' },
    { dryRun: false },
  ])
    fails(() => run('list_events', args))
  fails(() => run('list_posts', { includePast: false }))
  fails(() => run('get_event', { entryId: null }))
  fails(() => run('join_event', { entryId: post.entryId }))
  fails(() => run('comment', { entryId, body: '留言', dryRun: 'true' }))
})
