// Drive the real compiled room, picker and useChat with a loopback WeChat store.
// Only vendor render helpers, page lifecycle and native screen measurements are simulated.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setTimeout as sleep } from 'node:timers/promises'
import { computed, effectScope, isRef, nextTick, ref, unref, watch } from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
// Look up prop and event bindings from the generated WXML, not minified variable names.
function binding(file, identifier, attribute) {
  const tag = read('room/' + file + '.wxml').match(new RegExp('<[^>]*\\b' + identifier + '\\b[^>]*>'))?.[0]
  const key = tag?.match(new RegExp(attribute + '="{{(?:\\w+\\.)?(\\w+)}}"'))?.[1]
  assert.ok(key, file + ' missing ' + identifier + '.' + attribute)
  return key
}
const chat = (element, attr) => binding('chat', element, attr)
const picker = (element, attr) => binding('StickerPicker', element, attr)
const identity = (x) => x

export async function weixinRoom(store, kind, id) {
  const scope = effectScope()
  const show = [],
    hide = []
  let onLoad, page, component
  const wx = {
    createPage: (value) => (page = value),
    createComponent: (value) => (component = value),
    hideKeyboard() {},
    setNavigationBarTitle() {},
    createSelectorQuery() {
      return {
        in() {
          return this
        },
        select() {
          return this
        },
        boundingClientRect() {
          return this
        },
        exec(cb) {
          cb([])
        },
      }
    },
  }
  const vendor = {
    computed,
    ref,
    isRef,
    unref,
    watch,
    getCurrentInstance: () => ({ proxy: {} }),
    nextTickMP: nextTick,
    defineComponent: identity,
    _export_sfc: identity,
    index: wx,
    onLoad: (fn) => (onLoad = fn),
    onShow: (fn) => show.push(fn),
    onHide: (fn) => hide.push(fn),
    onUnmounted() {},
    onResize() {},
    e: Object.assign,
    f: (list, map) => list.map(map),
    o: identity,
    t: String,
    p: identity,
  }
  const modules = {
    '../common/vendor.js': vendor,
    './store.js': store,
    '../lib/store.js': store,
    '../lib/share.js': { readCard: () => undefined },
  }
  function load(file) {
    const exports = {}
    runInNewContext(read(file + '.js'), {
      exports,
      wx,
      uni: wx,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      require(path) {
        assert.ok(modules[path], path)
        return modules[path]
      },
    })
    return exports
  }
  modules['./stickers.js'] = load('room/stickers')
  modules['../lib/useChat.js'] = load('lib/useChat')
  load('room/StickerPicker')
  load('room/chat')
  const render = scope.run(() => page.setup({}))
  const panel = scope.run(() => component.setup({}))
  const room = () => render({}, {})
  const props = () => room()[chat('sticker-picker', 'u-p')]
  let pending
  function grid() {
    return panel(
      {
        ...props(),
        $emit(event, code) {
          assert.equal(event, 'send')
          pending = room()[chat('sticker-picker', 'bindsend')](code)
        },
      },
      {},
    )
  }
  onLoad({ kind, id })
  show.forEach((fn) => fn())
  await nextTick()
  const deadline = Date.now() + 8000
  while (!props() || props().busy) {
    assert.ok(Date.now() < deadline, 'WeChat room ready')
    await sleep(50)
  }
  const draft = '小程序的文字草稿'
  room()[chat('compose-input', 'bindinput')]({ detail: { value: draft } })
  room()[chat('stickers-toggle', 'bindtap')]()
  assert.ok(props().open)
  return {
    async send(pack, codes, index) {
      grid()[picker('stickers-tab', 'wx:for')][pack][picker('stickers-tab', 'bindtap')]()
      const items = grid()[picker('sticker-choice', 'wx:for')]
      const code = picker('sticker-choice', 'data-code')
      assert.deepEqual(
        Array.from(items, (item) => item[code]),
        codes,
      )
      items[index][picker('sticker-choice', 'bindtap')]()
      assert.ok(pending)
      await pending
      pending = undefined
      assert.equal(room()[chat('compose-input', 'value')], draft)
    },
    check(codes) {
      const rows = room()[chat('chat-item', 'wx:for')]
      assert.deepEqual(
        Array.from(rows, (r) => r[chat('chat-sticker', 'data-code')]),
        codes,
      )
      for (const row of rows) {
        assert.equal(
          row[chat('chat-sticker', 'src')],
          modules['./stickers.js'].readSticker(row[chat('chat-sticker', 'data-code')]).src,
        )
      }
    },
    close() {
      hide.forEach((fn) => fn())
      scope.stop()
    },
  }
}
