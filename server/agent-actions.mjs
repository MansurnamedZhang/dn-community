import { applyAgentAction } from './community.mjs'
import { check, text } from './input.mjs'
import { editPost } from './post-edit.mjs'

const editable = ['title', 'body', 'category']
const fields = {
  list_events: ['query', 'limit', 'includePast'],
  list_posts: ['query', 'limit'],
  get_event: ['entryId'],
  get_post: ['entryId'],
  create_event: [
    'title',
    'body',
    'startsAt',
    'deadline',
    'location',
    'capacity',
    'category',
    'images',
    'dryRun',
  ],
  create_post: ['kind', 'title', 'body', 'category', 'images', 'dryRun'],
  edit_post: ['entryId', 'version', ...editable, 'dryRun'],
  comment: ['entryId', 'body', 'replyTo', 'dryRun'],
  join_event: ['entryId', 'version', 'dryRun'],
  leave_event: ['entryId', 'dryRun'],
}

function eventTime(value, field) {
  const raw = text(value, field, 40)
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(raw) ? raw.replace(' ', 'T') + '+08:00' : raw
  const format =
    /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
  const date = format.exec(iso)?.[1]
  const timestamp = Date.parse(iso)
  // Date.parse can silently move February 30 into March. Check the date before applying the offset.
  check(
    date && Number.isFinite(timestamp) && new Date(date).getUTCDate() === Number(date.slice(8)),
    `${field}请使用有效的北京时间 YYYY-MM-DD HH:mm 或带时区的 ISO 时间`,
  )
  return timestamp
}

function beijing(ms) {
  return new Date(ms + 8 * 3600000).toISOString().replace('Z', '+08:00')
}

function read(sql, me, name, args) {
  const list = name.startsWith('list_')
  const event = name === 'list_events' || name === 'get_event'
  const where = [event ? "e.kind='event'" : "e.kind IN ('topic','note')"]
  if (event) where.push('NOT EXISTS (SELECT 1 FROM event_controls c WHERE c.entryId=e.id AND c.hidden=1)')
  const params = [me.id]
  if (list) {
    const { limit = 10, includePast = false } = args
    const query = text(args.query, '搜索词', 60, false)
    check(Number.isInteger(limit) && limit >= 1 && limit <= 30, 'limit 应为 1 至 30 的整数')
    check(typeof includePast === 'boolean', 'includePast 应为布尔值')
    if (event && !includePast) {
      where.push('e.startsAt>?')
      params.push(Date.now())
    }
    if (query) {
      const columns = ['title', 'body', 'category']
      if (event) columns.push('location')
      where.push('(' + columns.map((column) => `instr(lower(e.${column}),lower(?))`).join(' OR ') + ')')
      params.push(...columns.map(() => query))
    }
    params.push(limit)
  } else {
    where.push('e.id=?')
    params.push(text(args.entryId, '内容编号', 80), 1)
  }
  const extraColumns = event
    ? `, e.startsAt, e.deadline, e.location, e.capacity, e.cancelled,
       COALESCE((SELECT version FROM event_controls WHERE entryId=e.id),0) AS version,
       COALESCE((SELECT f.feeFen FROM event_fees f WHERE f.entryId=e.id),0) AS feeFen,
       (SELECT count(*) FROM attendees WHERE entryId=e.id) AS attendeeCount,
       EXISTS(SELECT 1 FROM attendees WHERE entryId=e.id AND userId=?) AS joined`
    : `, COALESCE((SELECT postVersion FROM post_edits WHERE entryId=e.id),0) AS version,
       e.authorId=? AS mine`
  const items = sql.all(
    `SELECT e.id AS entryId, e.kind, e.title, e.category, e.createdAt,
       ${list ? 'substr(e.body,1,180) AS excerpt' : 'e.body'},
       (SELECT count(*) FROM likes WHERE entryId=e.id) AS likeCount,
       (SELECT count(*) FROM comments WHERE entryId=e.id) AS commentCount
       ${extraColumns}
     FROM entries e WHERE ${where.join(' AND ')}
     ORDER BY ${event ? 'e.startsAt' : 'e.createdAt DESC'}, e.rowid DESC LIMIT ?`,
    ...params,
  )
  for (const item of items) {
    item.createdAt = beijing(item.createdAt)
    if (event) {
      item.startsAt = beijing(item.startsAt)
      item.deadline = beijing(item.deadline)
      item.cancelled = Boolean(item.cancelled)
      item.joined = Boolean(item.joined)
    } else item.mine = Boolean(item.mine)
  }
  if (list) return { items }
  const [entry] = items
  check(entry, '内容不存在或已删除', 404)
  entry.comments = sql.all(
    `SELECT id AS commentId, body, createdAt,
     CASE WHEN parentRemoved THEN 'deleted' ELSE replyTo END AS replyTo FROM comments
     WHERE entryId=? ORDER BY createdAt DESC, rowid DESC LIMIT 20`,
    entry.entryId,
  )
  for (const comment of entry.comments) comment.createdAt = beijing(comment.createdAt)
  return entry
}

