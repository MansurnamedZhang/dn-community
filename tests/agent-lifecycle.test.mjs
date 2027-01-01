import assert from 'node:assert/strict'
import test from 'node:test'
import { blankSeed, insertMember, openDatabase } from '../server/database.mjs'
import { digest } from '../server/access.mjs'
import { authenticated, startSession } from '../server/community.mjs'
import { currentAgent, manageAgentKeys } from '../server/agent-keys.mjs'
import { executeAgent } from '../server/agent.mjs'

const now = Date.UTC(2030, 3, 5)
const day = 86400000
const auth = (user) => 'Bearer ' + user.token
const denied = (fn, status) => assert.throws(fn, { status })
const post = { kind: 'note', body: '正文不应进入授权记录' }
const defaults = { name: '授权助手', scopes: ['posts:read', 'posts:create'], days: 90 }

function fixture(t) {
  t.mock.timers.enable({ apis: ['Date'], now })
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const tx = (fn) => sql.transaction(true, fn)
  const session = (id = crypto.randomUUID()) => {
    insertMember(sql, {
      id,
      name: '测试成员',
      role: 'member',
      active: true,
      avatar: 1,
      bio: '',
      tags: [],
      offer: '',
      seek: '',
    })
    return tx(() => startSession(sql, id, now))
  }
  const owner = session()
  const manage = (input, user = owner) => tx(() => manageAgentKeys(sql, auth(user), input))
  const list = () => manage({ action: 'list' })
  const create = (extra = {}, user) =>
    manage({ action: 'create', ...defaults, requestId: crypto.randomUUID(), ...extra }, user)
  const call = (key, name, args = {}) => executeAgent(sql, tx, auth(key), name, args)
  return { sql, tx, session, owner, manage, list, create, call }
}

test('旧授权默认保持原权限，暂停和恢复即时生效，跨成员或陈旧版本不能更改', (t) => {
  const { sql, session, owner, manage, list, call } = fixture(t)
  const old = { token: 'dn_agent_' + 'A'.repeat(43) }
  const id = 'legacy'
  const { scopes } = defaults
  sql.run(
    'INSERT INTO agent_keys VALUES(?,?,?,?,?,?,?,NULL)',
    id,
    owner.state.me.id,
    digest(old.token),
    '原授权',
    JSON.stringify(scopes),
    now,
    now + day,
  )
  assert.deepEqual(list().keys, [
    {
      id,
      name: '原授权',
      scopes,
      createdAt: now,
      expiresAt: now + day,
      lastUsedAt: null,
      revision: 0,
      paused: false,
      previewOnly: false,
    },
  ])
  assert.deepEqual(call(old, 'agent_info').data.scopes, scopes)
  denied(() => call(old, 'edit_post', { entryId: 'x', body: '修改', version: 0 }), 403)
  const pause = { action: 'pause', id, revision: 0 }
  denied(() => manage(pause, session()), 404)
  denied(() => manage(pause, old), 401)
  denied(() => manage({ ...pause, userId: owner.state.me.id }), 400)
  denied(() => manage({ action: 'pause', id }), 400)
  assert.equal(manage(pause).keys[0].paused, true)
  denied(() => currentAgent(sql, auth(old)), 401)
  denied(() => call(old, 'agent_info'), 401)
  denied(() => call(old, 'create_post', { ...post, dryRun: true }), 401)
  for (const action of ['pause', 'resume', 'revoke']) denied(() => manage({ ...pause, action }), 409)
  const update = {
    action: 'update',
    id,
    revision: 1,
    name: '阅读助手',
    scopes: ['posts:read'],
    previewOnly: false,
  }
  denied(() => manage({ ...update, revision: 0 }), 409)
  denied(() => manage({ ...update, days: 90 }), 400)
  const changed = manage(update).keys[0]
  assert.equal(changed.revision, 2)
  assert.equal(changed.paused, true)
  assert.equal(changed.expiresAt, now + day)
  const resumed = manage({ action: 'resume', id, revision: 2 }).keys[0]
  assert.equal(resumed.revision, 3)
  assert.equal(call(old, 'agent_info').data.agent, '阅读助手')
  denied(() => call(old, 'create_post', post), 403)
  denied(() => manage({ ...update, revision: 3, scopes }), 403)
  const revoked = manage({ action: 'revoke', id, revision: 3 })
  assert.equal(revoked.keys.length, 0)
  assert.deepEqual(
    revoked.history.map((x) => x.action),
    ['revoke', 'resume', 'update', 'pause'],
  )
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_key_controls').n, 0)
})

