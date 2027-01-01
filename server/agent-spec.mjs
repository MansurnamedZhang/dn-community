import { categories } from '../src/lib/model.ts'

const string = (maxLength, description) => ({ type: 'string', maxLength, description })
const category = (value) => ({ type: 'string', enum: [...categories], default: value })
const entryId = string(80, '活动或帖子的编号')
const title = string(60, '标题')
const body = string(2000, '正文')
const postVersion = {
  type: 'integer',
  minimum: 0,
  maximum: Number.MAX_SAFE_INTEGER,
  description: '帖子正文版本，初始为 0。编辑前请从 get_post 或 list_posts 获取最新版本。',
}
const postChanges = { title, body, category: { type: 'string', enum: [...categories] } }
export const imageScope = 'images:upload'
const images = {
  type: 'array',
  minItems: 1,
  maxItems: 3,
  description:
    '另需 images:upload。每张小于 1.5 MiB，按展示顺序传入 JPEG、PNG 或 WebP 的 Base64 数据地址。请直接写入 Base64 字符，不额外转义。活动首图作封面。无图时省略此字段。',
  items: { type: 'string', pattern: '^data:image/(?:jpeg|png|webp);base64,' },
}
const time = {
  type: 'string',
  description: '北京时间 YYYY-MM-DD HH:mm 或带时区的 ISO 8601 时间，如 2030-05-01T09:00:00+08:00。',
  pattern: String.raw`^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}|T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))$`,
}
const filters = {
  query: string(60, '搜索关键词'),
  limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 },
}
const controls = {
  dryRun: { type: 'boolean', default: false, description: '为 true 时仅预览，不提交。' },
  idempotencyKey: {
    type: 'string',
    pattern: '^[A-Za-z0-9._:-]{8,100}$',
    description: '同一次操作重试请复用该键，24 小时内有效。未提供时，相同内容在 2 分钟内自动去重。',
  },
}

function operation(name, scope, method, path, description, properties = {}, required = []) {
  const inputSchema = {
    type: 'object',
    properties: method === 'POST' ? { ...properties, ...controls } : properties,
    additionalProperties: false,
  }
  if (required.length) inputSchema.required = required
  if (name === 'create_post') {
    // An omitted kind defaults to topic and also requires a title.
    inputSchema.if = { properties: { kind: { const: 'topic' } } }
    inputSchema.then = { required: ['title'] }
  }
  if (name === 'edit_post') {
    inputSchema.anyOf = Object.keys(postChanges).map((key) => ({ required: [key] }))
  }
  return { name, scope, method, path, description, inputSchema }
}

export const operations = [
  operation('agent_info', null, 'GET', '/me', '查看当前成员、授权的智能体、权限和到期时间。'),
  operation('list_events', 'events:read', 'GET', '/events', '查找社区活动。', {
    ...filters,
    includePast: { type: 'boolean', default: false, description: '是否包含已开始的活动。' },
  }),
  operation(
    'get_event',
    'events:read',
    'GET',
    '/events/{entryId}',
    '查看活动详情。feeFen 为报名费（分），0 为免费。',
    { entryId },
    ['entryId'],
  ),
  operation(
    'list_posts',
    'posts:read',
    'GET',
    '/posts',
    '查找话题和动态，含本人标记 mine 和正文版本 version。',
    filters,
  ),
  operation(
    'get_post',
    'posts:read',
    'GET',
    '/posts/{entryId}',
    '查看帖子详情，含本人标记 mine 和正文版本 version。',
    { entryId },
    ['entryId'],
  ),
  operation(
    'create_event',
    'events:create',
    'POST',
    '/events',
    '以当前成员身份发起活动。开始时间须在未来，报名截止时间默认为开始时间，且不能晚于开始时间。',
    {
      title,
      startsAt: time,
      location: string(80, '活动地点'),
      body,
      images,
      capacity: { type: 'integer', minimum: 1, maximum: 500, default: 12 },
      category: category('兴趣生活'),
      deadline: time,
    },
    ['title', 'startsAt', 'location'],
  ),
  operation(
    'create_post',
    'posts:create',
    'POST',
    '/posts',
    '以当前成员身份发帖。默认发布话题（topic），须填标题。动态（note）可省略标题。',
    {
      kind: { type: 'string', enum: ['topic', 'note'], default: 'topic' },
      title,
      body,
      images,
      category: category('日常闲聊'),
    },
    ['body'],
  ),
  operation(
    'edit_post',
    'posts:edit',
    'POST',
    '/posts/{entryId}/edit',
    '仅可编辑本人发布的话题和动态。请先读取帖子并核对 mine 和 version。至少提供 title、body、category 中的一项，动态可用空字符串清空标题。省略的字段以及原图片、视频、话题用途和进度均保留。版本冲突时请重新读取并核对。',
    { entryId, version: postVersion, ...postChanges },
    ['entryId', 'version'],
  ),
  operation(
    'comment',
    'comments:create',
    'POST',
    '/comments',
    '以当前成员身份评论活动或帖子，也可回复其中一条评论。',
    { entryId, body: string(500, '评论正文'), replyTo: string(80, '要回复的评论编号') },
    ['entryId', 'body'],
  ),
  operation(
    'join_event',
    'events:rsvp',
    'POST',
    '/events/{entryId}/join',
    '为当前成员报名免费活动。更改过的活动请先核对最新时间和地点并传入版本。付费活动需本人打开活动详情确认。',
    {
      entryId,
      version: {
        type: 'integer',
        minimum: 0,
        maximum: Number.MAX_SAFE_INTEGER,
        description: '从 get_event 或 list_events 获取的版本。省略表示初始版本 0。',
      },
    },
    ['entryId'],
  ),
  operation(
    'leave_event',
    'events:rsvp',
    'POST',
    '/events/{entryId}/leave',
    '取消当前成员的免费活动报名。付费活动需本人打开活动详情处理。',
    { entryId },
    ['entryId'],
  ),
]

