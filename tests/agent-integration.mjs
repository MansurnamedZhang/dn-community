// Only talk to the isolated, freshly built Worker. Observe changes from two web sessions.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import sharp from 'sharp'
import WebSocket from 'ws'
import { runtimeSite } from './runtime.mjs'
import { webMember } from './web-member-fixture.mjs'

const site = await runtimeSite()
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const base = 'agent/v1/'
const frames = []
const weixin = {
  'X-DN-Client': 'weixin',
  'X-DN-Avatars': 'identity-v1',
  Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
}
let observer, socket

async function send(path, token, body, status = 200, extra = {}) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
      ...extra,
    },
    body: typeof body === 'string' ? body : body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  assert.equal(
    response.status,
    status,
    path.split('?')[0] + ' returned ' + response.status + ', expected ' + status,
  )
  assert.match(response.headers.get('cache-control'), /no-store/)
  if (status === 202 || status === 405) return
  // The Worker can reject Content-Length before the client finishes sending a
  // large body. The loopback connection may then close after the 413 headers.
  if (status === 413) {
    await response.body?.cancel()
    return
  }
  const result = await response.json()
  if ((path.startsWith(base) && path !== base + 'openapi.json') || body?.method === 'tools/call') {
    // Include MCP text and structured results. Never print a failing payload.
    const leaked = /dn_agent_|data:image\/|\/api\/images\/|[?&](?:access|sign)=|[A-Za-z0-9+/]{128,}/i
    assert.ok(!leaked.test(JSON.stringify(result)), 'Agent response exposed image data or credentials')
  }
  return result
}

async function until(condition, what) {
  const end = Date.now() + 6000
  while (!condition() && Date.now() < end) await sleep(20)
  assert.ok(condition(), what)
}

