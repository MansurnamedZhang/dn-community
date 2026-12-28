// Only talk to the isolated, freshly built Worker. Use the actual compiled MP transport.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import WebSocket from 'ws'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite()
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const base = 'agent/v1/'
const frames = []
let mp, socket

async function send(path, token, body, status = 200, extra = {}) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  assert.equal(response.status, status, path + ' returned ' + response.status + ', expected ' + status)
  assert.match(response.headers.get('cache-control'), /no-store/)
  if (status === 202 || status === 405) return
  return response.json()
}

async function until(condition, what) {
  const end = Date.now() + 6000
  while (!condition() && Date.now() < end) await sleep(20)
  assert.ok(condition(), what)
}

async function sync(action, check) {
  const from = frames.length,
    cursor = mp.events.length
  const result = await action()
  await until(
    () =>
      frames.includes('changed', from) &&
      mp.events.includes(mp.httpsOnly ? 'https-changed' : 'changed', cursor) &&
      check(result) &&
      (!mp.httpsOnly || mp.waits.size === 1),
    'Web or mini-program missed an Agent operation',
  )
  return result
}

const rpc = (token, method, params, status = 200) =>
  send('agent/mcp', token, { jsonrpc: '2.0', id: 1, method, params }, status, {
    'MCP-Protocol-Version': '2025-11-25',
    Accept: 'application/json, text/event-stream',
  })
const tool = async (token, name, args) => {
  const { result } = await rpc(token, 'tools/call', { name, arguments: args })
  assert.ok(result && !result.isError, 'MCP ' + name)
  return result.structuredContent
}
const grant = (session, scopes) =>
  send('agent/keys', session, {
    action: 'create',
    name: '活动助手',
    days: 7,
    scopes,
    requestId: crypto.randomUUID(),
  })

