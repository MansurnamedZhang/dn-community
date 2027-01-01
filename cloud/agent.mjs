import { ApiError, check } from '../server/input.mjs'
import { currentSession } from '../server/access.mjs'
import { currentAgent, manageAgentKeys } from '../server/agent-keys.mjs'
import { executeAgent } from '../server/agent.mjs'
import { operations, mcpCall, openapi } from '../server/agent-protocol.mjs'
import { canUploadImages } from '../server/agent-spec.mjs'
import { indexEntryImages } from '../server/image-index.mjs'

const base = '/api/agent/v1'
const mcp = '/api/agent/mcp'
const bodyLimit = 16 * 1024
const routes = operations.map((op) => ({
  op,
  match: new RegExp('^' + base + op.path.replace('{entryId}', '([a-zA-Z0-9_-]{1,80})') + '$'),
}))

// Valid data URLs are ASCII. Count only their characters so JSON escapes,
// whitespace, duplicate fields and the entire RPC envelope still cost bytes.
function imageBytes(op, args) {
  const images = args?.images
  const { maxItems, items } = op.inputSchema.properties.images
  if (!Array.isArray(images) || images.length > maxItems) return 0
  const prefix = new RegExp(items.pattern)
  let bytes = 0
  for (const image of images) {
    if (typeof image !== 'string' || !prefix.test(image)) return 0
    bytes += image.length
  }
  return bytes
}

function parameters(op, url, body, entryId, key) {
  if (op.method === 'GET') {
    const args = Object.create(null)
    for (const [k, v] of url.searchParams) {
      check(!Object.hasOwn(args, k) && k !== 'entryId', '参数不应重复')
      if (k === 'limit') {
        check(/^[1-9]\d?$/.test(v), 'limit 应为 1 到 30 的整数')
        args[k] = Number(v)
      } else if (k === 'includePast') {
        check(['true', 'false'].includes(v), 'includePast 应为 true 或 false')
        args[k] = v === 'true'
      } else args[k] = v
    }
    return entryId ? { ...args, entryId } : args
  }
  check(!url.search, '写入参数请放在 JSON 正文中')
  if (entryId) {
    check(!Object.hasOwn(body, 'entryId'), '路径中已有内容编号')
    body.entryId = entryId
  }
  if (key !== null) {
    check(!Object.hasOwn(body, 'idempotencyKey') || key === body.idempotencyKey, '幂等键不一致')
    body.idempotencyKey = key
  }
  return body
}

function links(result, origin) {
  const withLink = (item) =>
    item.entryId ? { ...item, url: origin + '/#/pages/detail?id=' + encodeURIComponent(item.entryId) } : item
  return result.items ? { ...result, items: result.items.map(withLink) } : withLink(result)
}

// The mini program uses the existing gateway's action path. Both routes share
// the same owner checks and quotas, with a separate budget for revocations.
export function memberAgentKeys(request, hub, auth, input) {
  const { sql } = hub
  const { me } = currentSession(sql, auth)
  check(new TextEncoder().encode(JSON.stringify(input)).length <= 2048, '请求过大', 413)
  const op = ['create', 'rotate'].includes(input.action)
    ? 'issue'
    : ['revoke', 'pause', 'resume', 'update'].includes(input.action)
      ? input.action
      : 'list'
  hub.limit(request, 'agent-key-' + op + ':' + me.id, op === 'issue' ? 30 : 120)
  return sql.transaction(() => manageAgentKeys(sql, auth, input))
}

export async function handleAgent(request, url, hub, inputBody, json, headers) {
  const { pathname: path, origin } = url
  const { sql } = hub
  const auth = request.headers.get('Authorization')
  const method = request.method
  if (path === base + '/openapi.json') {
    check(method === 'GET', '请使用 GET', 405)
    return json(openapi(origin))
  }
  if (path === '/api/agent/keys') {
    check(method === 'POST' && !url.search, '请使用 POST', 405)
    currentSession(sql, auth)
    const input = await inputBody(request, 2048)
    return json(memberAgentKeys(request, hub, auth, input))
  }

  hub.limit(request, 'agent-access', 360)
  if (path === mcp && method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } })
  }
  let grant
  try {
    grant = currentAgent(sql, auth)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error
    return Response.json(
      { error: error.message },
      {
        status: 401,
        headers: { ...headers, 'WWW-Authenticate': 'Bearer realm="dn-community"' },
      },
    )
  }
  hub.limit(request, 'agent:' + grant.id, 120)
  const readBody = (op) => {
    if (!canUploadImages(grant.scopes, op)) return inputBody(request, bodyLimit)
    return inputBody(request, bodyLimit, (body) => {
      if (op) return imageBytes(op, body)
      // MCP identifies the operation inside the request body.
      if (body.method !== 'tools/call') return 0
      const tool = operations.find((x) => x.name === body.params?.name)
      if (!tool || !canUploadImages(grant.scopes, tool)) return 0
      return imageBytes(tool, body.params.arguments)
    })
  }
  const execute = (name, args) => {
    const op = operations.find((x) => x.name === name)
    if (op?.method === 'POST') hub.limit(request, 'agent-write:' + grant.me.id, 30)
    const result = executeAgent(sql, (fn) => sql.transaction(fn), auth, name, args)
    if (result.changed) hub.invalidate()
    if (result.remind) hub.queueReminder()
    if (result.imagesChanged) {
      indexEntryImages(sql, result.data.entryId)
      hub.queueMirrors()
    }
    return links(result.data, origin)
  }
  if (path === mcp) {
    check(!url.search, '不支持地址参数')
    const version = request.headers.get('MCP-Protocol-Version')
    check(!version || ['2025-03-26', '2025-06-18', '2025-11-25'].includes(version), '暂不支持该 MCP 版本')
    let body
    try {
      body = await readBody()
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 400) throw error
      const parse = error.message === '请求格式不正确' || error.message === '请求不能为空'
      return json(
        { jsonrpc: '2.0', id: null, error: { code: parse ? -32700 : -32600, message: error.message } },
        400,
      )
    }
    const current = currentAgent(sql, auth)
    const result = mcpCall(body, current.scopes, execute, current)
    return result.status === 202
      ? new Response(null, { status: 202, headers })
      : json(result.body, result.status)
  }

  const matching = routes.filter(({ match }) => match.test(path))
  check(matching.length, '接口不存在', 404)
  const route = matching.find(({ op }) => op.method === method)
  check(route, '请求方式有误', 405)
  const entryId = route.match.exec(path)[1]
  const body = method === 'POST' && request.body ? await readBody(route.op) : {}
  const args = parameters(route.op, url, body, entryId, request.headers.get('Idempotency-Key'))
  return json(execute(route.op.name, args))
}
