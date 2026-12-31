import type { Entry } from './model'

// Only retire the standard signup instruction on a clearly marked, non-paying demo.
export function signupClosed(item: Entry, now: number) {
  return (
    (item.startsAt !== undefined && now >= item.startsAt) ||
    (item.deadline !== undefined && now >= item.deadline)
  )
}

export function displayEntryBody(item: Entry, now: number) {
  if (
    item.kind !== 'event' ||
    !item.feeFen ||
    !item.title?.startsWith('【示例】') ||
    !item.body.includes('请勿转账') ||
    !signupClosed(item, now)
  )
    return item.body
  return item.body.replace(
    /^想试试报名流程，可(?:以)?点「立即报名」查看示例收款说明，体验后直接退出即可。$/m,
    '本示例报名已截止，无法再体验报名流程。',
  )
}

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
