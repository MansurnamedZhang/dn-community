import type { Entry, Listing } from './model'
import { priceLabel } from './money'
import { dateBadge, displayEntryBody, signupClosed } from './presentation'
import { topicStatusLabels, topicTypeLabels, topicTypeOf } from './topics'
import { sharePath, type ShareTarget } from './shareTarget'

export type PosterTheme = 'lake' | 'sunset' | 'night'
type Heading = { title: string; detail: string }
type Story = Heading & { category: string; intro: string }
export type PosterSummary =
  | (Heading & { kind: 'listing' | 'note' })
  | (Story & { kind: 'topic'; status: string })
  | (Story & {
      kind: 'event'
      location: string
      price: string
      limit: string
      mode: string
      deadline: string
    })
export interface PosterContent {
  theme: PosterTheme
  url: string
  summary?: PosterSummary
}

type Item = Entry | Listing
export const introLimit = { event: 60, topic: 100 }

export function posterText(value: string) {
  return value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim()
}

function removePrivateFields(text: string) {
  // Split before removing any values so an empty field can't consume the next label.
  const parts = text
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[^\S\r\n]+/g, ' ')
    .split(
      /(微信号?|电话|手机号?|入群码|邀请码|入驻码|登[录陆](?:码|凭证)|恢复码|设备码|激活码|验证码|门禁码|口令|密码|配对码|令牌)/,
    )
  const dateOrDuration =
    /^(?:(?:\d{4}[-./])?\d{1,2}[-./]\d{1,2}(?![\dA-Za-z-])|\d{1,2}:\d{2}\b|\d{1,4}\s*(?:年|月|日|天|小时|分钟|位))/
  const opening = /^[\s"'“‘「『【《（(<`]+/u
  // Consume a Markdown checkbox before treating "[" as a plain opening bracket.
  const listMarker =
    /^(?:\[[ \t]*(?:[xX-][ \t]*)?\]|\[|[>*·•‣⁃–—\u2190-\u2bff\u{1f000}-\u{1faff}]|[-+](?=\s)|\d{1,3}[、)）]|\d{1,3}[.．](?=\s))[\ufe0e\ufe0f]?/u
  for (let i = 1; i < parts.length; i += 2) {
    const tail = parts[i + 1]
    const separator = /^(?:\s*[是为])?(?:\s*[:：=])?\s*/.exec(tail)![0]
    // Quotes and list markers can be nested in either order.
    let value = tail.slice(separator.length).replace(opening, '')
    let listed = false
    let bracketed = false
    for (let marker; (marker = listMarker.exec(value)); ) {
      if (marker[0] === '[') bracketed = true
      else listed = true
      value = value.slice(marker[0].length).replace(opening, '')
    }
    // A labelled value in square brackets can contain spaces. Treat it as one field.
    const enclosed = bracketed && /^[^\]\r\n]+\]/.exec(value)
    // Community codes are 12 hex digits, sometimes pasted in groups across lines.
    const code =
      /^(?:[\da-f]{12}|[\da-f]{4}[\s-]+[\da-f]{4}[\s-]+[\da-f]{4}|[\da-f]{6}[\s-]+[\da-f]{6})(?![a-z0-9])/i.exec(
        value,
      )
    const guidance = /(?:无[需须]|不用|不需要|(?:如何|怎么)(?:领取|获取|申请))\s*$/.test(parts[i - 1])
    let rest = value
    if (enclosed) {
      // Exempt only an entire timestamp/duration, never a date-prefixed credential.
      if (dateOrDuration.exec(value)?.[0] === enclosed[0].slice(0, -1).trimEnd()) continue
      rest = value.slice(enclosed[0].length)
    } else if (code) rest = value.slice(code[0].length)
    else {
      // Keep instructions after a question or negation, not labelled passphrases.
      if (listed && !bracketed && guidance && /^[A-Za-z]+(?:-[a-z]+)* [A-Za-z\u4e00-\u9fff]/.test(value))
        continue
      // A list item may be a multi-word credential, including numbers and dashes.
      const phrase = listed && /^[\x21-\x7e]+ [A-Za-z]/.test(value)
      while (!dateOrDuration.test(rest) || (rest === value && phrase && !guidance)) {
        const group = /^([a-z0-9+#_-][\x21-\x7e]*)[ \t　]*/i.exec(rest)
        if (!group) break
        // Don't swallow a following English sentence as part of a grouped code.
        if (rest !== value && !phrase && !/^[A-Z0-9_+-]+$/.test(group[1]) && !/\d/.test(group[1])) break
        rest = rest.slice(group[0].length)
      }
    }
    if (rest === value) {
      if (!/[:：=]/.test(separator) || dateOrDuration.test(value)) continue
      // Keep a following paragraph, but still hide explicitly labelled passphrases.
      if (value && /[\r\n]/.test(separator) && !/口令|密码|微信/.test(parts[i])) continue
      rest = value.replace(/^[^\s，。！？、；;]+/, '')
    }
    parts[i] = ' '
    parts[i + 1] = rest.replace(/^["'”’」』】》）)\]>*`]+/u, '')
  }
  return parts.join('')
}

// Only auto-fill short, readable text. Don't carry links, obvious contact details
// or entry codes from member-only prose into the public image.
function extract(text: string, limit: number) {
  const clean = posterText(
    removePrivateFields(text).replace(
      /(?:https?:\/\/|www\.)[^\s，。！？、]+|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}/gi,
      ' ',
    ),
  )
  if (clean.length <= limit) return clean
  const prefix = clean.slice(0, limit - 1).replace(/[\ud800-\udbff，、。！？\s]+$/, '')
  const end = prefix.search(/[。？！][^。？！]*$/)
  return end >= limit * 0.6 ? prefix.slice(0, end + 1) : prefix + '…'
}

function localTime(time: number) {
  const iso = new Date(time + 8 * 3600000).toISOString()
  return { day: iso.slice(0, 10).replace(/-/g, '.'), clock: iso.slice(11, 16) }
}

function schedule(item: Entry) {
  if (!item.startsAt) return ''
  const start = localTime(item.startsAt)
  const { weekday } = dateBadge(new Date(item.startsAt).toISOString())
  const end = item.program?.endsAt && localTime(item.program.endsAt)
  return (
    start.day +
    '  ' +
    weekday +
    '  ' +
    start.clock +
    (end ? ' – ' + (end.day === start.day ? '' : end.day + ' ') + end.clock : '')
  )
}

function describe(item: Item, viewer: string, now: number): PosterSummary | undefined {
  const title = extract(item.title, 60)
  const { category } = item
  if (!('kind' in item) || item.kind === 'note') {
    if (!title || viewer !== item.authorId) return
    return 'kind' in item
      ? { kind: 'note', title, detail: '社区动态  ·  ' + category }
      : { kind: 'listing', title, detail: category + '  ·  ' + priceLabel(item.priceFen) }
  }
  if (item.kind === 'topic') {
    const status = item.topic?.status
    return {
      kind: 'topic',
      title: title || '社区话题',
      category,
      detail: topicTypeLabels[topicTypeOf(item)],
      status: status ? topicStatusLabels[status] : '',
      intro: extract(item.body, introLimit.topic),
    }
  }
  const mode = item.program?.rules.mode
  const deadline = item.deadline && localTime(item.deadline)
  const body =
    displayEntryBody(item, now).trim() ||
    item.program?.blocks.find((b) => b.type === 'text' && b.text?.trim())?.text
  return {
    kind: 'event',
    title: title || '社区活动',
    category,
    intro: extract(body || '', introLimit.event),
    location: extract(item.location || '', 80),
    detail: schedule(item),
    price: item.feeFen ? priceLabel(item.feeFen) + '/人' : '免费',
    limit: item.capacity ? '限 ' + item.capacity + ' 人' : '',
    mode: signupClosed(item, now)
      ? '报名已截止'
      : mode === 'invite'
        ? '仅限受邀'
        : mode === 'review'
          ? '报名需审核'
          : '直接报名',
    deadline: deadline ? deadline.day + ' ' + deadline.clock + ' 截止报名' : '',
  }
}

// This is the only data handed to the renderer. A generic invitation has no post metadata.
export function makePoster(
  target: ShareTarget,
  item: Item | undefined,
  viewer: string,
  url: string,
  theme: PosterTheme,
  includeSummary: boolean,
  now = Date.now(),
): PosterContent | undefined {
  if (!viewer || !item || item.id !== target.id || ('kind' in item ? item.kind : 'listing') !== target.kind)
    return
  if ('kind' in item ? item.cancelled || item.hidden : item.status !== 'active') return
  // The URL always comes from shareUrl. Refuse to render a mismatched link or added credentials.
  if (
    !/^(?:https:\/\/[a-z0-9.-]+(?::\d+)?|http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)\/#\//i.test(url) ||
    url.slice(url.indexOf('/#')) !== '/#' + sharePath(target)
  )
    return
  const result: PosterContent = { theme, url }
  if (includeSummary) {
    const summary = describe(item, viewer, now)
    if (summary) result.summary = summary
  }
  return result
}
