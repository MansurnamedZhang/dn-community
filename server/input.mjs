import { randomBytes, randomUUID } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { categories } from '../src/lib/model.ts'
import { isAvatar } from '../src/lib/avatars.ts'
import { topicStatuses, topicTypes } from '../src/lib/topics.ts'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export function check(condition, message, status = 400) {
  if (!condition) throw new ApiError(status, message)
}

export function text(value, field, max, required = true) {
  if (value === undefined && !required) return ''
  check(typeof value === 'string' && !value.includes('\0'), `${field}格式不正确`)
  const result = value.trim()
  check(!required || result, `请填写${field}`)
  check(result.length <= max * 2 && [...result].length <= max, `${field}最多 ${max} 个字`)
  return result
}

export function profile(input) {
  const { avatar, tags } = input
  check(isAvatar(avatar), '请选择有效头像')
  check(Array.isArray(tags) && tags.length <= 6, '最多添加 6 个标签')
  return {
    avatar,
    tags: [...new Set(tags.map((tag) => text(tag, '标签', 12)))],
    name: text(input.name, '昵称', 24),
    bio: text(input.bio, '自我介绍', 160, false),
    offer: text(input.offer, '可以提供', 160, false),
    seek: text(input.seek, '正在寻找', 160, false),
  }
}

const imageLimit = 1.5 * 1024 * 1024
export function image(input) {
  check(typeof input === 'string', '图片格式不正确')
  const prefix = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(input)
  check(prefix, '只支持 JPEG、PNG 或 WebP 图片')
  const mime = prefix[1]
  const payload = input.slice(prefix[0].length)
  check(payload.length <= (imageLimit * 4) / 3, '每张图片须小于 1.5 MB', 413)
  const data = Buffer.from(payload, 'base64')
  check(data.length < imageLimit, '每张图片须小于 1.5 MB', 413)
  check(data.toString('base64') === payload, '图片编码不正确')
  // Only serve binary uploads with a matching signature, never a client-supplied content type.
  const valid = {
    'image/jpeg':
      data.length > 12 &&
      data.subarray(0, 3).toString('hex') === 'ffd8ff' &&
      data.subarray(-2).toString('hex') === 'ffd9',
    'image/png':
      data.length > 44 &&
      data.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
      data.subarray(-8, -4).toString('latin1') === 'IEND',
    'image/webp':
      data.length >= 20 &&
      data.subarray(0, 4).toString('latin1') === 'RIFF' &&
      data.readUInt32LE(4) + 8 === data.length &&
      ['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(data.subarray(8, 16).toString('latin1')),
  }
  check(valid[mime], '图片内容与格式不符')
  return { id: randomBytes(24).toString('hex'), mime, data }
}

export function eventFields(input, now, previousDeadline) {
  const { startsAt, deadline, capacity } = input
  // The UI shifts timestamps by UTC+8 before formatting them as ISO dates.
  check(
    Number.isSafeInteger(startsAt) && startsAt > now && startsAt + 8 * 3600000 <= 8.64e15,
    '开始时间应在未来',
  )
  check(
    Number.isSafeInteger(deadline) &&
      (deadline > now || deadline === previousDeadline) &&
      deadline <= startsAt,
    '报名截止时间应在未来且不晚于开始时间',
  )
  check(Number.isInteger(capacity) && capacity >= 1 && capacity <= 500, '名额应为 1 至 500 的整数')
  if (input.proxy !== undefined) check(typeof input.proxy === 'boolean', '代发标记应为布尔值')
  const proxy = input.proxy === undefined ? undefined : input.proxy ? 1 : null
  return { startsAt, deadline, capacity, location: text(input.location, '地点', 80), proxy }
}

export function publication(input, authorId, now) {
  const { kind, category, images = [] } = input
  check(['event', 'note', 'topic'].includes(kind), '请选择内容类型')
  check(categories.includes(category), '请选择有效分类')
  check(
    input.topicType === undefined || (kind === 'topic' && topicTypes.includes(input.topicType)),
    '请选择有效的话题类型',
  )
  check(Array.isArray(images) && images.length <= 3, '最多上传 3 张图片')
  check(
    [
      'engagement',
      'handlerId',
      'summary',
      'acceptedId',
      'interestIds',
      'responseCount',
      'responded',
      'follow',
    ].every((k) => !Object.hasOwn(input, k)),
    '发布时不能指定话题互动信息',
  )
  const entry = {
    id: randomUUID(),
    authorId,
    kind,
    category,
    title: text(input.title, '标题', 60, kind !== 'note'),
    body: text(input.body, '正文', 2000, kind !== 'event'),
    createdAt: now,
    attendees: [],
    likes: [],
  }
  if (kind === 'topic') {
    check(
      ['topic', 'pinned', 'pinnedAt', 'status', 'updates', 'version'].every(
        (key) => !Object.hasOwn(input, key),
      ),
      '发布时不能指定话题进度或置顶',
    )
    const type = input.topicType ?? 'discussion'
    if (type !== 'discussion') entry.topic = { type, status: topicStatuses[type][0], version: 0, updates: [] }
  }
  if (kind === 'event') Object.assign(entry, eventFields(input, now))
  const uploads = images.map(image)
  entry.images = uploads.map((upload) => '/api/images/' + upload.id)
  return { entry, uploads }
}
