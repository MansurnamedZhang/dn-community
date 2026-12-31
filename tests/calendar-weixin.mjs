// Run the compiled calendar filter against a fixed Beijing day, without a device.
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { computed, ref, unref } from 'vue'
import { loadWeixinStore } from './weixin-fixture.mjs'

const base = resolve('.qa/mp-shared')
const { store } = loadWeixinStore(base)
const read = (path) => readFileSync(resolve(base, path), 'utf8')
const identity = (item) => item
const vendor = {
  ref,
  computed,
  unref,
  defineComponent: identity,
  _export_sfc: identity,
  f: (items, callback) => items.map(callback),
  o: identity,
  p: identity,
  sr: identity,
  t: String,
  e: (...parts) => Object.assign({}, ...parts),
}
const midnight = Date.parse('2027-01-01T00:00:00+08:00')
const hour = (n) => midnight + n * 3600000
store.now.value = hour(12)
store.state.entries = [
  ['早场', 9, 12],
  ['晚场', 19, 21],
].map(([title, start, end], index) => ({
  id: 'case-' + index,
  kind: 'event',
  title,
  startsAt: hour(start),
  deadline: hour(start),
  images: [],
  attendees: [],
  location: '共享大厅',
  authorId: 'member',
  capacity: 10,
  program: { template: '自由活动', endsAt: hour(end), rules: { mode: 'direct' } },
}))
const events = {}
const shared = { ...store, member: () => ({ name: '测试成员' }) }
runInNewContext(read('lib/events.js'), {
  exports: events,
  require: (name) =>
    ({
      '../common/vendor.js': vendor,
      './store.js': shared,
      './model.js': { requiresApplication: () => false },
      './memberBadges.js': {},
    })[name],
})
const calendar = {}
runInNewContext(read('lib/calendar.js'), { exports: calendar })
let board
runInNewContext(read('components/EventBoard.js'), {
  wx: { createComponent: (component) => (board = component) },
  require: (name) =>
    ({
      '../common/vendor.js': vendor,
      '../lib/store.js': shared,
      '../lib/events.js': events,
      '../lib/calendar.js': calendar,
      '../lib/money.js': {},
    })[name],
})

const xml = read('components/EventBoard.wxml')
const select = xml.match(/bindselect="{{(\w+)}}"/)[1]
const showMonth = xml.match(/bindmonthChange="{{(\w+)}}"/)[1]
const rows = xml.match(/wx:for="{{(\w+)}}" wx:for-item="item"/)[1]
const filters = xml.match(/wx:for="{{(\w+)}}" wx:for-item="tab"/)[1]
const choose = xml.match(/bindtap="{{tab\.(\w+)}}"/)[1]
const render = board.setup({})
const today = store.dayKey(store.now.value)
function check(title) {
  const items = render()[rows]
  assert.equal(items.length, 1)
  assert.ok(Object.values(items[0]).includes(title), title)
}
check('晚场')
render()[select](today)
check('晚场')
render()
  [filters].find((row) => Object.values(row).includes('往期'))
  [choose]()
render()[select](today)
check('早场')
console.log('PASS compiled WeChat calendar: recent and past are disjoint today')

render()[select](undefined)
render()[showMonth](calendar.monthStart(today, -1))
render()
  [filters].find((row) => Object.values(row).includes('近期'))
  [choose]()
const empty = render()
assert.equal(empty[rows].length, 0)
for (const text of ['2026年12月 暂无近期活动', '下一场在 2027年1月', '查看全部近期活动']) {
  assert.ok(Object.values(empty).includes(text), text)
}
render()[showMonth](undefined)
check('晚场')
console.log('PASS compiled WeChat calendar: December empty state, January hint and unfiltered week')
store.now.value = hour(22)
render()[select](today)
assert.ok(Object.values(render()).includes('今天暂无进行中或即将开始的活动'))
