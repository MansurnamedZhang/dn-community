// Run the real MP template handlers with synthetic keyboard and navigation events.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const same = (x) => x
const target = { kind: 'topic', id: 'only-in-memory' }
const state = reactive({ me: { id: 'viewer' }, entries: [], chats: [], members: [] })
const scope = effectScope()
const cleanup = []
const requests = []
let keyboard,
  leave,
  provided,
  holding = 0,
  disposed = 0
const vendor = {
  computed,
  ref,
  watch,
  defineComponent: same,
  _export_sfc: same,
  t: String,
  e: Object.assign,
  f: (rows, fn) => rows.map(fn),
  o: same,
  p: same,
  onMounted: (fn) => fn(),
  onBeforeUnmount: (fn) => cleanup.push(fn),
  onUnload: (fn) => (leave = fn),
  provide: (_, v) => (provided = v),
  index: {
    onKeyboardHeightChange: (fn) => (keyboard = fn),
    offKeyboardHeightChange: (fn) => {
      assert.equal(fn, keyboard)
      keyboard = undefined
    },
    navigateTo: (options) => requests.push(options),
    showToast() {},
  },
}
const deps = {
  '../common/vendor.js': vendor,
  '../lib/store.js': { state, eventTime: () => '今天', member: () => ({ name: '发起人' }) },
  '../lib/share.js': {
    canShare: () => true,
    shareUrl: () => 'https://example.invalid',
    usePosterPicker: () => () => {
      holding++
      return () => holding--
    },
  },
}
function compiled(path) {
  const exports = {}
  let component
  const register = (v) => (component = v)
  runInNewContext(read(path + '.js'), {
    exports,
    wx: { createComponent: register, createPage: register },
    require: (name) => deps[name],
  })
  return component || exports
}
const session = compiled('lib/posterSession')
deps['../lib/posterSession.js'] = session
const editor = compiled('poster/editor')
const sheet = compiled('components/ShareSheet')
const markup = read('components/ShareSheet.wxml')
const props = { target }
const render = scope.run(() => sheet.setup(props, { emit() {} }))
function get(cls, attr = 'bindtap') {
  const tag = markup.match(new RegExp('<[^>]*\\b' + cls + '\\b[^>]*>'))?.[0]
  const key = tag?.match(new RegExp(attr + '="{{(?:[^"]*\\+ )?(\\w+)}}"'))?.[1]
  assert.ok(key, cls + '.' + attr)
  return render(props, {})[key]
}
function search() {
  assert.equal(get('share-layer', 'style'), '0px')
  get('search-field', 'bindfocus')()
  get('search-field', 'bindkeyboardheightchange')({ detail: { height: 300 } })
  assert.equal(get('share-layer', 'style'), '300px')
  keyboard({ height: 0 })
  assert.equal(get('share-layer', 'style'), '0px')
  keyboard({ height: 286 })
  get('search-field', 'bindblur')()
  keyboard({ height: 286 })
  assert.equal(get('share-layer', 'style'), '0px')
}
get('share-direct')()
search()
get('share-back')()
get('share-group')()
assert.equal(get('no-groups', 'wx:elif'), true)
assert.equal(get('search-field', 'bindfocus'), undefined)
assert.equal(get('share-send'), undefined)
get('secondary')()
state.entries.push({ kind: 'event', id: 'event', authorId: 'viewer', title: '活动' })
state.chats.push({ kind: 'event', targetId: 'event', joinVersion: 1 })
get('share-group')()
search()
get('search-field', 'bindfocus')()
keyboard({ height: 320 })
state.chats.pop()
await nextTick()
assert.equal(get('share-layer', 'style'), '0px')
assert.equal(get('no-groups', 'wx:elif'), true)
get('secondary')()
console.log('PASS direct and group keyboards, stale resize after blur, loss of last eligible group')
assert.ok(
  JSON.parse(read('app.json')).subPackages.some((p) => p.root === 'poster' && p.pages.includes('editor')),
)
get('share-poster')()
get('share-poster')()
assert.equal(requests.length, 1)
assert.equal(requests[0].url, '/poster/editor')
requests[0].fail()
assert.equal(holding, 0)
get('share-poster')()
const open = () => scope.run(() => editor.setup({}))
const first = open()
assert.equal(holding, 1)
assert.ok(Object.values(first({}, {})).some((v) => v?.target?.id === target.id))
assert.equal(session.takeEditor(), undefined)
provided.saved = {
  include: false,
  style: 'sunset',
  photo: {
    dispose() {
      disposed++
    },
  },
}
const draft = provided
leave()
assert.equal(holding, 0)
get('share-poster')()
const second = open()
assert.equal(provided, draft)
assert.equal(provided.saved.include, false)
assert.equal(provided.saved.style, 'sunset')
state.me.id = 'other'
assert.ok(!Object.values(second({}, {})).some((v) => v?.target?.id === target.id))
leave()
for (const fn of cleanup) fn()
scope.stop()
assert.equal(disposed, 1)
assert.equal(provided.saved, undefined)
assert.equal(keyboard, undefined)
assert.equal(holding, 0)
const policy = read('pages/legal.wxml')
assert.match(policy, /网页与小程序/)
assert.match(policy, /社区前台/)
assert.doesNotMatch(policy, /发布前草案|主体变更.*审核/)
console.log('PASS editor re-entry, failed navigation, account change, local draft cleanup and policy headers')
