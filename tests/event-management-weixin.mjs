// Run the compiled MP editor with Vue reactivity and an in-memory store. No network or device required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, unref, watch } from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const markup = read('pages/write.wxml')
const script = read('pages/write.js')
const tags = markup.match(/<[\w-]+\b[^>]*>/g)
// Resolve generated keys from the template, including array classes and wx:for row bindings.
function binding(css, attribute, index = 0) {
  const tag = tags.filter((item) =>
    item
      .match(/class="([^"]+)"/)?.[1]
      .split(/[^\w-]+/)
      .includes(css),
  )[index]
  assert.ok(tag, 'Missing control .' + css)
  const expression = tag.split(attribute + '="{{')[1]?.split('}}"')[0]
  assert.ok(expression, 'Missing ' + attribute + ' on .' + css)
  return expression.split('.').at(-1)
}

const identity = (value) => value
const libraries = {}
for (const name of ['model', 'money', 'topics']) {
  const exports = {}
  runInNewContext(read('lib/' + name + '.js'), { exports })
  libraries['../lib/' + name + '.js'] = exports
}
const day = 86400000
const midnightUTC = Math.floor(Date.now() / day) * day
const images = ['/api/images/a?access=original', '/api/images/b?access=unavailable', '/static/art/lake.png']
const event = {
  id: 'hike',
  kind: 'event',
  authorId: 'host',
  title: '周末徒步',
  category: '运动户外',
  body: '自备饮用水',
  images: [images[0], images[2]],
  startsAt: midnightUTC + 2 * day + 18 * 3600000 + 12345,
  deadline: midnightUTC - day + 8 * 3600000 + 56789,
  location: '山脚集合',
  capacity: 6,
  attendees: [],
  feeFen: 1250,
  payNote: '集合后线下付款',
}

async function withEditor(changes, test) {
  const state = reactive({ me: { id: 'host', active: true }, entries: [{ ...event, ...changes }] })
  const calls = []
  let page, load, unload
  const scope = effectScope()
  const store = {
    state,
    now: ref(Date.now()),
    phase: ref('ready'),
    clock: (ms) => new Date(ms + 8 * 3600000).toISOString().slice(11, 16),
    eventPhotoDraft: () => images.slice(),
    img: (path) => (path.startsWith('/api/') ? 'https://example.invalid' + path : path),
    act: async (type, data) => {
      calls.push(structuredClone({ type, ...data }))
      return { entryId: event.id }
    },
    back() {},
    toast() {},
  }
  const modules = {
    ...libraries,
    '../lib/store.js': store,
    '../lib/photos.js': { releasePhoto() {} },
    '../common/vendor.js': {
      computed,
      reactive,
      ref,
      unref,
      watch,
      defineComponent: identity,
      _export_sfc: identity,
      index: { setNavigationBarTitle() {} },
      onLoad: (fn) => (load = fn),
      onUnload: (fn) => (unload = fn),
      e: (...parts) => Object.assign({}, ...parts),
      f: (items, render) => items.map(render),
      p: identity,
      o: identity,
      t: String,
    },
  }
  try {
    runInNewContext(script, {
      wx: { createPage: (component) => (page = component) },
      getCurrentPages: () => [page],
      require(id) {
        assert.ok(Object.hasOwn(modules, id), id)
        return modules[id]
      },
    })
    const render = scope.run(() => page.setup({}))
    load({ kind: 'event', id: event.id })
    await nextTick()
    const get = (css, attr = 'value', index) => render()[binding(css, attr, index)]
    const input = (css, value) => get(css, 'bindinput')({ detail: { value } })
    const save = () => get('publish', 'bindtap')()
    await test({ state, get, input, save, calls })
  } finally {
    unload?.()
    scope.stop()
  }
}

