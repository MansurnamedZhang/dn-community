import test from 'node:test'
import assert from 'node:assert/strict'
import { calendarDays, calendarTitle, monthStart, pageStep, weekFor } from '../src/lib/calendar.ts'

const key = (year, month, day) => Date.UTC(year, month - 1, day) / 86_400_000

test('跨年周历由今天开始，展开后整月从周日列排起', () => {
  const today = key(2026, 12, 27)
  const week = calendarDays(today, false)
  assert.equal(calendarTitle(today, false), '12月 – 1月活动')
  assert.deepEqual(
    week.map((d) => d.day),
    [27, 28, 29, 30, 31, 1, 2],
  )
  assert.equal(calendarTitle(today, true), '2026年12月')
  const december = calendarDays(today, true)
  assert.equal(december[0].key, key(2026, 11, 29))
  assert.equal(december[0].week, '日')
  assert.equal(
    december.findIndex((d) => !d.outside),
    2,
  )
  assert.equal(december.at(-1).key, key(2027, 1, 2))
  assert.equal(monthStart(week.at(-1).key), key(2027, 1, 1))
})

test('月底翻月不会跳过二月，跨年和闰年按自然月处理', () => {
  assert.equal(monthStart(key(2028, 1, 31), 1), key(2028, 2, 1))
  assert.equal(monthStart(key(2027, 1, 31), -1), key(2026, 12, 1))
  assert.equal(monthStart(key(2026, 12, 31), 1), key(2027, 1, 1))
  for (const [year, month, count, rows] of [
    [2026, 2, 28, 4],
    [2028, 2, 29, 5],
    [2026, 8, 31, 6],
    [2100, 2, 28, 5],
  ]) {
    const grid = calendarDays(key(year, month, 21), true)
    assert.equal(grid.length, rows * 7)
    assert.equal(grid[0].week, '日')
    assert.equal(grid.at(-1).week, '六')
    assert.deepEqual(
      grid.filter((d) => !d.outside).map((d) => d.day),
      Array.from({ length: count }, (_, i) => i + 1),
    )
    assert.ok(grid.every((d, i) => d.key === grid[0].key + i))
  }
})

test('向前或向后循环翻页，收起时选中日仍在可视周内', () => {
  for (const from of [0, 1, 2]) {
    assert.equal(pageStep(from, from), 0)
    assert.equal(pageStep(from, (from + 1) % 3), 1)
    assert.equal(pageStep(from, (from + 2) % 3), -1)
  }
  const today = key(2026, 12, 31)
  for (const offset of [-366, -8, -7, -1, 0, 6, 7, 20, 62, 366]) {
    const selected = today + offset
    const first = weekFor(selected, today)
    assert.equal((today - first) % 7 === 0, true)
    assert.ok(first <= selected && selected < first + 7)
  }
})