test('签发丢包后切回旧服务，未领取的新令牌无法使用，列表中的实际编号仍能撤销', (t) => {
  const { sql, owner, create, call } = fixture(t)
  const requestId = crypto.randomUUID()
  const ownerId = owner.state.me.id
  const issued = create({ requestId })
  const legacyId = digest(ownerId + '/' + requestId)
  assert.notEqual(issued.issuedId, legacyId)
  assert.equal(sql.get('SELECT id FROM agent_keys WHERE hash=?', digest(issued.token)), undefined)
  const row = sql.get('SELECT id FROM agent_keys WHERE userId=? AND expiresAt>?', ownerId, Date.now())
  assert.equal(row.id, issued.issuedId)
  assert.equal(sql.run('DELETE FROM agent_keys WHERE userId=? AND id=?', ownerId, row.id).changes, 1)
  denied(() => call(issued, 'agent_info'), 401)
})

test('只认原始摘要的旧服务不能使用新版授权，恢复和仅预览保留管控', (t) => {
  const { sql, manage, create, call } = fixture(t)
  const legacyLookup = (agent) => sql.get('SELECT id FROM agent_keys WHERE hash=?', digest(agent.token))
  const agent = create()
  const id = agent.issuedId
  assert.equal(legacyLookup(agent), undefined)
  assert.equal(call(agent, 'agent_info').data.agent, defaults.name)
  manage({ action: 'pause', id, revision: 0 })
  assert.equal(legacyLookup(agent), undefined)
  denied(() => call(agent, 'agent_info'), 401)
  manage({ action: 'resume', id, revision: 1 })
  assert.equal(legacyLookup(agent), undefined)
  assert.equal(call(agent, 'agent_info').data.agent, defaults.name)
  const { name, scopes } = defaults
  manage({ action: 'update', id, revision: 2, name, scopes, previewOnly: true })
  assert.equal(legacyLookup(agent), undefined)
  manage({ action: 'pause', id, revision: 3 })
  denied(() => call(agent, 'agent_info'), 401)
  manage({ action: 'resume', id, revision: 4 })
  assert.equal(legacyLookup(agent), undefined)
  assert.equal(call(agent, 'agent_info').data.previewOnly, true)
  const preview = create({ previewOnly: true })
  assert.equal(legacyLookup(preview), undefined)
  sql.run('DELETE FROM agent_key_controls WHERE keyId=?', preview.issuedId)
  denied(() => call(preview, 'agent_info'), 401)
  denied(() => manage({ action: 'resume', id: preview.issuedId, revision: 0 }), 404)
  manage({ action: 'revoke', id: preview.issuedId })
})

test('旧请求按原始编号找回，过期后复用同一请求编号不能让旧操作修改新授权', (t) => {
  const { sql, owner, manage, create, call } = fixture(t)
  const requestId = crypto.randomUUID()
  const requestHash = digest(owner.state.me.id + '/' + requestId)
  const lookup = () => manage({ action: 'list', requestId })
  sql.run('INSERT INTO agent_issue_requests VALUES(?,?)', requestHash, now + day)
  assert.equal(lookup().issuedId, requestHash)
  denied(() => create({ requestId }), 409)
  t.mock.timers.tick(day)
  assert.equal(lookup().issuedId, undefined)
  const first = create({ requestId, days: 7 })
  assert.equal(first.issuedId, first.keys[0].id)
  assert.notEqual(first.issuedId, requestHash)
  assert.equal(lookup().issuedId, first.issuedId)
  t.mock.timers.tick(7 * day)
  const next = create({ requestId, days: 7 })
  assert.notEqual(next.issuedId, first.issuedId)
  assert.equal(next.issuedId, next.keys[0].id)
  assert.equal(lookup().issuedId, next.issuedId)
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_issue_ids').n, 1)
  for (const id of [requestHash, first.issuedId]) {
    denied(() => manage({ action: 'pause', id, revision: 0 }), 404)
    denied(() => manage({ action: 'revoke', id }), 404)
  }
  denied(() => call(first, 'agent_info'), 401)
  assert.equal(call(next, 'agent_info').data.agent, defaults.name)
  manage({ action: 'revoke', id: next.issuedId })
  assert.equal(lookup().issuedId, next.issuedId)
  denied(() => create({ requestId }), 409)
})

