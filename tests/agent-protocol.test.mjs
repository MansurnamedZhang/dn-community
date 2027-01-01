import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../server/input.mjs'
import { mcpCall, openapi, operations, validateAgentArgs } from '../server/agent-protocol.mjs'
import { categories } from '../src/lib/model.ts'

const request = (method, params = {}) => ({ jsonrpc: '2.0', id: 0, method, params })
const call = (name, args) => request('tools/call', { name, arguments: args })
const never = () => assert.fail('不应执行业务操作')
const all = [...new Set(operations.map((op) => op.scope).filter(Boolean)), 'images:upload']
const event = { title: '读书会', startsAt: '2030-02-03 12:00', location: '杭州' }

test('MCP 协商客户端版本，初始化通知不返回正文，无会话 ping 保留请求编号', () => {
  for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25', '2099-01-01']) {
    const params = { protocolVersion, clientInfo: { name: 'test', version: '1' }, capabilities: {} }
    const { status, body } = mcpCall(request('initialize', params), [], never)
    assert.equal(status, 200)
    assert.equal(body.id, 0)
    const expected = protocolVersion === '2099-01-01' ? '2025-11-25' : protocolVersion
    assert.equal(body.result.protocolVersion, expected)
    assert.deepEqual(body.result.capabilities, { tools: {} })
  }
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' }
  assert.deepEqual(mcpCall(notification, [], never), { status: 202 })
  assert.deepEqual(mcpCall({ ...request('ping'), id: 'a' }, [], never), {
    status: 200,
    body: { jsonrpc: '2.0', id: 'a', result: {} },
  })
})

test('非法 JSON-RPC、无编号写入、未知方法或工具与畸形调用参数均不执行', () => {
  const write = call('create_event', event)
  for (const body of [
    null,
    [write],
    { ...write, jsonrpc: '1.0' },
    { ...write, method: 42 },
    { ...write, result: {} },
    { jsonrpc: '2.0', method: write.method, params: write.params },
    ...[null, false, 1.5, {}, []].map((id) => ({ ...write, id })),
  ]) {
    const response = mcpCall(body, all, never)
    assert.equal(response.status, 400)
    assert.equal(response.body.error.code, -32600)
  }
  assert.equal(mcpCall(request('admin'), all, never).body.error.code, -32601)
  for (const body of [
    request('initialize'),
    request('initialize', { protocolVersion: '2025-11-25', capabilities: [] }),
    request('tools/call', null),
    request('tools/call', { ...write.params, authorId: 'other' }),
    call('delete_post', {}),
    call('constructor', {}),
    call('create_event', []),
    call('create_event', null),
  ]) {
    assert.equal(mcpCall(body, all, never).body.error.code, -32602)
  }
})

test('令牌只可发现和执行已授权的工具，agent_info 也由上层认证后执行', () => {
  const tools = (scopes) => mcpCall(request('tools/list'), scopes, never).body.result.tools
  assert.deepEqual(
    tools([]).map((tool) => tool.name),
    ['agent_info'],
  )
  const names = tools(['posts:read', 'events:rsvp']).map((tool) => tool.name)
  assert.deepEqual(names, ['agent_info', 'list_posts', 'get_post', 'join_event', 'leave_event'])
  assert.equal(mcpCall(call('create_event', event), ['events:read'], never).body.error.code, -32602)
  const info = mcpCall(request('tools/call', { name: 'agent_info' }), [], (name, args) => {
    assert.deepEqual(args, {})
    return { name }
  })
  assert.equal(info.body.result.structuredContent.name, 'agent_info')
})

test('只有读取和编辑同时获准才可发现和调用 edit_post，上传权限不扩展编辑字段', () => {
  const tools = (scopes) => mcpCall(request('tools/list'), scopes, never).body.result.tools
  const input = { entryId: 'post', version: 0, title: '' }
  for (const scopes of [['posts:edit'], ['posts:read', 'posts:create', 'images:upload']]) {
    assert.ok(!tools(scopes).some((tool) => tool.name === 'edit_post'))
    assert.equal(mcpCall(call('edit_post', input), scopes, never).body.error.code, -32602)
  }
  const granted = ['posts:read', 'posts:edit']
  const edit = tools(granted).find((tool) => tool.name === 'edit_post')
  assert.equal(edit.annotations.readOnlyHint, false)
  assert.deepEqual(edit.inputSchema.required, ['entryId', 'version'])
  assert.deepEqual(
    edit.inputSchema.anyOf,
    ['title', 'body', 'category'].map((key) => ({ required: [key] })),
  )
  assert.ok(!Object.hasOwn(edit.inputSchema.properties.category, 'default'))
  const response = mcpCall(call('edit_post', input), granted, (_, args) => args)
  assert.deepEqual(response.body.result.structuredContent, input)
  for (const args of [
    { entryId: 'post', version: 0, dryRun: true },
    { entryId: 'post', body: '缺版本' },
    ...[-1, '0', null, 0.5, Number.MAX_SAFE_INTEGER + 1].map((version) => ({ ...input, version })),
    { ...input, body: ' ' },
    { ...input, category: '未知分类' },
    { ...input, images: ['data:image/png;base64,AAAA'] },
    { ...input, video: null },
    { ...input, kind: 'note' },
    { ...input, topicType: 'help' },
  ]) {
    assert.equal(mcpCall(call('edit_post', args), all, never).body.result.isError, true)
  }
})

