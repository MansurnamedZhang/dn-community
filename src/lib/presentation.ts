export function dateBadge(value: string) {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return { month: '—', day: '—', weekday: '' }
  const date = new Date(time + 8 * 3600000)
  return {
    month: String(date.getUTCMonth() + 1).padStart(2, '0'),
    day: String(date.getUTCDate()).padStart(2, '0'),
    weekday: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getUTCDay()]!,
  }
}
export function registrationGroup(status: string, startsAt: string, now = Date.now()) {
  return status !== 'CONFIRMED' ? 'CANCELLED' : Date.parse(startsAt) > now ? 'UPCOMING' : 'PAST'
}