test('仅预览拒绝真实写入和旧回执，预览不修改状态，不能原地升级权限', (t) => {
  const { sql, manage, list, create, call } = fixture(t)
  for (const extra of [{ previewOnly: 1 }, { days: 60 }, { scopes: ['posts:edit'] }, { revision: 0 }]) {
    denied(() => create(extra), 400)
  }
  const agent = create({ previewOnly: true })
  const { id, name, scopes } = agent.keys[0]
  for (const input of [post, { ...post, dryRun: false }]) denied(() => call(agent, 'create_post', input), 403)
  assert.equal(call(agent, 'create_post', { ...post, dryRun: true }).data.dryRun, true)
  assert.equal(list().keys[0].lastUsedAt, null)
  assert.equal(sql.get('SELECT count(*) AS n FROM entries').n, 0)
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_receipts').n, 0)
  assert.equal(call(agent, 'agent_info').data.previewOnly, true)
  assert.deepEqual(call(agent, 'list_posts').data.items, [])
  const update = { action: 'update', id, name, scopes, revision: 0 }
  denied(() => manage(update), 400)
  denied(() => manage({ ...update, previewOnly: false }), 403)
  denied(() => manage({ ...update, previewOnly: true, scopes: [...scopes, 'posts:edit'] }), 403)
  assert.equal(list().history.length, 1)
  const full = create()
  call(full, 'create_post', post)
  manage({ ...update, id: full.keys[0].id, previewOnly: true })
  denied(() => call(full, 'create_post', post), 403)
  assert.deepEqual(
    list().history.map((x) => x.action),
    ['update', 'create_post', 'create', 'create'],
  )
})

test('满额换发保留暂停状态，失败整体回滚，重试仅可查到本人的新编号', (t) => {
  const { sql, session, manage, list, create, call } = fixture(t)
  const first = create({ previewOnly: true })
  const { id } = first.keys[0]
  for (let i = 1; i < 10; i++) create({ name: '其他助手' + i })
  denied(() => create(), 409)
  const before = manage({ action: 'pause', id, revision: 0 })
  const rotate = {
    action: 'rotate',
    id,
    revision: 1,
    name: '新助手',
    scopes: ['posts:read', 'posts:edit'],
    days: 30,
    requestId: crypto.randomUUID(),
    previewOnly: false,
  }
  denied(() => manage({ ...rotate, revision: 0 }), 409)
  denied(() => manage({ ...rotate, previewOnly: undefined }), 400)
  denied(() => manage({ ...rotate, scopes: ['posts:edit'] }), 400)
  denied(() => manage({ ...rotate, requestId: 'bad' }), 400)
  denied(() => manage(rotate, session()), 404)
  const run = sql.run
  sql.run = (query, ...params) => {
    if (query.startsWith('INSERT INTO agent_history')) throw new Error('模拟记录失败')
    return run(query, ...params)
  }
  assert.throws(() => manage(rotate), /模拟记录失败/)
  sql.run = run
  assert.deepEqual(list(), before)
  assert.equal(manage({ action: 'list', requestId: rotate.requestId }).issuedId, undefined)
  const issued = manage(rotate)
  const replacement = issued.keys[0]
  assert.equal(issued.issuedId, replacement.id)
  assert.equal(sql.get('SELECT id FROM agent_keys WHERE hash=?', digest(issued.token)), undefined)
  assert.equal(replacement.paused, true)
  assert.equal(replacement.previewOnly, false)
  assert.equal(replacement.revision, 0)
  assert.equal(replacement.expiresAt, now + 30 * day)
  assert.equal(issued.keys.length, 10)
  assert.deepEqual(
    issued.keys.slice(1),
    before.keys.filter((key) => key.id !== id),
  )
  denied(() => call(first, 'agent_info'), 401)
  denied(() => call(issued, 'agent_info'), 401)
  denied(() => manage(rotate), 409)
  denied(() => manage({ ...rotate, id: replacement.id, revision: 0 }), 409)
  const recover = { action: 'list', requestId: rotate.requestId }
  assert.deepEqual(manage(recover), { keys: issued.keys, history: issued.history, issuedId: replacement.id })
  assert.deepEqual(manage(recover, session()), { keys: [], history: [] })
  manage({ action: 'resume', id: replacement.id, revision: 0 })
  assert.deepEqual(call(issued, 'agent_info').data.scopes, rotate.scopes)
  manage({ action: 'revoke', id: replacement.id })
  denied(() => manage(rotate), 409)
  assert.equal(manage(recover).issuedId, replacement.id)
  assert.equal(list().keys.length, 9)
})

