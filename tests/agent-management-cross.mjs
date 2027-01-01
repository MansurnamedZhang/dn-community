// Run against the built loopback Worker. The two member sessions use the real web and MP routes.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { runtimeSite } from './runtime.mjs'

const trialCode = randomBytes(6).toString('hex').toUpperCase()
const trialAccess = JSON.stringify({
  id: randomBytes(16).toString('hex'),
  codeHash: createHash('sha256').update(trialCode).digest('hex'),
  issuedAt: Date.now() - 1000,
  expiresAt: Date.now() + 86400000,
})
const site = await runtimeSite({ trialAccess })
const web = { Origin: site.origin }
const mp = {
  'X-DN-Client': 'weixin',
  Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
}

async function send(path, token, body, status = 200, headers = web) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...headers,
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  // Never put request or response bodies, session identifiers or issued credentials in diagnostics.
  const label = path + (body?.action ? ' ' + body.action : '')
  assert.equal(response.status, status, label + ' returned ' + response.status + ', expected ' + status)
  assert.ok(response.headers.get('cache-control')?.includes('no-store'), label)
  const data = await response.json()
  const issuing = response.ok && ['create', 'rotate'].includes(body?.action)
  const { token: issued, ...rest } = data
  if (issuing) assert.ok(/^dn_agent_[A-Za-z0-9_-]{43}$/.test(issued), 'Missing new Agent credential')
  else if (path !== 'login') assert.ok(!Object.hasOwn(data, 'token'), 'Unexpected credential')
  const payload = JSON.stringify(rest)
  assert.ok(!payload.includes('dn_agent_') && !(token && payload.includes(token)), 'Credential exposure')
  if (!response.ok) assert.ok(data.error && !data.keys && !data.history && !data.state, label)
  return data
}

const webKeys = (token, input, status) => send('agent/keys', token, input, status)
const mpKeys = (token, input, status) => send('action', token, { type: 'agentKeys', ...input }, status, mp)
const list = { action: 'list' }
const posts = 'agent/v1/posts'
const me = 'agent/v1/me'
const rpc = (token, method, params = {}, status) =>
  send('agent/mcp', token, { jsonrpc: '2.0', id: 1, method, params }, status, {
    'MCP-Protocol-Version': '2025-11-25',
    Accept: 'application/json, text/event-stream',
  })
const editTool = async (token, args) =>
  (await rpc(token, 'tools/call', { name: 'edit_post', arguments: args })).result
const ref = ({ id, revision }) => ({ id, revision })

function onlyKey(result) {
  assert.equal(result.keys.length, 1)
  assert.ok(Array.isArray(result.history) && !result.state)
  return result.keys[0]
}