test('上传权限只扩展已授权的发布工具，交替查询不会污染其他令牌的 schema', () => {
  const tools = (scopes) => mcpCall(request('tools/list'), scopes, never).body.result.tools
  const withImages = (scopes) =>
    tools(scopes)
      .filter((x) => x.inputSchema.properties.images)
      .map((x) => x.name)
  assert.deepEqual(withImages(all), ['create_event', 'create_post'])
  assert.deepEqual(withImages(['events:create', 'posts:create']), [])
  assert.deepEqual(withImages(['posts:create', 'comments:create', 'images:upload']), ['create_post'])
  assert.deepEqual(withImages(['events:create', 'images:upload']), ['create_event'])
  assert.deepEqual(withImages(['images:upload']), [])
  const op = operations.find((item) => item.name === 'create_event')
  const schema = op.inputSchema.properties.images
  assert.equal(schema.type, 'array')
  assert.equal(schema.minItems, 1)
  assert.equal(schema.maxItems, 3)
  const image = 'data:image/png;base64,AAAA'
  const input = { ...event, images: [image], dryRun: true }
  const denied = mcpCall(call('create_event', input), ['events:create'], never)
  assert.equal(denied.body.result.isError, true)
  assert.match(denied.body.result.content[0].text, /上传图片/)
  for (const images of [
    [],
    null,
    image,
    [null],
    [1],
    [{}],
    [[image]],
    ['https://example.org/photo.png'],
    Array(4).fill(image),
  ]) {
    assert.equal(mcpCall(call('create_event', { ...event, images }), all, never).body.result.isError, true)
  }
  assert.equal(
    mcpCall(call('comment', { entryId: 'x', body: '图', images: [image] }), all, never).body.result.isError,
    true,
  )
})

test('预览令牌的写入工具要求 dryRun=true，不改变读取工具和普通令牌的参数', () => {
  const scopes = all.filter((scope) => scope !== 'images:upload')
  const tools = (previewOnly) =>
    mcpCall(request('tools/list'), scopes, never, { previewOnly }).body.result.tools
  const regular = structuredClone(tools(false))
  const preview = tools(true)
  assert.deepEqual(
    preview.map((tool) => tool.name),
    regular.map((tool) => tool.name),
  )
  for (const [index, tool] of preview.entries()) {
    if (tool.annotations.readOnlyHint) {
      assert.deepEqual(tool, regular[index])
      continue
    }
    assert.match(tool.description, /dryRun=true/)
    assert.ok(tool.inputSchema.required.includes('dryRun'))
    assert.deepEqual(tool.inputSchema.properties.dryRun, { type: 'boolean', const: true })
    assert.equal(tool.inputSchema.properties.images, undefined)
  }
  assert.deepEqual(tools(false), regular)
})

test('工具只调用一次，原样转交预览和幂等参数，结构化数据与文本一致', () => {
  const args = { ...event, deadline: '2030-02-01T02:00:00Z', dryRun: true, idempotencyKey: 'A.1_:-aa' }
  let count = 0
  const response = mcpCall(call('create_event', args), ['events:create'], (name, input) => {
    count++
    assert.equal(name, 'create_event')
    assert.deepEqual(input, args)
    return { dryRun: input.dryRun, title: input.title }
  })
  assert.equal(count, 1)
  const { structuredContent, content } = response.body.result
  assert.deepEqual(structuredContent, { dryRun: true, title: event.title })
  assert.deepEqual(content, [{ type: 'text', text: JSON.stringify(structuredContent) }])
})

test('共用参数校验拒绝越界、冒名、原型字段和缺失话题标题，不执行错误调用', () => {
  for (const [name, args] of [
    ['agent_info', { token: 'untrusted' }],
    ['list_posts', { includePast: false }],
    ['list_events', { includePast: 'false' }],
    ['list_events', { query: '字'.repeat(61) }],
    ['list_posts', { limit: 31 }],
    ['list_posts', { limit: 1.5 }],
    ['get_event', { entryId: ' ' }],
    ['get_post', { entryId: '1'.repeat(81) }],
    ['create_event', { ...event, capacity: 0 }],
    ['create_event', { ...event, startsAt: '2030-01-03T12:00:00' }],
    ['create_event', { ...event, category: '其他' }],
    ['create_event', { ...event, authorId: 'other' }],
    ['create_post', { body: '话题' }],
    ['create_post', { kind: 'topic', title: ' ', body: '话题' }],
    ['create_post', { kind: 'note', body: '字'.repeat(2001) }],
    ['comment', { entryId: 'e', body: '字'.repeat(501) }],
    ['comment', { entryId: 'e', body: '回复', replyTo: '' }],
    ['join_event', { entryId: 'e', dryRun: 0 }],
    ['join_event', { entryId: 'e', userId: 'someone' }],
    ['leave_event', { entryId: 'e', idempotencyKey: 'short' }],
    ['leave_event', { entryId: 'e', idempotencyKey: 'abcde123/' }],
    ['join_event', JSON.parse('{"entryId":"e","__proto__":{}}')],
  ]) {
    const op = operations.find((op) => op.name === name)
    assert.throws(() => validateAgentArgs(op, args), ApiError)
    assert.equal(mcpCall(call(name, args), all, never).body.result.isError, true)
  }
  const post = operations.find((op) => op.name === 'create_post')
  validateAgentArgs(post, { kind: 'note', body: '🦆'.repeat(2000) })
  validateAgentArgs(post, { title: '标题', body: '话题' })
})

