// The store has already expressed these day numbers in Beijing time.
// UTC getters keep the grid independent of the device time zone.
const DAY = 86_400_000
export const weekdays = ['日', '一', '二', '三', '四', '五', '六']

export function monthStart(key: number, shift = 0) {
  const date = new Date(key * DAY)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + shift, 1) / DAY
}

export function calendarTitle(key: number, expanded: boolean) {
  const first = new Date(key * DAY)
  const month = first.getUTCMonth() + 1
  if (expanded) return first.getUTCFullYear() + '年' + month + '月'
  const last = new Date((key + 6) * DAY).getUTCMonth() + 1
  return month + '月' + (month === last ? '' : ' – ' + last + '月') + '活动'
}

export function calendarDays(key: number, expanded: boolean) {
  const first = expanded ? monthStart(key) : key
  const end = expanded ? monthStart(first, 1) : first + 7
  const start = expanded ? first - new Date(first * DAY).getUTCDay() : first
  const length = Math.ceil((end - start) / 7) * 7
  return Array.from({ length }, (_, i) => {
    const key = start + i
    const date = new Date(key * DAY)
    return {
      key,
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      week: weekdays[date.getUTCDay()],
      outside: key < first || key >= end,
    }
  })
}

// Three circular swiper slots. Keep the two adjacent pages populated across wraparound.
export function pageStep(from: number, to: number) {
  return ((to - from + 4) % 3) - 1
}

export function weekFor(key: number, today: number) {
  return today + Math.floor((key - today) / 7) * 7
}
