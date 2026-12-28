import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase, blankSeed } from '../server/database.mjs'
import { authenticated, login } from '../server/community.mjs'
import { bootstrap } from '../server/access.mjs'
import { currentAgent, manageAgentKeys } from '../server/agent-keys.mjs'
import { executeAgent } from '../server/agent.mjs'
import { ApiError } from '../server/input.mjs'

const now = Date.UTC(2030, 3, 5)
const created = { title: '周末散步', location: '创营东门', startsAt: '2030-04-20 14:00' }
const day = 86400000
const denied = (fn, status) => assert.throws(fn, (e) => e instanceof ApiError && e.status === status)

function scenario(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const transaction = (fn) => sql.transaction(true, fn)
  const credential = (p) => 'Bearer ' + p.token
  const shared = { shared: true }
  const enter = (input) => transaction(() => login(sql, input, shared))
  const act = (user, type, data) =>
    transaction(() => authenticated(sql, credential(user), { type, ...data }, shared))
  const activation = 'a'.repeat(24)
  transaction(() => bootstrap(sql, activation))
  const admin = enter({ invite: activation, name: '发起人' })
  const member = enter({ invite: act(admin, 'invite').invite, name: '小夏' })
  const manage = (user, input) => transaction(() => manageAgentKeys(sql, credential(user), input))
  const issue = (scopes = ['events:create', 'events:read'], user = member) =>
    manage(user, { action: 'create', name: '活动助手', scopes, days: 7, requestId: crypto.randomUUID() })
  const call = (agent, name, args = {}) => executeAgent(sql, transaction, credential(agent), name, args)
  return { sql, admin, member, credential, act, enter, manage, issue, call }
}

test('Agent 仅属于授权成员，令牌原文只返回一次，与用户会话分开', (t) => {
  const { sql, admin, member, credential, act, manage, issue, call } = scenario(t)
  const grant = issue()
  assert.ok(/^dn_agent_[A-Za-z0-9_-]{43}$/.test(grant.token))
  assert.ok(!JSON.stringify(sql.all('SELECT * FROM agent_keys')).includes(grant.token))
  assert.ok(!JSON.stringify(authenticated(sql, credential(member))).includes('活动助手'))
  const list = manage(member, { action: 'list' })
  assert.ok(!list.token && !list.keys[0].hash && !list.keys[0].token)
  assert.equal(manage(admin, { action: 'list' }).keys.length, 0)
  denied(() => manage(admin, { action: 'revoke', id: list.keys[0].id }), 404)
  denied(() => manage(grant, { action: 'list' }), 401)
  denied(() => call(member, 'agent_info'), 401)
  denied(() => act(grant, 'invite'), 401)
  denied(() => issue(['membership']), 400)
  denied(() => issue([]), 400)
  denied(
    () =>
      manage(admin, {
        action: 'create',
        requestId: crypto.randomUUID(),
        name: 'X',
        scopes: ['events:create'],
        days: 7,
        memberId: member.state.me.id,
      }),
    400,
  )
  assert.equal(call(grant, 'agent_info').data.name, '小夏')
  assert.equal(manage(member, { action: 'list' }).keys[0].lastUsedAt, now)
  denied(() => call(grant, 'create_post', { kind: 'note', body: '无权限' }), 403)
  denied(() => call(grant, 'create_event', { ...created, authorId: admin.state.me.id }), 400)
  denied(() => call(grant, 'membership', {}), 404)
  const event = call(grant, 'create_event', created)
  assert.ok(event.changed && event.remind)
  assert.equal(sql.get('SELECT authorId FROM entries').authorId, member.state.me.id)
  const detail = call(grant, 'get_event', { entryId: event.data.entryId }).data
  assert.ok(!detail.attendees && !detail.members && !detail.notices && !detail.authorId)
  manage(member, { action: 'revoke', id: list.keys[0].id })
  denied(() => call(grant, 'create_event', created), 401)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_receipts').n, 0)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM entries').n, 1)
})

test('预览、事务失败无副作用，显式幂等键按令牌隔离，重复写入不重发提醒', (t) => {
  const { sql, call, issue } = scenario(t)
  const grant = issue()
  const body = { ...created, idempotencyKey: 'spring-day:1' }
  const preview = call(grant, 'create_event', { ...body, dryRun: true })
  assert.equal(preview.data.preview.capacity, 12)
  assert.ok(!preview.changed && !preview.data.entryId)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM entries').n, 0)
  const run = sql.run
  sql.run = (query, ...params) => {
    if (query.startsWith('INSERT INTO agent_receipts')) throw new Error('simulated insert failure')
    return run(query, ...params)
  }
  assert.throws(() => call(grant, 'create_event', body), /simulated insert failure/)
  sql.run = run
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM entries').n, 0)
  const first = call(grant, 'create_event', body)
  const replay = call(grant, 'create_event', {
    dryRun: false,
    ...Object.fromEntries(Object.entries(body).reverse()),
  })
  assert.equal(first.data.entryId, replay.data.entryId)
  assert.ok(replay.data.replayed && !replay.changed && !replay.remind)
  denied(() => call(grant, 'create_event', { ...body, location: '其他地点' }), 409)
  assert.notEqual(call(issue(), 'create_event', body).data.entryId, first.data.entryId)
  t.mock.timers.tick(day)
  assert.ok(call(grant, 'create_event', body).changed)
  const auto = call(grant, 'create_event', created)
  assert.equal(call(grant, 'create_event', created).data.entryId, auto.data.entryId)
  t.mock.timers.tick(120000)
  assert.ok(call(grant, 'create_event', created).changed)
})