test('业务错误可读，服务端错误隐藏细节，未知异常原样交还上层', () => {
  const failure = (error) =>
    mcpCall(call('join_event', { entryId: 'e' }), all, () => {
      throw error
    })
  const { result } = failure(new ApiError(409, '名额已满')).body
  assert.equal(result.isError, true)
  assert.equal(result.content[0].text, '名额已满')
  assert.doesNotMatch(JSON.stringify(failure(new ApiError(500, 'internal'))), /internal/)
  const unknown = new Error('unknown')
  assert.throws(
    () => failure(unknown),
    (error) => error === unknown,
  )
})

test('OpenAPI 使用独立 Bearer 鉴权，十一个操作与 MCP 输入一致，路径参数不进入请求体', () => {
  const spec = openapi('https://example.org/')
  assert.equal(spec.openapi, '3.1.0')
  assert.equal(spec.servers[0].url, 'https://example.org/api/agent/v1')
  assert.deepEqual(spec.security, [{ agentToken: [] }])
  assert.deepEqual(spec.components.securitySchemes.agentToken, { type: 'http', scheme: 'bearer' })
  const tools = mcpCall(request('tools/list'), all, never).body.result.tools
  assert.equal(tools.length, 11)
  for (const { path, method, name, inputSchema } of operations) {
    const op = spec.paths[path][method.toLowerCase()]
    assert.equal(op.operationId, name)
    const result = op.responses[200].content['application/json'].schema
    assert.equal(result.type, 'object')
    assert.ok(Object.keys(result.properties).length)
    assert.deepEqual(tools.find((tool) => tool.name === name).inputSchema, inputSchema)
    const schema = op.requestBody?.content['application/json'].schema
    const params = Object.fromEntries(
      op.parameters.filter((p) => p.in !== 'header').map((p) => [p.name, p.schema]),
    )
    assert.deepEqual({ ...params, ...schema?.properties }, inputSchema.properties)
    if (method === 'POST') {
      assert.equal(result.properties.replayed.type, 'boolean')
      assert.equal(result.properties.preview.type, 'object')
      assert.ok(op.parameters.some((p) => p.in === 'header' && p.name === 'Idempotency-Key'))
      assert.equal(schema.properties.dryRun.default, false)
      assert.equal(schema.additionalProperties, false)
      if (name === 'create_event' || name === 'create_post') {
        const count = result.properties.imageCount
        assert.equal(count.type, 'integer')
        assert.equal(count.maximum, schema.properties.images.maxItems)
        assert.deepEqual(result.properties.preview.properties.imageCount, count)
      } else {
        assert.equal(schema.properties.images, undefined)
        assert.equal(result.properties.imageCount, undefined)
      }
    }
    if (path.includes('{entryId}')) {
      assert.ok(op.parameters.some((p) => p.in === 'path' && p.name === 'entryId' && p.required))
      assert.equal(schema?.properties.entryId, undefined)
    }
  }
  const create = spec.paths['/events'].post.requestBody.content['application/json'].schema
  assert.deepEqual(create.properties.category.enum, categories)
  assert.equal(create.properties.capacity.default, 12)
  assert.equal(create.properties.category.default, '兴趣生活')
  assert.deepEqual(create.required, ['title', 'startsAt', 'location'])
  const edit = spec.paths['/posts/{entryId}/edit'].post
  assert.match(edit.description, /posts:read.*posts:edit/)
  const input = edit.requestBody.content['application/json'].schema
  assert.deepEqual(input.required, ['version'])
  assert.deepEqual(input.anyOf, tools.find((tool) => tool.name === 'edit_post').inputSchema.anyOf)
  const result = (op) => op.responses[200].content['application/json'].schema.properties
  assert.equal(result(spec.paths['/me'].get).previewOnly.type, 'boolean')
  assert.equal(result(edit).preview.properties.body.type, 'string')
  assert.equal(result(edit).body, undefined)
  assert.deepEqual(result(edit).version, input.properties.version)
  for (const schema of [
    result(spec.paths['/posts'].get).items.items.properties,
    result(spec.paths['/posts/{entryId}'].get),
  ]) {
    assert.equal(schema.mine.type, 'boolean')
    assert.deepEqual(schema.version, input.properties.version)
  }
})
