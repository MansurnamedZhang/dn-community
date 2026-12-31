import test from 'node:test'
import assert from 'node:assert/strict'
import { wheel } from '../src/lib/momentWheel.ts'

function roll(spec, previous, column, number) {
  const indices = [...previous.indices]
  indices[column] = previous.columns[column].indexOf(number)
  const next = wheel(spec, { columns: previous.columns, indices })
  assert.deepEqual(wheel({ ...spec, value: next.value }), next)
  return next
}

test('default date bounds clamp the entire initial date', () => {
  const early = wheel({ mode: 'date', value: '1969-12-30' })
  assert.equal(early.value, '1970-01-01')
  assert.deepEqual(early.indices, [0, 0, 0])
  assert.equal(early.columns[0].at(-1), 2999)
  assert.equal(wheel({ mode: 'date', value: '3000-01-01' }).value, '2999-12-31')
})

test('year changes preserve the displayed month and day when column offsets change', () => {
  const spec = { mode: 'date', value: '2026-10-21', start: '2026-10-15', end: '2027-11-30' }
  const original = wheel(spec)
  assert.deepEqual(original.indices, [0, 0, 6])
  const next = roll(spec, original, 0, 2027)
  assert.equal(next.value, '2027-10-21')
  assert.deepEqual(next.indices, [1, 9, 20])
  assert.deepEqual(roll(spec, next, 0, 2026), original)
  assert.deepEqual(wheel(spec), original)
})

test('short months and leap years clamp the day without rolling into March', () => {
  const spec = { mode: 'date', value: '2028-01-31', start: '2000-01-01', end: '2100-12-31' }
  const april = roll(spec, wheel(spec), 1, 4)
  assert.equal(april.value, '2028-04-30')
  const feb = roll(spec, april, 1, 2)
  assert.equal(feb.value, '2028-02-29')
  assert.equal(roll(spec, feb, 0, 2029).value, '2029-02-28')
  assert.equal(roll(spec, feb, 0, 2000).value, '2000-02-29')
  assert.equal(roll(spec, feb, 0, 2100).value, '2100-02-28')
})

test('the 31-day event finish window includes both endpoints across New Year', () => {
  const spec = { mode: 'date', value: '2026-12-10', start: '2026-12-29', end: '2027-01-29' }
  const first = wheel(spec)
  assert.deepEqual(first.columns, [[2026, 2027], [12], [29, 30, 31]])
  assert.equal(first.value, spec.start)
  const last = roll(spec, roll(spec, first, 2, 31), 0, 2027)
  assert.equal(last.value, spec.end)
  assert.deepEqual(last.columns[1], [1])
  assert.equal(last.columns[2].length, 29)
  assert.deepEqual(roll(spec, roll(spec, last, 2, 1), 0, 2026), first)
})

test('registration ends between today and the start date, including same-day events', () => {
  const spec = { mode: 'date', value: '2027-04-30', start: '2027-03-28', end: '2027-04-02' }
  const last = wheel(spec)
  assert.equal(last.value, spec.end)
  assert.deepEqual(last.columns[2], [1, 2])
  const first = roll(spec, last, 1, 3)
  assert.equal(first.value, spec.start)
  assert.deepEqual(first.columns[2], [28, 29, 30, 31])
  assert.deepEqual(wheel({ ...spec, end: spec.start }).columns, [[2027], [3], [28]])
})

test('midnight and minute zero survive repeated time changes', () => {
  const spec = { mode: 'time', value: '00:00' }
  const midnight = wheel(spec)
  assert.deepEqual(midnight.indices, [0, 0])
  assert.deepEqual(
    midnight.columns.map((column) => column.length),
    [24, 60],
  )
  const late = roll(spec, roll(spec, midnight, 0, 23), 1, 59)
  assert.equal(late.value, '23:59')
  const onHour = roll(spec, late, 1, 0)
  assert.equal(onHour.value, '23:00')
  assert.deepEqual(roll(spec, onHour, 0, 0), midnight)
})

test('minute bounds follow the selected hour and preserve the displayed minute', () => {
  const spec = { mode: 'time', value: '08:03', start: '08:20', end: '10:05' }
  const first = wheel(spec)
  assert.equal(first.value, '08:20')
  const middle = roll(spec, first, 0, 9)
  assert.equal(middle.value, '09:20')
  assert.equal(roll(spec, middle, 0, 10).value, '10:05')
})

test('invalid dates, times, limits and picker indices throw RangeError', () => {
  for (const value of ['2027-02-29', '2026-04-31', '2026-01-00', '2026-13-01', '2026-2-01', '']) {
    assert.throws(() => wheel({ mode: 'date', value }), RangeError)
  }
  for (const value of ['0:00', '24:00', '12:60', '12:34:00']) {
    assert.throws(() => wheel({ mode: 'time', value }), RangeError)
  }
  const spec = { mode: 'date', value: '2027-03-01' }
  assert.throws(() => wheel({ ...spec, end: '2027-02-29' }), RangeError)
  assert.throws(() => wheel({ ...spec, start: '2027-03-02', end: spec.value }), RangeError)
  assert.throws(() => wheel({ mode: 'time', value: '09:30', start: '10:00', end: '09:00' }), RangeError)
  const { columns } = wheel(spec)
  for (const indices of [
    [0, 0],
    [0, 12, 0],
    [0, 0, -1],
    [0, 0.5, 0],
  ]) {
    assert.throws(() => wheel(spec, { columns, indices }), RangeError)
  }
})