try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const admin = await send('login', null, { name: '社区管理员', invite: site.code })
  const { invite } = await send('action', admin.token, { type: 'invite' })
  const member = await send('login', null, { name: '小林', invite })
  const device = await send('action', member.token, { type: 'deviceCode' })
  const phone = await send('login', null, { invite: device.invite }, 200, mp)
  assert.ok(phone.token && phone.token !== member.token && phone.state.me.id === member.state.me.id)
  const browser = (input, status) => webKeys(member.token, input, status)
  const weixin = (input, status) => mpKeys(phone.token, input, status)
  const editing = ['posts:read', 'posts:edit']
  const create = {
    action: 'create',
    name: '社区编辑',
    scopes: [...editing, 'posts:create'],
    days: 7,
    requestId: randomUUID(),
  }
  const trial = await send('login', null, { invite: trialCode }, 200, mp)
  assert.equal(trial.state.agentAccess, false)
  assert.equal(phone.state.agentAccess, true)
  assert.equal(member.state.agentAccess, true)
  for (const manage of [webKeys, mpKeys]) {
    await manage(null, create, 401)
    await manage(trial.token, create, 403)
  }
  await send('action', member.token, { type: 'agentKeys', ...list }, 403)
  await send('action', phone.token, { type: 'agentKeys', ...list }, 403, { 'X-DN-Client': 'weixin' })
  await weixin({ ...create, scopes: ['posts:edit'] }, 400)
  await browser({ ...create, days: 365 }, 400)
  await weixin({ ...create, previewOnly: 'false' }, 400)
  await weixin({ ...create, userId: admin.state.me.id }, 400)

  const issued = await browser(create)
  const original = onlyKey(issued)
  const token = issued.token
  assert.equal(issued.issuedId, original.id)
  assert.equal(original.expiresAt - original.createdAt, 7 * 86400000)
  assert.ok(original.id && original.revision === 0 && original.lastUsedAt === null)
  assert.ok(original.previewOnly === false && original.paused === false)
  const lookup = { ...list, requestId: create.requestId }
  const recovered = await weixin(lookup)
  assert.ok(recovered.issuedId === original.id)
  assert.deepEqual(onlyKey(recovered), original)
  await weixin(create, 409)
  for (const manage of [webKeys, mpKeys]) {
    await manage(token, list, 401)
    await manage(admin.token, { action: 'revoke', ...ref(original) }, 404)
    const isolated = await manage(admin.token, lookup)
    assert.ok(!isolated.issuedId && !isolated.keys.length && !isolated.history.length)
  }
  console.log('PASS separate member sessions, trial isolation, grant ownership and one-time issuance')

  const initial = { title: '运河散步', body: '周日上午集合' }
  const { entryId } = await send(posts, token, initial)
  const detail = posts + '/' + entryId
  const edit = detail + '/edit'
  const update = {
    action: 'update',
    ...ref(original),
    name: '校对预览',
    scopes: editing,
    previewOnly: true,
  }
  const limited = onlyKey(await weixin(update))
  assert.ok(limited.previewOnly && limited.lastUsedAt && limited.revision === original.revision + 1)
  assert.deepEqual(onlyKey(await browser(list)), limited)
  await browser({ action: 'pause', ...ref(original) }, 409)
  await browser({ ...update, ...ref(limited), previewOnly: false }, 403)
  await weixin({ ...update, ...ref(limited), scopes: create.scopes }, 403)
  await send(posts, token, { ...initial, dryRun: true }, 403)
  const info = await send(me, token)
  assert.ok(info.previewOnly && info.agent === update.name)
  assert.deepEqual(info.scopes, editing)
  const patch = { version: 0, title: '运河夜行', body: '周日傍晚集合', category: '运动户外' }
  await send(edit, token, patch, 403)
  await send(edit, token, { ...patch, dryRun: false }, 403)
  const preview = await send(edit, token, { ...patch, dryRun: true })
  assert.ok(preview.dryRun && preview.preview.body === patch.body)
  const tools = (await rpc(token, 'tools/list')).result.tools
  const schema = tools.find((tool) => tool.name === 'edit_post').inputSchema
  assert.ok(schema.required.includes('dryRun') && schema.properties.dryRun.const === true)
  assert.ok(!tools.some((tool) => tool.name === 'create_post'))
  assert.ok((await editTool(token, { entryId, ...patch })).isError)
  const draft = await editTool(token, { entryId, ...patch, dryRun: true })
  assert.ok(draft.structuredContent.dryRun && draft.structuredContent.preview.title === patch.title)
  const unchanged = await send(detail, token)
  assert.ok(unchanged.mine && unchanged.version === 0 && unchanged.body === initial.body)

  const paused = onlyKey(await browser({ action: 'pause', ...ref(limited) }))
  assert.ok(paused.paused && paused.revision === limited.revision + 1)
  await send(me, token, undefined, 401)
  await rpc(token, 'tools/list', {}, 401)
  await weixin({ action: 'revoke', ...ref(limited) }, 409)
  const resumed = onlyKey(await weixin({ action: 'resume', ...ref(paused) }))
  assert.ok(!resumed.paused && resumed.revision === paused.revision + 1)
  assert.ok((await send(me, token)).previewOnly)
  await send(edit, token, patch, 403)
  console.log('PASS immediate scope reduction, preview rollback, stale revisions, pause and resume')

  const rotate = {
    action: 'rotate',
    ...ref(resumed),
    name: '帖子编辑',
    scopes: editing,
    previewOnly: false,
    days: 30,
    requestId: randomUUID(),
  }
  const rotated = await browser(rotate)
  const replacement = onlyKey(rotated)
  const editor = rotated.token
  assert.ok(replacement.id !== original.id && editor !== token && !replacement.previewOnly)
  assert.equal(replacement.expiresAt - replacement.createdAt, 30 * 86400000)
  await weixin(rotate, 409)
  const current = await weixin({ ...list, requestId: rotate.requestId })
  assert.ok(current.issuedId === replacement.id)
  assert.deepEqual(onlyKey(current), replacement)
  await send(me, token, undefined, 401)
  await rpc(token, 'tools/list', {}, 401)
  await send(posts, editor, initial, 403)
  const other = await send('action', admin.token, {
    type: 'create',
    kind: 'topic',
    category: '日常闲聊',
    title: '他人的帖子',
    body: '原文',
  })
  const otherPath = posts + '/' + other.entryId
  assert.equal((await send(otherPath, editor)).mine, false)
  for (const dryRun of [true, false]) await send(otherPath + '/edit', editor, { ...patch, dryRun }, 403)
  assert.ok((await editTool(editor, { entryId: other.entryId, ...patch })).isError)
  for (const invalid of [
    { version: 0 },
    { body: '缺版本' },
    { ...patch, version: '0' },
    { ...patch, category: '无效分类' },
    { ...patch, images: [] },
    { ...patch, authorId: admin.state.me.id },
  ])
    await send(edit, editor, invalid, 400)
  const saved = await send(edit, editor, patch)
  assert.ok(saved.entryId === entryId && saved.version === 1 && !saved.replayed)
  await send(edit, editor, { ...patch, body: '过期覆盖' }, 409)
  const finalBody = '周日傍晚在东门集合'
  const revised = await editTool(editor, { entryId, version: 1, body: finalBody })
  assert.equal(revised.structuredContent.version, 2)
  assert.equal((await send(otherPath, editor)).body, '原文')
  for (const [session, headers] of [
    [member.token, web],
    [phone.token, mp],
  ]) {
    const { state } = await send('state', session, undefined, 200, headers)
    const entry = state.entries.find((item) => item.id === entryId)
    assert.ok(entry.authorId === member.state.me.id && entry.postVersion === 2)
    assert.ok(entry.title === patch.title && entry.body === finalBody && entry.category === patch.category)
  }
  console.log('PASS rotation, edit-only grant, author and version checks, REST and MCP post changes')

  const revoked = await weixin({ action: 'revoke', ...ref(replacement) })
  assert.equal(revoked.keys.length, 0)
  await send(me, editor, undefined, 401)
  await rpc(editor, 'tools/list', {}, 401)
  const after = await browser(list)
  assert.deepEqual(after.history, revoked.history)
  assert.equal(after.keys.length, 0)
  const actions = (id) =>
    after.history
      .filter((item) => item.keyId === id)
      .map((item) => item.action)
      .reverse()
  assert.deepEqual(actions(original.id), ['create', 'create_post', 'update', 'pause', 'resume'])
  assert.deepEqual(actions(replacement.id), ['rotate', 'edit_post', 'edit_post', 'revoke'])
  assert.ok(after.history.every((item) => item.at && item.name && !item.body && !item.arguments))
  assert.equal((await webKeys(admin.token, list)).history.length, 0)
  console.log('PASS immediate revocation and owner-only history without previews or rejected writes')

  // Issue on the other transport too. A read grant must never inherit the previous grant's edit scope.
  const reader = await weixin({ ...create, requestId: randomUUID(), scopes: ['posts:read'] })
  assert.equal((await send(detail, reader.token)).version, 2)
  await send(edit, reader.token, { version: 2, body: '越权修改' }, 403)
  const readTools = (await rpc(reader.token, 'tools/list')).result.tools
  assert.ok(!readTools.some((tool) => tool.name === 'edit_post'))
  await browser({ action: 'revoke', ...ref(onlyKey(reader)) })
  await send(detail, reader.token, undefined, 401)
  console.log('PASS MP issuance and web revocation of a read-only grant')
} finally {
  await site.close()
}
