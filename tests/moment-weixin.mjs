// Exercise the actual compiled WeChat controls. Android Back is checked separately on the phone.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { ref, shallowRef } from 'vue'

const read = (name) => readFileSync(new URL('../.qa/mp-shared/' + name, import.meta.url), 'utf8')
const lib = (name) => {
  const exports = {}
  runInNewContext(read('lib/' + name + '.js'), { exports })
  return exports
}
const key = lib('eventMoment')
const wheel = lib('momentWheel')
const same = (x) => x
let controller, sheetData
const errors = []
const vendor = {
  ref,
  shallowRef,
  defineComponent: same,
  _export_sfc: same,
  o: same,
  t: String,
  p: same,
  e: Object.assign,
  f: (list, fn) => list.map(fn),
  index: { showToast: (options) => errors.push(options.title) },
  inject(k) {
    assert.equal(k, key.momentKey)
    return controller.open
  },
}
const disposers = []
const timers = new Set()
function flush() {
  for (const cb of timers) cb()
  timers.clear()
}
function mount(name, props = {}, emit = () => {}) {
  const base = 'components/EventMoment' + name
  const tags = read(base + '.wxml').match(/<[\w-]+\b[^>]*>/g)
  const deps = {
    '../common/vendor.js': { ...vendor, onBeforeUnmount: (fn) => disposers.push(fn) },
    '../lib/eventMoment.js': key,
    '../lib/momentWheel.js': wheel,
  }
  let component
  runInNewContext(read(base + '.js'), {
    setTimeout: (fn) => {
      timers.add(fn)
      return fn
    },
    clearTimeout: (fn) => timers.delete(fn),
    require: (source) => deps[source],
    wx: { createComponent: (c) => (component = c) },
  })
  const render = component.setup(props, { emit, expose: (v) => (controller = v) })
  if (name === 'Sheet') sheetData = () => render(props, {})
  return (css, attr = 'bindtap') => {
    const tag = tags.find(
      (t) =>
        t.startsWith('<' + css + ' ') ||
        t
          .match(/class="([^"]+)"/)?.[1]
          .split(' ')
          .includes(css),
    )
    const binding = tag?.split(attr + '="{{')[1]?.split('}}"')[0]
    assert.ok(binding, css + '.' + attr)
    return render(props, {})[binding]
  }
}
const page = read('pages/write.wxml')
assert.equal(page.match(/<event-moment-sheet\b/g)?.length, 1)
assert.doesNotMatch(page + read('components/EventRulesEditor.wxml'), /<picker\b[^>]*mode="(date|time)"/)
const sheet = mount('Sheet')
const props = { day: '2027-01-31', time: '19:00', start: '2026-12-31', end: '2027-02-15', label: '开始' }
const updates = []
const fields = mount('Fields', props, (kind, value) => updates.push([kind, value]))
const shown = () => sheet('page-container', 'show')
function dismiss() {
  sheet('page-container', 'bindbeforeleave')()
  assert.equal(shown(), false)
  sheet('page-container', 'bindafterleave')()
}
const change = (...value) => sheet('wheel', 'bindchange')({ detail: { value } })
fields('pick-day')()
assert.equal(shown(), true)
assert.deepEqual([...sheet('wheel', 'value')], [1, 0, 30])
const late = sheet('wheel', 'bindchange')
change(1, 1, 30)
assert.deepEqual([...sheet('wheel', 'value')], [1, 1, 14])
assert.deepEqual(updates, [])
dismiss() // native Back reports leave, with no button tap
late({ detail: { value: [0, 0, 0] } })
assert.deepEqual(updates, [])
fields('pick-day')()
assert.deepEqual([...sheet('wheel', 'value')], [1, 0, 30])
change(1, 0, 3)
sheet('dismiss')()
dismiss()
assert.deepEqual(updates, [])
fields('pick-time')()
change(22, 48)
sheet('page-container', 'bindclickoverlay')()
dismiss()
assert.deepEqual(updates, [])
console.log(
  'PASS native leave, explicit cancellation and backdrop leave the value untouched. Reopen restores original.',
)
fields('pick-time')()
assert.deepEqual([...sheet('wheel', 'value')], [19, 0])
fields('pick-day')() // ignore rapid double taps
sheet('wheel', 'bindpickstart')()
assert.equal(sheet('commit', 'disabled'), true)
sheet('commit')()
assert.equal(shown(), true)
sheet('wheel', 'bindpickstart')()
change(0, 3)
sheet('wheel', 'bindpickend')()
flush()
assert.equal(sheet('commit', 'disabled'), true)
sheet('wheel', 'bindpickend')()
sheet('commit')() // final change has not arrived
assert.equal(shown(), true)
change(0, 5)
flush()
sheet('commit')()
sheet('commit')()
dismiss()
assert.deepEqual(updates, [['time', '00:05']])
fields('pick-day')()
change(1, 1, 30)
flush()
sheet('commit')()
dismiss()
assert.deepEqual(updates.at(-1), ['day', '2027-02-15'])
fields('pick-time')()
change(1, 0)
props.time = '20:00'
flush()
sheet('commit')()
dismiss()
assert.equal(updates.length, 2)
fields('pick-day')()
change(1, 1, 30)
flush()
disposers.at(-1)()
sheet('commit')()
dismiss()
assert.equal(updates.length, 2)
assert.deepEqual(errors, [])
const expired = mount('Fields', { ...props, day: '2026-12-29', start: '2026-12-31', label: '报名截止' }, () =>
  assert.fail('old deadline was overwritten'),
)
expired('pick-day')()
assert.deepEqual([...sheet('wheel', 'value')], [0, 0, 0])
assert.equal(Object.values(sheetData()).includes('2026-12-29'), true)
sheet('commit')()
dismiss()
const stale = mount('Fields', props, () => assert.fail('stale choice committed'))
stale('pick-day')()
change(1, 1, 30)
assert.equal(shown(), true)
change(1, 1, 29) // stale index from January, after the day column has shrunk
assert.equal(shown(), false)
assert.equal(errors.length, 1)
assert.equal(timers.size, 0)
dismiss()
console.log('PASS expired deadline retained without scrolling, stale index safely dismissed')
console.log(
  'PASS wheel bounds, no premature apply during scroll, confirm once, discard stale and unmounted edits',
)
