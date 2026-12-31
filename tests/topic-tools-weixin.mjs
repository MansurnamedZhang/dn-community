// Run the actual emitted WeChat components and WXML event bindings. The platform
// bridge is simulated, not a device. Live transport coverage lives in topics-cross.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, unref, watch } from 'vue'

const read = (file) => readFileSync(new URL('../.qa/mp-shared/' + file, import.meta.url), 'utf8')
const identity = (x) => x
const vendor = {
  computed,
  ref,
  unref,
  watch,
  defineComponent: identity,
  _export_sfc: identity,
  e: (...parts) => Object.assign({}, ...parts),
  f: (items, fn) => items.map(fn),
  t: String,
  p: identity,
  o: identity,
}
const topics = {}
runInNewContext(read('lib/topics.js'), { exports: topics })
const alice = { id: 'a', name: '测试成员甲', role: 'member', active: true }
const bob = { id: 'b', name: '测试成员乙', role: 'member', active: true }
const me = reactive({ ...alice })
const entry = reactive({
  id: 'one',
  title: '闲置显示器怎么借？',
  authorId: 'b',
  kind: 'topic',
  createdAt: 10,
  topic: { type: 'feedback', status: 'pending', version: 0, updates: [] },
  engagement: {},
})
const state = reactive({ me, entries: [entry], topicTools: true, notices: [], unavailableDirectIds: [] })
const events = []
const emit = (...args) => events.push(args)
const store = {
  state,
  member: (id) => (id === alice.id ? alice : bob),
  now: ref(100),
  detail: (id) => emit('detail', id),
  eventTime: String,
  timeAgo: String,
}
const modules = { '../lib/store.js': store, '../lib/topics.js': topics, '../common/vendor.js': vendor }
const scope = effectScope()
function component(name, props) {
  const prefix = 'components/' + name
  const tags = read(prefix + '.wxml').match(/<[\w-]+\b[^>]*>/g)
  let component
  runInNewContext(read(prefix + '.js'), {
    require(id) {
      assert.ok(Object.hasOwn(modules, id), id)
      return modules[id]
    },
    wx: { createComponent: (c) => (component = c) },
  })
  const render = scope.run(() => component.setup(props, { emit }))
  function get(css, attr = 'bindtap', row) {
    const tag = tags.find((s) =>
      s
        .match(/class="([^"]+)"/)?.[1]
        .split(/[^\w-]+/)
        .includes(css),
    )
    const expr = tag?.split(attr + '="{{')[1]?.split('}}"')[0]
    assert.ok(expr, css + ' ' + attr)
    return (row ?? render(props, {}))[expr.split('.').pop()]
  }
  function tap(css, row) {
    const onTap = get(css, 'bindtap', row)
    assert.equal(typeof onTap, 'function', css)
    return onTap({})
  }
  return { get, tap }
}
try {
  const props = reactive({ entry, busy: false, saved: 0, reporting: false })
  const card = component('TopicEngagement', props)
  card.tap('topic-respond')
  assert.deepEqual(events.pop(), ['respond', true])
  card.tap('topic-follow')
  assert.deepEqual(events.pop(), ['follow', 'result'])
  entry.engagement = { responded: true, follow: 'result' }
  await nextTick()
  card.tap('topic-follow')
  const choices = card.get('follow-mode', 'wx:for')
  assert.equal(choices.length, 3)
  card.tap('follow-mode', choices[1])
  assert.deepEqual(events.pop(), ['follow', 'progress'])
  entry.topic.status = 'resolved'
  card.tap('topic-respond')
  assert.deepEqual(events.pop(), ['respond', false])
  const follow = component('TopicFollows', { inbox: true })
  follow.tap('follow-row', follow.get('follow-row', 'wx:for')[0])
  assert.deepEqual(events.pop(), ['detail', 'one'])
  entry.topic.status = 'pending'
  me.role = 'admin'
  const progress = component('TopicProgress', props)
  progress.tap('topic-claim')
  assert.deepEqual(events.pop(), ['claim', true])
  entry.engagement.handlerId = me.id
  progress.tap('topic-claim')
  assert.deepEqual(events.pop(), ['claim', false])
  entry.authorId = me.id
  entry.topic = { type: 'help', status: 'resolved', version: 2, updates: [] }
  props.accepted = { id: 'answer', authorId: 'b', body: '前台可以登记' }
  progress.tap('topic-reopen')
  assert.deepEqual(events.pop(), ['reopen'])
  entry.topic = { type: 'discussion', version: 3, updates: [] }
  entry.engagement = {}
  card.tap('summary-edit')
  card.get('summary-note', 'bindinput')({ detail: { value: '大家同意在前台登记。' } })
  card.tap('summary-submit')
  assert.deepEqual(events.pop(), ['summary', 3, '大家同意在前台登记。'])
  console.log(
    'PASS WeChat compiled follow, response and withdrawal, result routing, claims, reopen and summary',
  )
} finally {
  scope.stop()
}
