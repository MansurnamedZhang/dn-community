import { computed } from 'vue'
import { state, now, member, img, eventTime, dayKey, clock } from './store'
import { requiresApplication } from './model'
import { identityText } from './memberBadges'
import type { Entry, Listing } from './model'

// Personal records and group chats use state.entries directly, including unlisted events.
export const events = computed(() => state.entries.filter((e) => e.kind === 'event' && !e.hidden))
export const myEvents = computed(() =>
  state.entries.filter(
    (e) =>
      e.kind === 'event' &&
      (e.authorId === state.me.id ||
        e.attendees.includes(state.me.id) ||
        ['pending', 'waiting', 'offered'].includes(e.admission?.mine?.status || '')),
  ),
)
export const upcoming = computed(() => events.value.filter(active).sort((a, b) => a.startsAt! - b.startsAt!))
export function active(e: Entry) {
  return !e.cancelled && (e.program?.endsAt ?? e.startsAt!) > now.value
}
export function eventRange(e: Entry) {
  const start = e.startsAt || 0
  const end = e.program?.endsAt
  return eventTime(start) + (end ? '–' + (dayKey(start) === dayKey(end) ? clock(end) : eventTime(end)) : '')
}
export const attendeeCount = (e: Entry) => e.attendeeCount ?? e.attendees.length
export const lastEventDay = (e: Entry) => dayKey(e.program ? e.program.endsAt - 1 : e.startsAt!)
export const eventFilters = ['近期', '我参与的', '往期'] as const
export type EventFilter = (typeof eventFilters)[number]

// Other dates switch tabs on selection. Today can belong to either tab, so
// its marker and list must both respect the selected range.
export function matchesEventDay(e: Entry, key: number, mode: EventFilter) {
  if (e.cancelled || e.startsAt === undefined || dayKey(e.startsAt) > key || lastEventDay(e) < key)
    return false
  return mode === '我参与的' || key !== dayKey(now.value) || active(e) === (mode === '近期')
}

export const advancedSignup = (e: Entry) => !!e.program && requiresApplication(e.program.rules)
export const canApply = (e: Entry) => ['报名中', '可申请'].includes(status(e))
export function status(e: Entry) {
  if (e.cancelled) return '已取消'
  if (e.hidden) return '已下架'
  if (e.startsAt! <= now.value) return e.program ? (active(e) ? '进行中' : '已结束') : '已开始'
  if (e.attendees.includes(state.me.id)) return '已报名'
  if (e.deadline! <= now.value) return '已截止'
  const rules = e.program?.rules
  if (rules?.opensAt && now.value < rules.opensAt) return '即将开放'
  if (rules?.mode === 'invite' && !e.admission?.invited && e.authorId !== state.me.id) return '仅限受邀'
  const req = e.admission?.mine
  if (
    req?.needsReconfirm &&
    ['pending', 'waiting', 'offered'].includes(req.status) &&
    (req.expiresAt === undefined ? req.status !== 'offered' : req.expiresAt > now.value)
  )
    return '待确认安排'
  if (req?.status === 'pending') return '待审核'
  if (req?.status === 'waiting') return '候补中'
  if (req?.status === 'offered' && req.expiresAt! > now.value) return '待确认'
  if (attendeeCount(e) + (e.admission?.offered || 0) >= e.capacity!)
    return rules?.waitlist ? '可候补' : '已满员'
  if (rules?.mode === 'review' && e.authorId !== state.me.id) return '可申请'
  return '报名中'
}
export function matches(e: Entry | Listing, query: string) {
  if ('kind' in e && e.hidden) return false
  if (!query.trim()) return true
  const program = 'program' in e && e.program
  const content = program
    ? program.blocks
        .map((b) => [b.title, b.text, ...(b.items || []).map((i) => i.label + ' ' + i.text)].join(' '))
        .join(' ')
    : ''
  return [
    e.title,
    e.body,
    e.category,
    'location' in e ? e.location : '',
    content,
    identityText(member(e.authorId)),
  ]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}
export function cover(e: Entry) {
  if (e.images.length) return img(e.images[0])
  if (e.program?.template === '工作坊') return '/static/art/studio.png'
  if (e.program?.template === '路演交流' || e.program?.template === '长期学习')
    return '/static/art/coffee.png'
  if (e.program?.template === '极简约伴') return '/static/art/lake.png'
  const key =
    e.category === '运动户外' ? 'lake' : ['项目合作', '技术分享'].includes(e.category) ? 'studio' : 'coffee'
  return '/static/art/' + key + '.png'
}
