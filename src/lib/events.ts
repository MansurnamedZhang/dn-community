import { computed } from 'vue'
import { state, now, member, img } from './store'
import { registrationGroup } from './presentation'
import type { Entry } from './model'

export const events = computed(() => state.entries.filter((e) => e.kind === 'event'))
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
  if (e.startsAt! <= now.value) return '已开始'
  if (e.attendees.includes(state.me.id)) return '已报名'
  if (e.deadline! <= now.value) return '已截止'
  if (e.attendees.length >= e.capacity!) return '已满员'
  return '报名中'
}
export function matches(e: Entry, query: string) {
  if (!query.trim()) return true
  const comments = state.comments.filter((r) => r.entryId === e.id).map((r) => r.body)
  return [e.title, e.body, e.category, e.location, member(e.authorId).name, ...comments]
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
