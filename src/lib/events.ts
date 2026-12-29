import { computed } from 'vue'
import { state, now, member, img } from './store'
import { registrationGroup } from './presentation'
import { identityText } from './memberBadges'
import type { Entry, Listing } from './model'

// Personal records and group chats use state.entries directly, including unlisted events.
export const events = computed(() => state.entries.filter((e) => e.kind === 'event' && !e.hidden))
export const myEvents = computed(() =>
  state.entries.filter(
    (e) => e.kind === 'event' && (e.authorId === state.me.id || e.attendees.includes(state.me.id)),
  ),
)
export const upcoming = computed(() =>
  events.value
    .filter(
      (e) =>
        registrationGroup(
          e.cancelled ? 'CANCELLED' : 'CONFIRMED',
          new Date(e.startsAt!).toISOString(),
          now.value,
        ) === 'UPCOMING',
    )
    .sort((a, b) => a.startsAt! - b.startsAt!),
)
export const active = (e: Entry) => !e.cancelled && e.startsAt! > now.value
export function status(e: Entry) {
  if (e.cancelled) return '已取消'
  if (e.hidden) return '已下架'
  if (e.startsAt! <= now.value) return '已开始'
  if (e.attendees.includes(state.me.id)) return '已报名'
  if (e.deadline! <= now.value) return '已截止'
  if (e.attendees.length >= e.capacity!) return '已满员'
  return '报名中'
}
export function matches(e: Entry | Listing, query: string) {
  if ('kind' in e && e.hidden) return false
  if (!query.trim()) return true
  return [e.title, e.body, e.category, 'location' in e ? e.location : '', identityText(member(e.authorId))]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase())
}
export function cover(e: Entry) {
  if (e.images.length) return img(e.images[0])
  const key =
    e.category === '运动户外' ? 'lake' : ['项目合作', '技术分享'].includes(e.category) ? 'studio' : 'coffee'
  return '/static/art/' + key + '.png'
}