async function sync(action, check) {
  const from = frames.length
  const previous = observer.state
  const result = await action()
  await until(
    () => frames.includes('changed', from) && observer.state !== previous && check(result),
    'A web session missed an Agent operation',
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
const grant = (session, scopes, status = 200) =>
  send(
    'agent/keys',
    session,
    {
      action: 'create',
      name: '活动助手',
      days: 7,
      scopes,
      requestId: crypto.randomUUID(),
    },
    status,
  )

async function checkImagePublishing(member, originalToken, event, entryId) {
  await grant(member.token, ['images:upload'], 400)
  const { token, keys } = await grant(member.token, [
    'events:create',
    'posts:create',
    'comments:create',
    'images:upload',
  ])
  for (const key of [token, originalToken]) {
    const { result } = await rpc(key, 'tools/list', {})
    for (const name of ['create_event', 'create_post']) {
      const schema = result.tools.find((t) => t.name === name).inputSchema
      assert.equal(Object.hasOwn(schema.properties, 'images'), key === token)
    }
  }

  // An uncompressed PNG exceeds the old request limit even without Base64 overhead.
  const source = sharp({ create: { width: 96, height: 96, channels: 3, background: '#347ac2' } })
  const png = await source.clone().png({ compressionLevel: 0 }).toBuffer()
  const jpeg = await source.clone().jpeg().toBuffer()
  const webp = await source.clone().webp().toBuffer()
  const images = [
    'data:image/png;base64,' + png.toString('base64'),
    'data:image/jpeg;base64,' + jpeg.toString('base64'),
    'data:image/webp;base64,' + webp.toString('base64'),
  ]
  assert.ok(png.length > 16384 && images[1].length < 1024)
  const outing = { ...event, title: '带图散步活动', images: [images[0]] }
  const post = { title: '路线图', body: '沿河三景', images }
  await send(base + 'events', originalToken, { ...outing, images: [images[1]] }, 403)
  const denied = await rpc(originalToken, 'tools/call', {
    name: 'create_post',
    arguments: { ...post, images: [images[1]] },
  })
  assert.equal(denied.result?.isError, true)

  // Neither unrelated tools nor the text alongside real images get a larger budget.
  const body = '字'.repeat(6000)
  await send(base + 'comments', token, { entryId, body }, 413)
  await rpc(token, 'tools/call', { name: 'comment', arguments: { entryId, body } }, 413)
  await send(base + 'posts', token, { ...post, body }, 413)
  await rpc(token, 'tools/call', { name: 'create_event', arguments: { ...outing, body } }, 413)
  await rpc(token, 'tools/call', { name: 'create_event', arguments: outing, _meta: { note: body } }, 413)
  await send(base + 'posts', originalToken, post, 413)
  // The 16 KiB budget is measured on the wire, including extra JSON escaping.
  const escaped = (count) => {
    const encoded = images[0].split(',')[1]
    const prefix = encoded.slice(0, count)
    const escapedPrefix = prefix.replace(/./g, (c) => '\\u00' + c.charCodeAt(0).toString(16))
    return JSON.stringify({ ...outing, dryRun: true }).replace(prefix, () => escapedPrefix)
  }
  const small = await send(base + 'events', token, escaped(100))
  assert.equal(small.preview.imageCount, 1)
  await send(base + 'events', token, escaped(3300), 413)
  const oversized = { ...outing, images: ['data:image/png;base64,' + 'A'.repeat(7 * 1024 * 1024)] }
  await send(base + 'events', token, oversized, 413)
  await rpc(token, 'tools/call', { name: 'create_event', arguments: oversized }, 413)

  const changes = () => frames.filter((frame) => frame === 'changed').length
  const before = changes()
  const preview = await tool(token, 'create_event', { ...outing, dryRun: true })
  assert.ok(preview.dryRun && preview.preview.imageCount === 1 && !preview.entryId)
  const draft = await send(base + 'posts', token, { ...post, dryRun: true })
  assert.ok(draft.dryRun && draft.preview.imageCount === 3 && !draft.entryId)
  assert.equal((await send('state', member.token)).state.entries.length, 2)
  assert.equal(changes(), before)

  const lookup = (id) => observer.state.entries.find((e) => e.id === id)
  const visible = (result) => lookup(result.entryId)?.authorId === member.state.me.id
  const created = await sync(() => tool(token, 'create_event', outing), visible)
  const retry = await send(base + 'events', token, outing)
  assert.ok(!created.replayed && created.imageCount === 1)
  assert.ok(retry.replayed && retry.entryId === created.entryId && retry.imageCount === 1)
  const idempotencyKey = 'photos:local:01'
  const published = await sync(
    () => send(base + 'posts', token, post, 200, { 'Idempotency-Key': idempotencyKey }),
    visible,
  )
  const replay = await tool(token, 'create_post', { ...post, idempotencyKey })
  assert.ok(!published.replayed && published.imageCount === 3)
  assert.ok(replay.replayed && replay.entryId === published.entryId && replay.imageCount === 3)
  await send(base + 'events/' + created.entryId, originalToken)
  await tool(originalToken, 'get_post', { entryId: published.entryId })
  const { state } = await send('state', member.token)
  const signed = state.entries.find((e) => e.id === created.entryId).images[0]
  assert.ok(signed.startsWith('/api/images/') && signed !== lookup(created.entryId).images[0])
  const photo = await fetch(site.origin + signed, { redirect: 'error', signal: AbortSignal.timeout(6000) })
  assert.equal(photo.status, 200)
  assert.ok(Buffer.from(await photo.arrayBuffer()).equals(png), 'Member signed image content mismatch')
  await send(signed.split('?')[0].slice('/api/'.length), token, null, 403)
  await send(signed.slice('/api/'.length), null, null, 403, weixin)

  for (const [receipt, originals] of [
    [created, [png]],
    [published, [png, jpeg, webp]],
  ]) {
    const paths = lookup(receipt.entryId).images
    assert.equal(paths.length, originals.length)
    for (const [index, path] of paths.entries()) {
      assert.ok(path.startsWith('/api/images/'))
      const response = await fetch(site.origin + path, {
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      })
      assert.equal(response.status, 200)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.ok(Buffer.from(await response.arrayBuffer()).equals(originals[index]), 'Observer image mismatch')
    }
  }
  assert.equal(changes(), before + 2)
  assert.equal(observer.state.entries.length, 4)
  assert.deepEqual(observer.errors, [])
  await send('agent/keys', member.token, { action: 'revoke', id: keys[0].id })
  await send(base + 'posts', token, post, 401)
  console.log('PASS image scopes, body limits, previews, HTTP ↔ MCP retries and web signed image bytes')
}

try {
  const api = await send(base + 'openapi.json')
  assert.equal(api.servers[0].url, site.origin + '/api/agent/v1')
  assert.equal(Object.values(api.paths).flatMap(Object.values).length, 11)
  assert.equal(api.paths['/posts/{entryId}/edit'].post.operationId, 'edit_post')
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

  const device = await send('action', host.token, { type: 'deviceCode' })
  const phone = await send('login', null, { invite: device.invite }, 200, weixin)
  assert.equal(phone.state.identityOnly, true)
  assert.equal(phone.state.me.id, host.state.me.id)
  assert.deepEqual(Object.keys(phone.state).sort(), ['identityOnly', 'me'])
  // A WeChat session remains restricted even when presented as a web session.
  for (const headers of [weixin, { Origin: site.origin }]) {
    await send('agent/keys', phone.token, { action: 'list' }, 403, headers)
    await send('action', phone.token, { type: 'create' }, 403, headers)
  }
  await send(base + 'events', token, null, 403, weixin)
  const invitation = await send('action', host.token, { type: 'invite' })
  observer = await webMember(site, { invite: invitation.invite, name: '网页观察员' })
  socket = new WebSocket(site.origin.replace('http:', 'ws:') + '/api/live', { origin: site.origin })
  socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: member.token })))
  socket.on('message', (data) => frames.push(data.toString()))
  await until(() => frames.includes('ready'), 'Web subscription unavailable')
  const event = {
    title: '运河边散步',
    location: '创营东门',
    startsAt: new Date(Date.now() + 7 * 86400000).toISOString(),
  }
  await send(base + 'events', token, { ...event, authorId: host.state.me.id }, 400)
  const preview = await tool(token, 'create_event', { ...event, dryRun: true })
  assert.ok(preview.dryRun && !preview.entryId && preview.preview.capacity === 12)
  assert.equal((await send(base + 'events', token)).items.length, 0)
  assert.ok(!frames.includes('changed') && observer.state.entries.length === 0)
  const idempotencyKey = 'walk:local:01'
  const { entryId } = await sync(
    () => tool(token, 'create_event', { ...event, idempotencyKey }),
    (created) =>
      observer.state.entries.some((e) => e.id === created.entryId && e.authorId === member.state.me.id),
  )
  const retry = await send(base + 'events', token, event, 200, { 'Idempotency-Key': idempotencyKey })
  assert.ok(retry.replayed && retry.entryId === entryId)
  await send(base + 'events', token, { ...event, title: '另一条请求', idempotencyKey }, 409)
  assert.equal(
    (await send(base + 'events?limit=1&query=' + encodeURIComponent('运河'), token)).items[0].entryId,
    entryId,
  )
  const path = base + 'events/' + entryId
  const attendees = () => observer.state.entries.find((e) => e.id === entryId).attendees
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
    (p) => observer.state.entries.some((e) => e.id === p.entryId && e.authorId === member.state.me.id),
  )
  assert.equal((await tool(token, 'list_posts', {})).items.length, 1)
  const comment = { entryId: post.entryId, body: '建议带上水壶' }
  const [first, second] = await sync(
    () => Promise.all([send(base + 'comments', token, comment), tool(token, 'comment', comment)]),
    () => observer.state.comments.length === 1 && observer.state.comments[0].authorId === member.state.me.id,
  )
  assert.equal(first.commentId, second.commentId)
  assert.notEqual(first.replayed, second.replayed)
  assert.equal((await tool(token, 'get_post', { entryId: post.entryId })).comments[0].body, comment.body)
  assert.equal(frames.filter((frame) => frame === 'changed').length, 5)
  assert.equal(observer.state.entries.length, 2)
  assert.deepEqual(observer.errors, [])
  console.log(
    'PASS preview, MCP → HTTP retry, RSVP, concurrent comment deduplication, web sync and WeChat isolation',
  )
  await checkImagePublishing(member, token, event, post.entryId)
  // Exhaust a member's listing budget. They can still revoke, and others can still list.
  for (let i = 0; i < 120; i++) await send('agent/keys', member.token, { action: 'list' })
  await send('agent/keys', member.token, { action: 'list' }, 429)
  await send('agent/keys', host.token, { action: 'list' })
  await send('agent/keys', member.token, { action: 'revoke', id: keys[0].id })
  await send(base + 'events', token, event, 401)
  await rpc(token, 'tools/list', {}, 401)
  assert.equal((await send('state', member.token)).state.entries.length, 4)
  assert.equal((await send(base + 'me', guest.token)).name, host.state.me.name)
  console.log(
    'PASS immediate revocation on both protocols without interrupting another member or the web session',
  )
} finally {
  socket?.terminate()
  await observer?.close()
  await site.close()
}