function create(sql, me, name, args) {
  const event = name === 'create_event'
  const { kind = 'topic', category = event ? '兴趣生活' : '日常闲聊', capacity = 12 } = args
  if (!event) check(kind === 'topic' || kind === 'note', '请选择话题或动态')
  const action = {
    type: 'create',
    kind: event ? 'event' : kind,
    category,
    title: args.title,
    body: args.body,
    images: args.images,
  }
  if (event) {
    const startsAt = eventTime(args.startsAt, '开始时间')
    const deadline = args.deadline === undefined ? startsAt : eventTime(args.deadline, '报名截止时间')
    Object.assign(action, { startsAt, deadline, capacity, location: args.location })
  }
  const { entryId } = applyAgentAction(sql, me, action)
  const summary = { kind: action.kind, category, title: action.title?.trim() || '' }
  if (action.images?.length) summary.imageCount = action.images.length
  if (event) {
    Object.assign(summary, {
      startsAt: beijing(action.startsAt),
      deadline: beijing(action.deadline),
      capacity,
      location: action.location.trim(),
    })
  }
  if (args.dryRun) return { dryRun: true, preview: { ...summary, body: action.body?.trim() || '' } }
  return { entryId, ...summary }
}

// Keep the full member edit action out of applyAgentAction. Only pass text fields to editPost,
// which checks authorship and the version inside this same write transaction.
function edit(sql, me, entryId, args) {
  const { version } = args
  check(Number.isSafeInteger(version) && version >= 0, '请提供有效的帖子版本')
  check(
    editable.some((key) => Object.hasOwn(args, key)),
    '请至少提供标题、正文或分类中的一项',
  )
  const entry = sql.get(
    `SELECT id,authorId,kind,title,body,category,images FROM entries
     WHERE id=? AND kind IN ('topic','note')`,
    entryId,
  )
  check(entry, '帖子不存在或已删除', 404)
  const input = { kind: entry.kind, version }
  for (const key of editable) input[key] = Object.hasOwn(args, key) ? args[key] : entry[key]
  editPost(sql, me, entry, input, Date.now())

  // An unchanged edit keeps the current version. Return the persisted, normalized values.
  const result = sql.get(
    `SELECT e.id AS entryId,e.kind,e.title,e.category,e.body,COALESCE(p.postVersion,0) AS version
     FROM entries e LEFT JOIN post_edits p ON p.entryId=e.id WHERE e.id=?`,
    entryId,
  )
  if (args.dryRun) return { dryRun: true, preview: { ...result } }
  const { body, ...summary } = result
  return summary
}

// The caller owns the write transaction and must roll it back for every dry run,
// including notifications produced by the normal community actions.
export function runAgentAction(sql, me, name, args) {
  check(typeof name === 'string' && Object.hasOwn(fields, name), '不支持的操作')
  check(
    args && typeof args === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(args)),
    '参数应为对象',
  )
  check(
    Object.keys(args).every((key) => fields[name].includes(key)),
    '包含不支持的参数',
  )
  check(args.dryRun === undefined || typeof args.dryRun === 'boolean', 'dryRun 应为布尔值')
  if (name.startsWith('list_') || name.startsWith('get_')) return read(sql, me, name, args)
  if (name === 'create_event' || name === 'create_post') return create(sql, me, name, args)

  const entryId = text(args.entryId, '内容编号', 80)
  if (name === 'edit_post') return edit(sql, me, entryId, args)
  if (name === 'comment') {
    const { body, replyTo } = args
    const { commentId } = applyAgentAction(sql, me, { type: 'comment', entryId, body, replyTo })
    if (args.dryRun) {
      const preview = { entryId, body: body.trim() }
      if (replyTo !== undefined) preview.replyTo = replyTo.trim()
      return { dryRun: true, preview }
    }
    return { entryId, commentId }
  }
  check(name === 'join_event' || name === 'leave_event', '不支持的操作')
  const joined = name === 'join_event'
  applyAgentAction(sql, me, { type: joined ? 'join' : 'leave', entryId, version: args.version })
  const result = { entryId, joined }
  return args.dryRun ? { dryRun: true, preview: result } : result
}