await withEditor(
  { hidden: true, eventVersion: 7, attendees: ['a', 'b'] },
  async ({ get, input, save, calls }) => {
    assert.ok(get('composer', 'wx:if'))
    assert.equal(get('kinds', 'wx:if'), false)
    assert.equal(get('event-edit-hidden', 'wx:if'), true)
    assert.equal(get('headline'), event.title)
    assert.equal(get('body'), event.body)
    assert.equal(get('date'), new Date(midnightUTC + 3 * day).toISOString().slice(0, 10))
    assert.equal(get('time'), '02:00')
    assert.equal(get('time', 'value', 1), '16:00')
    const tiles = get('tile', 'wx:for')
    assert.equal(tiles.length, 3)
    assert.equal(tiles[0][binding('preview', 'src')], 'https://example.invalid' + images[0])
    assert.equal(tiles[1][binding('preview', 'wx:if')], false)
    assert.equal(tiles[2][binding('preview', 'src')], images[2])
    assert.equal(get('fee-input'), '12.50')
    assert.equal(get('pay-note'), event.payNote)
    for (const control of ['fee-free', 'fee-paid', 'fee-input', 'pay-note'])
      assert.equal(get(control, 'disabled'), true, control)
    input('quota', '1')
    await save()
    assert.equal(calls.length, 0, 'cannot shrink below occupied seats')
    input('quota', '3')
    input('headline', '清晨徒步')
    await save()
    // Exact payload also excludes fee fields and any request to restore a hidden event.
    assert.deepEqual(calls, [
      {
        type: 'editEvent',
        entryId: event.id,
        version: 7,
        kind: 'event',
        title: '清晨徒步',
        body: event.body,
        category: event.category,
        location: event.location,
        capacity: 3,
        startsAt: event.startsAt,
        deadline: event.deadline,
        images,
      },
    ])
  },
)

await withEditor({}, async ({ get, save, calls }) => {
  assert.equal(get('fee-free', 'disabled'), false)
  get('fee-free', 'bindtap')()
  await save()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'editEvent')
  assert.equal(calls[0].version, 0)
  assert.equal(calls[0].feeFen, 0)
  assert.ok(!('payNote' in calls[0]))
})

await withEditor({ feeFen: 0, payNote: '' }, async ({ get, input, save, calls }) => {
  get('fee-paid', 'bindtap')()
  input('fee-input', '9.80')
  input('pay-note', '活动结束后付款')
  const changeDeadline = get('time', 'bindchange', 1)
  changeDeadline({ detail: { value: '16:01' } })
  await save()
  assert.equal(calls.length, 0, 'cannot move the deadline to another past time')
  changeDeadline({ detail: { value: '16:00' } })
  await save()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].type, 'editEvent')
  assert.equal(calls[0].deadline, event.deadline)
  assert.equal(calls[0].feeFen, 980)
  assert.equal(calls[0].payNote, '活动结束后付款')
})

await withEditor({}, async ({ state, get, input, save, calls }) => {
  input('headline', '保留本地修改')
  state.entries = [{ ...event, feeLocked: true }]
  await nextTick()
  assert.equal(get('headline'), '保留本地修改')
  assert.equal(get('fee-input', 'disabled'), true)
  for (const change of [{ eventVersion: 1 }, { hidden: true }]) {
    state.entries = [{ ...event, ...change }]
    await nextTick()
    assert.equal(get('headline'), '保留本地修改')
    assert.equal(get('event-edit-conflict', 'wx:if'), true)
    assert.equal(get('publish', 'disabled'), true)
    await save()
    assert.equal(calls.length, 0)
  }
})

for (const changes of [{ authorId: 'other' }, { cancelled: true }, { startsAt: midnightUTC }]) {
  await withEditor(changes, ({ get }) => {
    assert.ok(!get('composer', 'wx:if'))
    assert.equal(get('publish', 'bindtap'), undefined)
  })
}
console.log(
  'PASS compiled WeChat event editing, original photos and dates, fee and capacity locks, conflicts and access',
)