test('成员停用、恢复登录和过期立即阻断 Agent，普通换机保留授权', (t) => {
  const { admin, member, act, enter, call, issue } = scenario(t)
  const memberId = member.state.me.id
  const first = issue()
  enter({ invite: act(member, 'deviceCode').invite })
  assert.equal(call(first, 'agent_info').data.name, '小夏')
  act(admin, 'membership', { memberId, active: false })
  denied(() => call(first, 'agent_info'), 401)
  act(admin, 'membership', { memberId, active: true })
  denied(() => call(first, 'agent_info'), 401)
  const second = issue()
  const recovered = enter({ invite: act(admin, 'invite', { memberId }).invite })
  denied(() => call(second, 'agent_info'), 401)
  const third = issue(['events:read'], recovered)
  t.mock.timers.tick(7 * day)
  denied(() => call(third, 'list_events'), 401)
})

test('丢失创建响应后的重试不再发令牌，撤销后也不会重新授权', (t) => {
  const { manage, admin, member } = scenario(t)
  const input = {
    action: 'create',
    name: '🌱'.repeat(32),
    scopes: ['events:read'],
    days: 7,
    requestId: crypto.randomUUID(),
  }
  const { keys } = manage(member, input)
  denied(() => manage(member, input), 409)
  assert.equal(manage(member, { action: 'list' }).keys.length, 1)
  assert.equal(manage(admin, input).keys.length, 1)
  manage(member, { action: 'revoke', id: keys[0].id })
  denied(() => manage(member, input), 409)
  assert.equal(manage(member, { action: 'list' }).keys.length, 0)
})

test('旧的退出请求不能覆盖成员手动重新报名，首尾空格不影响去重', (t) => {
  const { issue, call, member, act } = scenario(t)
  const agent = issue(['events:create', 'events:rsvp', 'events:read'])
  const { entryId } = call(agent, 'create_event', created).data
  const padded = { entryId: ' ' + entryId + ' ' }
  assert.ok(call(agent, 'join_event', padded).changed)
  assert.ok(call(agent, 'join_event', { entryId }).data.replayed)
  assert.ok(call(agent, 'leave_event', { entryId }).changed)
  act(member, 'join', { entryId })
  denied(() => call(agent, 'leave_event', padded), 409)
  assert.equal(call(agent, 'get_event', { entryId }).data.joined, true)
})

test('删除父评论后 Agent 和社区对回复显示相同的删除标记', (t) => {
  const { issue, call, member, act } = scenario(t)
  const agent = issue(['posts:read', 'posts:create', 'comments:create'])
  const { entryId } = call(agent, 'create_post', { kind: 'note', body: '分享' }).data
  const { commentId } = call(agent, 'comment', { entryId, body: '第一条' }).data
  call(agent, 'comment', { entryId, body: '回复', replyTo: commentId })
  const { state } = act(member, 'removeComment', { commentId })
  assert.equal(state.comments[0].replyTo, 'deleted')
  assert.equal(call(agent, 'get_post', { entryId }).data.comments[0].replyTo, 'deleted')
})

test('报名、退出再报名和评论预览遵循成员规则，不重复产生通知', (t) => {
  const { sql, issue, call, admin, member, act, credential } = scenario(t)
  const host = issue(['events:create'], admin)
  const agent = issue(['events:rsvp', 'comments:create'])
  const { entryId } = call(host, 'create_event', created).data
  const count = () => sql.get('SELECT count(*) AS n FROM notices WHERE userId=?', admin.state.me.id).n
  const initial = count()
  for (const name of ['comment', 'join_event']) {
    const beforePreview = count()
    const args = { entryId, ...(name === 'comment' ? { body: '感兴趣' } : {}) }
    assert.ok(call(agent, name, { ...args, dryRun: true }).data.dryRun)
    assert.equal(count(), beforePreview)
    const saved = call(agent, name, args)
    assert.ok(saved.changed)
    assert.equal(call(agent, name, args).data.replayed, true)
  }
  assert.equal(count(), initial + 2)
  assert.ok(call(agent, 'leave_event', { entryId }).changed)
  denied(() => call(agent, 'join_event', { entryId }), 409)
  assert.ok(call(agent, 'join_event', { entryId, idempotencyKey: 'new-join-intent' }).changed)
  assert.equal(count(), initial + 4)
  const data = authenticated(sql, credential(admin)).state
  assert.deepEqual(data.entries[0].attendees, [member.state.me.id])
  assert.equal(data.comments.length, 1)
  denied(() => call(agent, 'get_event', { entryId }), 403)
  assert.equal(currentAgent(sql, credential(host)).me.role, 'member')
  act(admin, 'cancel', { entryId })
  denied(() => call(agent, 'join_event', { entryId, idempotencyKey: 'new-intent' }), 409)
})
