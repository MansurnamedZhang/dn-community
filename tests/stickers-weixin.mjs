// Drive the real compiled room, picker and useChat with a loopback WeChat store.
// Only vendor render helpers, page lifecycle and native screen measurements are simulated.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  computed,
  effectScope,
  isRef,
  nextTick,
  onScopeDispose,
  reactive,
  ref,
  shallowRef,
  unref,
  watch,
} from 'vue'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
// Look up prop and event bindings from the generated WXML, not minified variable names.
function binding(file, identifier, attribute, index = 0) {
  const tag = read('room/' + file + '.wxml')
    .match(new RegExp('<[^>]*\\b' + identifier + '\\b[^>]*>', 'g'))
    ?.at(index)
  const key = tag?.match(new RegExp(attribute + '="{{(?:\\w+\\.)?(\\w+)}}"'))?.[1]
  assert.ok(key, file + ' missing ' + identifier + '.' + attribute)
  return key
}
const chat = (element, attr) => binding('chat', element, attr)
const picker = (element, attr) => binding('StickerPicker', element, attr)
const identity = (x) => x
async function until(test, label) {
  const deadline = Date.now() + 9000
  while (!test()) {
    assert.ok(Date.now() < deadline, label)
    await sleep(40)
  }
}

export async function openWeixinChat(store, kind, id) {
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
    shallowRef,
    onScopeDispose,
    reactive,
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
  // A successful tap only means the outbox accepted the item. Observe the actual store reply.
  const confirmations = []
  const attempts = []
  const fault = {}
  const observedStore = {
    ...store,
    async chatRequest(input) {
      if (input.op === 'send' || input.op === 'sendContext') {
        attempts.push(input)
        if (fault.holdFirst && attempts.length === 1) {
          await fault.holdFirst.promise
          throw Object.assign(new Error('模拟请求发出前断网'), { status: 502 })
        }
      }
      const result = await store.chatRequest(input)
      if (input.op === 'send' || input.op === 'sendContext')
        confirmations.push({ body: input.body, id: result.id })
      return result
    },
  }
  const modules = {
    '../common/vendor.js': vendor,
    './store.js': observedStore,
    '../lib/store.js': observedStore,
    '../lib/share.js': { readCard: () => undefined, compactPreview: identity },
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
  modules['../lib/stickers.js'] = load('lib/stickers')
  modules['./chatOutbox.js'] = scope.run(() => load('lib/chatOutbox'))
  modules['../lib/useChat.js'] = load('lib/useChat')
  load('room/StickerPicker')
  load('room/chat')
  const render = scope.run(() => page.setup({}))
  const room = () => render({}, {})
  const props = () => room()[chat('sticker-picker', 'u-p')]
  onLoad({ kind, id })
  show.forEach((fn) => fn())
  await nextTick()
  await until(() => props() && !props().busy, 'WeChat room ready')
  return {
    room,
    props,
    component,
    scope,
    modules,
    attempts,
    confirmations,
    fault,
    chat,
    submit: () => room()[binding('chat', 'chat-send', 'bindtap', -1)](),
    close() {
      hide.forEach((fn) => fn())
      scope.stop()
    },
  }
}

export async function weixinRoom(store, kind, id) {
  const { room, props, component, scope, modules, attempts, confirmations, fault, close, submit } =
    await openWeixinChat(store, kind, id)
  const pickerProps = reactive({ open: false, busy: false })
  const panel = scope.run(() => component.setup(pickerProps))
  let emitted
  function grid() {
    return panel(
      {
        ...pickerProps,
        $emit(event, code) {
          assert.equal(event, 'send')
          emitted = code
          room()[chat('sticker-picker', 'bindsend')](code)
        },
      },
      {},
    )
  }
  const draft = '小程序的文字草稿'
  room()[chat('compose-input', 'bindinput')]({ detail: { value: draft } })
  room()[chat('stickers-toggle', 'bindtap')]()
  assert.ok(props().open)
  Object.assign(pickerProps, props())
  await nextTick()
  const rowsKey = chat('chat-item', 'wx:for')
  const codeKey = chat('chat-sticker', 'data-code')
  const srcKey = chat('chat-sticker', 'src')
  return {
    async send(pack, codes, index) {
      Object.assign(pickerProps, props())
      assert.ok(pickerProps.open && !pickerProps.busy)
      grid()[picker('stickers-tab', 'wx:for')][pack][picker('stickers-tab', 'bindtap')]()
      await nextTick()
      const grids = grid()[picker('stickers-grid', 'wx:for')]
      const items = grids[pack][picker('sticker-choice', 'wx:for')]
      const code = picker('sticker-choice', 'data-code')
      assert.deepEqual(
        Array.from(items, (item) => item[code]),
        codes,
      )
      emitted = undefined
      const previous = confirmations.length
      items[index][picker('sticker-choice', 'bindtap')]()
      assert.equal(emitted, codes[index])
      assert.equal(room()[chat('compose-input', 'value')], draft)
      await until(() => confirmations.length > previous, 'WeChat sticker confirmation')
      assert.equal(confirmations.length, previous + 1)
      assert.equal(confirmations[previous].body, codes[index])
      assert.ok(confirmations[previous].id > 0)
      await nextTick()
      assert.equal(room()[chat('compose-input', 'value')], draft)
    },
    async check(codes) {
      await until(() => room()[rowsKey]?.length === codes.length, 'WeChat sticker history')
      const rows = room()[rowsKey]
      assert.deepEqual(
        Array.from(rows, (row) => row[codeKey]),
        codes,
      )
      for (const row of rows) {
        assert.equal(row[srcKey], modules['../lib/stickers.js'].readSticker(row[codeKey]).src)
      }
    },
    async burst(code, before) {
      const rows = () => room()[rowsKey].slice(before)
      await until(() => room()[rowsKey]?.length === before, 'WeChat initial history')
      const pending = chat('delivery-clock', 'aria-label')
      const retry = chat('retry-send', 'catchtap')
      const items = grid()[picker('stickers-grid', 'wx:for')][0][picker('sticker-choice', 'wx:for')]
      const choiceKey = picker('sticker-choice', 'data-code')
      const choice = items.find((item) => item[choiceKey] === code)
      assert.ok(choice, 'WeChat repeated sticker available')
      const tap = choice[picker('sticker-choice', 'bindtap')]
      fault.holdFirst = Promise.withResolvers()
      try {
        tap()
        assert.ok(!props().busy)
        tap()
        assert.equal(room()[chat('compose-input', 'value')], draft)
        // The first chat-send button belongs to the report form.
        submit()
        assert.equal(room()[chat('compose-input', 'value')], '')
        assert.equal(attempts.length, 1)
        const visible = rows()
        assert.deepEqual(
          Array.from(visible, (row) => row[pending]),
          ['发送中', '排队中', '排队中'],
        )
        assert.deepEqual(
          Array.from(visible.slice(0, 2), (row) => row[codeKey]),
          [code, code],
        )
        assert.ok(Object.values(visible[2]).includes(draft))
      } finally {
        fault.holdFirst.resolve()
      }
      await until(
        () => confirmations.length === 2 && rows().some((row) => row[retry]),
        'WeChat single failure',
      )
      const failed = rows().filter((row) => row[retry])
      assert.equal(failed.length, 1)
      assert.equal(failed[0][codeKey], code)
      failed[0][retry]()
      await until(
        () => confirmations.length === 3 && rows().every((row) => !row[pending] && !row[retry]),
        'WeChat retry confirmed',
      )
      assert.deepEqual(
        attempts.map((input) => input.body),
        [code, code, draft, code],
      )
      assert.equal(new Set(attempts.map((input) => input.clientId)).size, 3)
      assert.equal(attempts[0].clientId, attempts[3].clientId)
      assert.equal(rows().length, 3)
      return [code, draft, code]
    },
    close,
  }
}
