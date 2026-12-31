export type WheelSpec = {
  mode: 'date' | 'time'
  value: string
  start?: string
  end?: string
}

type Choice = { columns: number[][]; indices: number[] }

function monthDays(year: number, month: number) {
  if (month !== 2) return [4, 6, 9, 11].includes(month) ? 30 : 31
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
}

function parse(mode: WheelSpec['mode'], value: string) {
  const date = mode === 'date'
  const pattern = date ? /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/ : /^([01]\d|2[0-3]):[0-5]\d$/
  if (typeof value !== 'string' || !pattern.test(value)) throw new RangeError('Invalid wheel value')
  const parts = value.split(date ? '-' : ':').map(Number)
  if (date && (!parts[0] || !parts[2] || parts[2] > monthDays(parts[0], parts[1]))) {
    throw new RangeError('Invalid calendar date')
  }
  return parts
}

export function wheel(spec: WheelSpec, choice?: Choice): Choice & { value: string } {
  if (spec?.mode !== 'date' && spec?.mode !== 'time') throw new RangeError('Invalid wheel mode')
  const { mode, value } = spec
  const date = mode === 'date'
  const { start = date ? '1970-01-01' : '00:00', end = date ? '2999-12-31' : '23:59' } = spec
  const lower = parse(mode, start)
  const upper = parse(mode, end)
  const initial = parse(mode, value)
  if (start > end) throw new RangeError('Reversed wheel range')
  // Clamp the full initial value before selecting individual columns.
  const parts = value < start ? lower : value > end ? upper : initial
  if (
    choice !== undefined &&
    (!Array.isArray(choice?.columns) ||
      !Array.isArray(choice.indices) ||
      choice.columns.length !== parts.length ||
      choice.indices.length !== parts.length)
  ) {
    throw new RangeError('Invalid wheel choice')
  }

  const columns: number[][] = []
  const indices: number[] = []
  const selected: string[] = []
  let atStart = true
  let atEnd = true
  function pick(min: number, max: number, calendarMax = max) {
    const i = columns.length
    // An index refers to the previous column, whose first number may have changed.
    let n = parts[i]
    if (choice) {
      const index = choice.indices[i]
      const column = choice.columns[i]
      if (!Array.isArray(column) || !Number.isInteger(index) || index < 0 || index >= column.length) {
        throw new RangeError('Invalid wheel index')
      }
      n = column[index]
      if (!Number.isInteger(n) || n < min || n > max) {
        throw new RangeError('Invalid wheel selection')
      }
    }
    const first = atStart ? lower[i] : min
    const last = atEnd ? upper[i] : calendarMax
    n = Math.max(first, Math.min(last, n))
    columns.push(Array.from({ length: last - first + 1 }, (_, offset) => first + offset))
    indices.push(n - first)
    selected.push(String(n).padStart(date && i === 0 ? 4 : 2, '0'))
    atStart = atStart && n === lower[i]
    atEnd = atEnd && n === upper[i]
    return n
  }

  if (date) {
    const year = pick(1, 9999)
    const month = pick(1, 12)
    pick(1, 31, monthDays(year, month))
  } else {
    pick(0, 23)
    pick(0, 59)
  }
  return { columns, indices, value: selected.join(date ? '-' : ':') }
}