test('换发立即作废使用中的旧令牌与回执，旧编号不会撤销新令牌', (t) => {
  const { sql, create, manage, call } = fixture(t)
  const requestId = crypto.randomUUID()
  const old = create({ requestId })
  const id = old.keys[0].id
  call(old, 'create_post', post)
  const rotate = { ...defaults, action: 'rotate', id, revision: 0, previewOnly: false, requestId }
  denied(() => manage(rotate), 409)
  assert.equal(call(old, 'create_post', post).data.replayed, true)
  const next = manage({ ...rotate, requestId: crypto.randomUUID() })
  assert.notEqual(next.keys[0].id, id)
  assert.equal(next.history[0].keyId, next.keys[0].id)
  assert.equal(next.history[0].action, 'rotate')
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_receipts').n, 0)
  denied(() => call(old, 'agent_info'), 401)
  denied(() => manage({ action: 'revoke', id }), 404)
  assert.equal(call(next, 'agent_info').data.agent, defaults.name)
})

test('只存一次成功写入的动作与授权标识，撤销后可查，普通快照、其他成员和注销后均不可见', (t) => {
  const { sql, session, tx, owner, manage, list, create, call } = fixture(t)
  const agent = create({ scopes: ['posts:read', 'posts:create', 'posts:edit'] })
  const { id } = agent.keys[0]
  const { entryId } = call(agent, 'create_post', post).data
  assert.equal(call(agent, 'create_post', post).data.replayed, true)
  const edit = { entryId, version: 0, body: '修改后的内容', idempotencyKey: 'edit-secret-key' }
  call(agent, 'edit_post', { ...edit, dryRun: true })
  call(agent, 'edit_post', edit)
  assert.equal(call(agent, 'edit_post', edit).data.replayed, true)
  denied(() => call(agent, 'edit_post', { ...edit, idempotencyKey: 'other-key' }), 409)
  const same = call(agent, 'edit_post', { entryId, version: 1, body: edit.body })
  assert.ok(!same.changed)
  call(agent, 'get_post', { entryId })
  manage({ action: 'revoke', id })
  const expected = ['revoke', 'edit_post', 'create_post', 'create'].map((action) => ({
    keyId: id,
    name: '授权助手',
    action,
    at: now,
  }))
  assert.deepEqual(
    list().history.map((row) => ({ ...row })),
    expected,
  )
  assert.deepEqual(
    sql.all('SELECT * FROM agent_history ORDER BY rowid DESC').map((row) => ({ ...row })),
    expected.map((item) => ({ ...item, userId: owner.state.me.id })),
  )
  assert.doesNotMatch(JSON.stringify(authenticated(sql, auth(owner))), /授权助手|dn_agent_|edit-secret-key/)
  assert.deepEqual(manage({ action: 'list' }, session()).history, [])
  create()
  tx(() =>
    authenticated(
      sql,
      auth(owner),
      {
        type: 'closeAccount',
        confirmation: '确认注销',
        memberId: owner.state.me.id,
      },
      { shared: true },
    ),
  )
  for (const table of ['agent_keys', 'agent_key_controls', 'agent_history', 'agent_receipts']) {
    assert.equal(sql.get('SELECT count(*) AS n FROM ' + table).n, 0)
  }
})

test('同一毫秒的记录也可正确截取，每个成员独立保留 50 条及 30 天', (t) => {
  const { sql, session, owner, manage, list, create } = fixture(t)
  create({ name: '另一位助手' }, session())
  const { id, scopes } = create().keys[0]
  for (let revision = 0; revision < 55; revision++) {
    manage({ action: 'update', id, revision, scopes, name: '助手' + revision, previewOnly: false })
  }
  const { history } = list()
  assert.equal(history.length, 50)
  assert.equal(history[0].name, '助手54')
  assert.equal(history.at(-1).name, '助手5')
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_history').n, 51)
  sql.run('UPDATE sessions SET expires=? WHERE userId=?', now + 31 * day, owner.state.me.id)
  t.mock.timers.tick(30 * day)
  assert.deepEqual(list().history, [])
  assert.equal(sql.get('SELECT count(*) AS n FROM agent_history').n, 0)
})

test('本地演示身份、已废弃的会话编号与停用成员不能管理授权', (t) => {
  const { sql, session, owner, manage, list } = fixture(t)
  denied(() => manage({ action: 'list' }, session('member')), 403)
  const retired = session()
  sql.run('UPDATE sessions SET rowid=800000000000001 WHERE hash=?', digest(retired.token))
  denied(() => manage({ action: 'list' }, retired), 403)
  sql.run('UPDATE members SET active=0 WHERE id=?', owner.state.me.id)
  denied(list, 403)
})
