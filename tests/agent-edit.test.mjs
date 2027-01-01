import assert from 'node:assert/strict'
import test from 'node:test'
import { handleAgent } from '../cloud/agent.mjs'
import { bootstrap } from '../server/access.mjs'
import { manageAgentKeys } from '../server/agent-keys.mjs'
import { authenticated, login } from '../server/community.mjs'
import { blankSeed, openDatabase } from '../server/database.mjs'
import { post } from './post-video-fixture.mjs'

// Invoke the HTTP/MCP handler in-process. Only request parsing, hub events and rate limits are stubbed.
function fixture(t) {
  const sql = openDatabase(':memory:', blankSeed)
  t.after(() => sql.close())
  const transaction = (fn) => sql.transaction(true, fn)
  const hub = { sql: { ...sql, transaction }, limit() {}, invalidate: t.mock.fn() }
  const shared = { shared: true }
  const member = (invite, name) => {
    const auth = 'Bearer ' + transaction(() => login(sql, { invite, name }, shared)).token
    const act = (input) => transaction(() => authenticated(sql, auth, input, shared))
    const issue = (scopes = ['posts:read', 'posts:edit'], previewOnly = false) => {
      const input = {
        action: 'create',
        name: '编辑助手',
        requestId: crypto.randomUUID(),
        days: 7,
        scopes,
        previewOnly,
      }
      return transaction(() => manageAgentKeys(sql, auth, input)).token
    }
    return { act, issue }
  }
  const send = (token, path, args, headers) => {
    const url = new URL('/api/agent/' + path, 'https://example.org')
    const request = new Request(url, {
      method: args ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...headers },
      body: JSON.stringify(args),
    })
    return handleAgent(
      request,
      url,
      hub,
      (req) => req.json(),
      (data) => data,
      {},
    )
  }
  const edit = (token, args) =>
    send(token, 'mcp', {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'edit_post', arguments: args },
    })
  const activation = 'a'.repeat(24)
  transaction(() => bootstrap(sql, activation))
  const other = member(activation, '发起人')
  const author = member(other.act({ type: 'invite' }).invite, '作者')
  return { sql, hub, author, other, send, edit }
}

test('HTTP 编辑和 MCP 共用预览、幂等与版本，保留原帖的图、视频、进度和互动', async (t) => {
  const { sql, hub, author, other, send, edit } = fixture(t)
  const { entryId } = author.act({ ...post, topicType: 'help' })
  other.act({ type: 'like', entryId })
  const { commentId } = other.act({ type: 'comment', entryId, body: '一个回答' })
  author.act({ type: 'topicAccept', entryId, commentId, version: 0 })
  const read = () => author.act().state.entries.find((item) => item.id === entryId)
  const before = read()
  const token = author.issue()
  const path = 'v1/posts/' + entryId
  const version = (await send(token, path)).version
  assert.equal(version, 0)
  const body = '已确认修复'
  const args = { entryId, version, body: '  ' + body, idempotencyKey: 'post-edit-001' }
  const summary = { entryId, kind: post.kind, title: post.title, category: post.category, version: 1 }
  const preview = await edit(token, { ...args, dryRun: true })
  assert.deepEqual(preview.result.structuredContent.preview, { ...summary, body })
  assert.deepEqual(read(), before)
  assert.equal(sql.get('SELECT COUNT(*) AS n FROM agent_receipts').n, 0)
  assert.equal(hub.invalidate.mock.callCount(), 0)
  const saved = await send(
    token,
    path + '/edit',
    { version, body: args.body },
    { 'Idempotency-Key': args.idempotencyKey },
  )
  assert.deepEqual(saved, {
    ...summary,
    dryRun: false,
    replayed: false,
    url: 'https://example.org/#/pages/detail?id=' + entryId,
  })
  const replay = await edit(token, args)
  assert.deepEqual(replay.result.structuredContent, { ...saved, replayed: true })
  await assert.rejects(send(token, path + '/edit', { version, body: '过期' }), { status: 409 })
  const unchanged = await send(token, path + '/edit', { version: 1, body })
  assert.equal(unchanged.version, 1)
  assert.equal(hub.invalidate.mock.callCount(), 1)
  assert.equal(sql.get("SELECT COUNT(*) AS n FROM agent_history WHERE action='edit_post'").n, 1)
  const after = read()
  assert.deepEqual(after, { ...before, body, postVersion: 1, editedAt: after.editedAt })
  assert.equal((await send(token, path)).comments[0].commentId, commentId)
})

test('旧发帖权限不能编辑，仅预览令牌不能提交，越权预览不会返回他人正文', async (t) => {
  const { author, other, send, edit } = fixture(t)
  const { entryId } = author.act(post)
  const path = 'v1/posts/' + entryId + '/edit'
  const args = { version: 0, title: '更新' }
  const old = author.issue(['posts:read', 'posts:create', 'images:upload'])
  await assert.rejects(send(old, path, args), { status: 403 })
  const limited = author.issue(undefined, true)
  const listing = await send(limited, 'mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' })
  const schema = listing.result.tools.find((tool) => tool.name === 'edit_post').inputSchema
  assert.equal(schema.properties.dryRun.const, true)
  await assert.rejects(send(limited, path, args), { status: 403 })
  assert.equal((await edit(limited, { ...args, entryId })).result.isError, true)
  assert.equal((await send(limited, path, { ...args, dryRun: true })).preview.title, args.title)
  const denied = await edit(other.issue(), { ...args, entryId, dryRun: true })
  assert.equal(denied.result.isError, true)
  assert.equal(denied.result.structuredContent, undefined)
  assert.ok(!JSON.stringify(denied).includes(post.body))
})
