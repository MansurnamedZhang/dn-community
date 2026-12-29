// Exercise the actual generated page and its WXML callbacks without a device or account.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, reactive, ref, unref, watch, effectScope } from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const markup = read('pages/edit.wxml')
const tag = (name) => {
  const el = [...markup.matchAll(/<(?:view|button)\b[^>]*>/g)].find(([line]) =>
    line
      .match(/class="([^"]+)"/)?.[1]
      .split(/[^\w-]+/)
      .includes(name),
  )
  assert.ok(el, name)
  return el[0]
}
// The compiler abbreviates data and handler keys. Look them up by element/attribute.
function key(el, attr) {
  const value = el.split(attr + '="{{')[1]?.split('}}"')[0]
  assert.ok(value, attr)
  return value.split('||')[0].split('.').at(-1)
}
const group = tag('avatar-group')
const option = tag('option')
const shuffle = key(tag('avatar-shuffle'), 'bindtap')
const selected = key(tag('avatar-current'), 'data-avatar')
const current = markup.match(/<avatar\b[^>]+bindloaded="[^"]+"[^>]*>/)[0]
const retry = key(tag('current-retry'), 'bindtap')
const imageTag = read('components/Avatar.wxml')
const submit = key(tag('save'), 'bindtap')
const models = {}
const load = (file, wx = {}) => {
  const exports = {}
  runInNewContext(read(file), {
    wx,
    exports,
    require(id) {
      assert.ok(Object.hasOwn(models, id), id)
      return models[id]
    },
  })
  return exports
}
const registry = load('lib/avatars.js')
models['../lib/avatars.js'] = registry
models['../common/vendor.js'] = {
  reactive,
  computed,
  ref,
  unref,
  watch,
  defineComponent: (c) => c,
  _export_sfc: (c) => c,
  onUnload() {},
  e: (...values) => Object.assign({}, ...values),
  o: (handler) => handler,
  t: String,
  // Vue normalizes kebab-case template bindings to component prop names.
  p: (props) =>
    Object.fromEntries(
      Object.entries(props).map(([name, value]) => [
        name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()),
        value,
      ]),
    ),
  f: (items, fn) => items.map(fn),
}
const saves = []
const state = reactive({ me: { active: true, id: 'local', name: '测试成员', tags: [], avatar: 1 } })
models['../lib/store.js'] = {
  state,
  back() {},
  toast() {},
  async act(type, input) {
    assert.equal(type, 'profile')
    saves.push(input)
    return true
  },
}
let editor, avatar
load('components/Avatar.js', {
  createComponent(component) {
    avatar = component
  },
})
load('pages/edit.js', {
  createPage(page) {
    editor = page
  },
})
const scope = effectScope()
function fireImage(render, event) {
  const props = render()[key(current, 'u-p')]
  assert.equal(props.trackLoad, true)
  const picture = scope.run(() =>
    avatar.setup(props, { emit: (name, id) => render()[key(current, 'bind' + name)](id) }),
  )
  const view = picture(props)
  assert.equal(view[key(imageTag, 'src')], '/static/art/avatar-' + render()[selected] + '.png')
  view[key(imageTag, 'bind' + event)]()
}
try {
  for (const initial of [0, 41, '11', null, 1, 10, 11, 20, 21, 30, 31, 40]) {
    state.me.avatar = initial
    const render = scope.run(() => editor.setup({}))
    const id = registry.avatarInfo(initial).avatar
    assert.equal(render()[selected], id)
    await render()[submit]()
    assert.equal(saves.at(-1).avatar, id)
    assert.equal(saves.at(-1).keepAvatar, true)
    for (const [index, category] of render()[key(group, 'wx:for')].entries()) {
      const before = render()[selected]
      category[key(group, 'bindtap')]()
      assert.equal(render()[selected], before)
      const choices = render()[key(option, 'wx:for')]
      assert.equal(choices.length, 10)
      const last = (index + 1) * 10
      choices.at(-1)[key(option, 'bindtap')]()
      assert.equal(render()[selected], last)
      fireImage(render, 'load')
      choices[0][key(option, 'bindtap')]()
      choices.at(-1)[key(option, 'bindtap')]()
      const previous = saves.length
      await render()[submit]()
      assert.equal(saves.length, previous, 'Returning to A after B requires a fresh preview')
      render()[shuffle]()
      assert.ok(render()[selected] < last && render()[selected] >= last - 9)
      const count = saves.length
      await render()[submit]()
      assert.equal(saves.length, count, 'A pending preview must not be saved')
      fireImage(render, 'error')
      await render()[submit]()
      assert.equal(saves.length, count, 'An unavailable avatar must not be saved')
      render()[retry]()
      await render()[submit]()
      assert.equal(saves.length, count, 'Retry is not proof of a successful load')
      fireImage(render, 'load')
      await render()[submit]()
      assert.equal(saves.length, count + 1)
      assert.equal(saves.at(-1).avatar, render()[selected])
      assert.equal(saves.at(-1).keepAvatar, false)
    }
  }
} finally {
  scope.stop()
}
console.log('PASS compiled WeChat avatar picker, fallback, four groups, shuffle and profile payloads')