try {
  const api = await send(base + 'openapi.json')
  assert.equal(api.servers[0].url, site.origin + '/api/agent/v1')
  assert.equal(Object.values(api.paths).flatMap(Object.values).length, 10)
  assert.equal(
    api.paths['/events'].get.responses[200].content['application/json'].schema.properties.items.items
      .properties.url.format,
    'uri',
  )
  await send('agent/mcp', null, undefined, 405)
  await rpc(null, 'tools/list', {}, 401)
  await send(base + 'events', null, null, 401)
  const host = await send('login', null, { name: '社区管理员', invite: site.code })
  const { invite } = await send('action', host.token, { type: 'invite' })
  const member = await send('login', null, { name: '小林', invite })
  const { token, keys } = await grant(member.token, [
    'events:create',
    'events:read',
    'posts:read',
    'posts:create',
    'comments:create',
  ])
  const guest = await grant(host.token, ['events:rsvp'])
  const { result } = await rpc(guest.token, 'tools/list', {})
  assert.deepEqual(result.tools.map((t) => t.name).sort(), ['agent_info', 'join_event', 'leave_event'])
  assert.equal((await rpc(guest.token, 'tools/call', { name: 'list_posts' })).error.code, -32602)
  await send(base + 'posts', guest.token, null, 403)
  await send('agent/keys', host.token, { action: 'revoke', id: keys[0].id }, 404)
  await send('agent/keys', token, { action: 'list' }, 401)
  await send('state', token, null, 401)
  await send('action', token, { type: 'invite' }, 401)
  await send(base + 'me', member.token, null, 401)
  await send(base + 'me', token, null, 403, { Origin: 'https://other.invalid' })
  assert.equal((await send(base + 'me', token)).name, member.state.me.name)
  console.log(
    'PASS OpenAPI, scoped MCP tools, no shared session privileges, grant isolation and origin checks',
  )

  mp = weixinFixture(site)
  assert.ok(
    await mp.store.login({ invite: (await send('action', host.token, { type: 'deviceCode' })).invite }),
  )
  const { state } = mp.store
  socket = new WebSocket(site.origin.replace('http:', 'ws:') + '/api/live', { origin: site.origin })
  socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: member.token })))
  socket.on('message', (data) => frames.push(data.toString()))
  await until(
    () =>
      frames.includes('ready') &&
      mp.store.syncStatus.value === 'live' &&
      (!mp.httpsOnly || mp.waits.size === 1),
    'Subscriptions unavailable',
  )
  const event = {
    title: '运河边散步',
    location: '创营东门',
    startsAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  }
  await send(base + 'events', token, { ...event, authorId: host.state.me.id }, 400)
  const preview = await tool(token, 'create_event', { ...event, dryRun: true })
  assert.ok(preview.dryRun && !preview.entryId && preview.preview.capacity === 12)
  assert.equal((await send(base + 'events', token)).items.length, 0)
  assert.ok(!frames.includes('changed') && state.entries.length === 0)
  const idempotencyKey = 'walk:local:01'
  const { entryId } = await sync(
    () => tool(token, 'create_event', { ...event, idempotencyKey }),
    (created) => state.entries.some((e) => e.id === created.entryId && e.authorId === member.state.me.id),
  )
  const retry = await send(base + 'events', token, event, 200, { 'Idempotency-Key': idempotencyKey })
  assert.ok(retry.replayed && retry.entryId === entryId)
  await send(base + 'events', token, { ...event, title: '另一条请求', idempotencyKey }, 409)
  assert.equal(
    (await send(base + 'events?limit=1&query=' + encodeURIComponent('运河'), token)).items[0].entryId,
    entryId,
  )
  const path = base + 'events/' + entryId
  const attendees = () => state.entries.find((e) => e.id === entryId).attendees
  await sync(
    () => send(path + '/join', guest.token, {}),
    () => attendees().includes(host.state.me.id),
  )
  assert.equal((await send(path, token)).attendeeCount, 1)
  assert.equal((await send(path, token)).url, site.origin + '/#/pages/detail?id=' + entryId)
  await sync(
    () => tool(guest.token, 'leave_event', { entryId }),
    () => attendees().length === 0,
  )
  const post = await sync(
    () => send(base + 'posts', token, { title: '散步路线', body: '沿运河南行' }),
    (p) => state.entries.some((e) => e.id === p.entryId && e.authorId === member.state.me.id),
  )
  assert.equal((await tool(token, 'list_posts', {})).items.length, 1)
  const comment = { entryId: post.entryId, body: '建议带上水壶' }
  const [first, second] = await sync(
    () => Promise.all([send(base + 'comments', token, comment), tool(token, 'comment', comment)]),
    () => state.comments.length === 1 && state.comments[0].authorId === member.state.me.id,
  )
  assert.equal(first.commentId, second.commentId)
  assert.notEqual(first.replayed, second.replayed)
  assert.equal((await tool(token, 'get_post', { entryId: post.entryId })).comments[0].body, comment.body)
  assert.equal(frames.filter((frame) => frame === 'changed').length, 5)
  assert.equal(state.entries.length, 2)
  assert.deepEqual(mp.errors, [])
  console.log(
    'PASS preview, MCP → HTTP retry, RSVP, concurrent comment deduplication, web socket and MP sync',
  )
  // Exhaust a member's listing budget. They can still revoke, and others can still list.
  for (let i = 0; i < 120; i++) await send('agent/keys', member.token, { action: 'list' })
  await send('agent/keys', member.token, { action: 'list' }, 429)
  await send('agent/keys', host.token, { action: 'list' })
  await send('agent/keys', member.token, { action: 'revoke', id: keys[0].id })
  await send(base + 'events', token, event, 401)
  await rpc(token, 'tools/list', {}, 401)
  assert.equal((await send('state', member.token)).state.entries.length, 2)
  assert.equal((await send(base + 'me', guest.token)).name, host.state.me.name)
  console.log(
    'PASS immediate revocation on both protocols without interrupting another member or the web session',
  )
} finally {
  socket?.terminate()
  mp?.close()
  await site.close()
}