function requiredScopes({ name, scope }) {
  if (!scope) return []
  return name === 'edit_post' ? ['posts:read', scope] : [scope]
}

export function canUseOperation(scopes, operation) {
  return requiredScopes(operation).every((scope) => scopes.includes(scope))
}

// Upload is an additional grant on a particular publication, never a standalone tool.
export function canUploadImages(scopes, operation) {
  if (!scopes.includes(imageScope)) return false
  const allowed = (op) => !!op.inputSchema.properties.images && scopes.includes(op.scope)
  return operation ? allowed(operation) : operations.some(allowed)
}

const json = (schema) => ({ 'application/json': { schema } })
const object = (properties) => ({ type: 'object', properties })
const array = (items) => ({ type: 'array', items })
const text = { type: 'string' }
const flag = { type: 'boolean' }
const integer = { type: 'integer' }
const timestamp = { type: 'string', format: 'date-time' }

function resultSchema(name, method) {
  if (name === 'agent_info') {
    return object({
      name: text,
      agent: text,
      scopes: array(text),
      previewOnly: { type: 'boolean', description: '仅限预览的令牌返回 true，写入时须传 dryRun=true。' },
      expiresAt: { type: 'integer', description: '令牌过期时间，Unix 毫秒时间戳。' },
    })
  }
  if (method === 'POST') {
    const summary = {
      create_event: {
        kind: text,
        title,
        category: text,
        startsAt: timestamp,
        deadline: timestamp,
        location: text,
        capacity: integer,
      },
      create_post: { kind: text, title, category: text },
      edit_post: { kind: text, title, category: text, version: postVersion },
      comment: { commentId: text },
      join_event: { joined: flag },
      leave_event: { joined: flag },
    }[name]
    let preview = { entryId, ...summary }
    if (name === 'edit_post') preview.body = body
    if (name === 'comment') preview = { entryId, body: text, replyTo: text }
    if (name.startsWith('create_')) {
      summary.imageCount = {
        type: 'integer',
        minimum: 1,
        maximum: images.maxItems,
        description: '有配图时返回张数。',
      }
      preview = { ...summary, body }
    }
    return object({
      dryRun: flag,
      replayed: flag,
      preview: object(preview),
      entryId,
      url: text,
      ...summary,
    })
  }
  const entry = {
    entryId,
    url: { type: 'string', format: 'uri' },
    kind: text,
    title,
    category: text,
    createdAt: timestamp,
    likeCount: integer,
    commentCount: integer,
  }
  if (name === 'get_event' || name === 'list_events') {
    Object.assign(entry, {
      startsAt: timestamp,
      deadline: timestamp,
      location: text,
      capacity: integer,
      cancelled: flag,
      attendeeCount: integer,
      version: integer,
      feeFen: { type: 'integer', minimum: 0, description: '每人报名费，单位为分。0 表示免费。' },
      joined: flag,
    })
  } else {
    entry.version = postVersion
    entry.mine = { type: 'boolean', description: '是否由当前令牌所属成员发布。' }
  }
  if (name.startsWith('list_')) return object({ items: array(object({ ...entry, excerpt: text })) })
  const comment = object({
    commentId: text,
    body: text,
    createdAt: timestamp,
    replyTo: {
      type: ['string', 'null'],
      description: '父评论编号。父评论已删除时为 deleted，独立评论为 null。',
    },
  })
  return object({ ...entry, body, comments: array(comment) })
}

function httpOperation({ name, scope, method, path, description, inputSchema }) {
  const parameters = []
  const properties = {}
  const required = []
  for (const [key, schema] of Object.entries(inputSchema.properties)) {
    const inPath = path.includes('{' + key + '}')
    const mandatory = inputSchema.required?.includes(key) ?? false
    if (inPath || method === 'GET') {
      parameters.push({ name: key, in: inPath ? 'path' : 'query', required: mandatory, schema })
    } else {
      properties[key] = schema
      if (mandatory) required.push(key)
    }
  }
  const op = {
    operationId: name,
    description: scope
      ? description + ' 需要权限 ' + requiredScopes({ name, scope }).join(' 和 ') + '。'
      : description,
    parameters,
    responses: {
      200: { description: '操作结果', content: json(resultSchema(name, method)) },
      default: {
        description: '请求失败',
        content: json({ type: 'object', required: ['error'], properties: { error: { type: 'string' } } }),
      },
    },
  }
  if (method === 'POST') {
    parameters.push({ name: 'Idempotency-Key', in: 'header', schema: controls.idempotencyKey })
    op.requestBody = {
      required: required.length > 0,
      content: json({ ...inputSchema, properties, required }),
    }
  }
  return op
}

export function openapi(origin) {
  const paths = {}
  for (const op of operations) {
    const route = (paths[op.path] ??= {})
    route[op.method.toLowerCase()] = httpOperation(op)
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'DN营里见',
      version: '1.2.0',
      description:
        '使用独立的智能体令牌。仅代表令牌所属成员操作。写入前可用 dryRun 预览，幂等键也可通过 Idempotency-Key 请求头提供。',
    },
    servers: [{ url: new URL('/api/agent/v1', origin).href }],
    security: [{ agentToken: [] }],
    components: { securitySchemes: { agentToken: { type: 'http', scheme: 'bearer' } } },
    paths,
  }
}
