// Run the compiled page and component together with simulated WeChat input events.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, ref, unref, watch } from 'vue'

const read = (file) => readFileSync(new URL('../.qa/mp-shared/' + file, import.meta.url), 'utf8')
const room = 'room/chat'
const dialog = 'components/WechatExchange'
const identity = (x) => x
const noop = () => {}
const css = read(dialog + '.wxss')
assert.match(css, /\.exchange-mask[^{]*\{[^}]*position:fixed[^}]*height:100%/)
assert.match(css, /\.cramped[^{}]*\.exchange-note[^{}]*\{[^}]*display:none/)

function load(file, deps) {
  let component
  const register = (value) => (component = value)
  runInNewContext(read(file + '.js'), {
    wx: { createPage: register, createComponent: register },
    require: (name) => deps[name],
  })
  const wxml = read(file + '.wxml')
  return (props = {}, emit = noop) => {
    const render = component.setup(props, { emit })
    return (element, attr) => {
      const tag = wxml.match(new RegExp('<[^>]*\\b' + element + '\\b[^>]*>'))?.[0]
      const key = tag?.match(
        attr === 'cramped' ? /(\w+) && 'cramped'/ : new RegExp(attr + '="{{(?:[^"]*\\+ )?(\\w+)}}"'),
      )?.[1]
      assert.ok(key, file + ' missing ' + element + '.' + attr)
      return render({}, {})[key]
    }
  }
}

for (const [height, keyboard, resized, start] of [
  [720, 338, false, 'empty'],
  [720, 338, true, 'composer'],
  [530, 329, true, 'stickers'],
  [490, 322, false, 'stickers'],
]) {
  let windowHeight = height
  let resize
  const scope = effectScope()
  const vendor = {
    computed,
    ref,
    unref,
    watch,
    nextTickMP: nextTick,
    defineComponent: identity,
    _export_sfc: identity,
    getCurrentInstance: () => ({ proxy: {} }),
    onHide: noop,
    onShow: noop,
    onResize: noop,
    onBeforeUnmount: noop,
    onUnmounted: noop,
    index: {
      hideKeyboard: noop,
      hideToast: noop,
      getWindowInfo: () => ({ windowHeight }),
      onWindowResize: (fn) => (resize = fn),
      offWindowResize: noop,
    },
    e: Object.assign,
    t: String,
    o: identity,
    p: identity,
    s: identity,
  }
  const chat = {
    kind: ref('direct'),
    targetId: ref('peer'),
    mayRead: ref(true),
    initialized: ref(true),
    denied: ref(false),
    error: ref(''),
    loading: ref(false),
    draft: ref('draft'),
    reply: ref(),
    mentionId: ref(''),
    firstUnreadId: ref(0),
    pendingChecks: ref([]),
    messages: ref([]),
    serverTail: ref(0),
    summary: ref(),
    reload: noop,
  }
  const deps = {
    '../common/vendor.js': vendor,
    '../lib/store.js': {
      state: { me: { id: 'me', active: true }, unavailableDirectIds: [], blockedIds: [] },
      member: () => ({ active: true }),
    },
    '../lib/useChat.js': { useChat: () => chat },
  }
  const page = scope.run(() => load(room, deps)())
  const emit = (event, value) => page('wechat-exchange', 'bind' + event)(value)
  const props = {
    targetId: 'peer',
    get composerKeyboard() {
      return page('wechat-exchange', 'u-p')['composer-keyboard']
    },
  }
  const get = scope.run(() => load(dialog, deps)(props, emit))
  const input = (event, height) => get('exchange-input', 'bind' + event)({ detail: { height } })
  const mask = () => get('exchange-mask', 'style').maxHeight
  const composer = page('compose-input', 'bindkeyboardheightchange')
  if (start === 'stickers') {
    page('stickers-toggle', 'bindtap')()
    assert.equal(page('sticker-picker', 'u-p').open, true)
  }
  if (start === 'composer') {
    page('compose-input', 'bindfocus')({ detail: {} })
    composer({ detail: { height: keyboard } })
    assert.equal(props.composerKeyboard, keyboard)
    if (resized) windowHeight -= keyboard
  }
  get('exchange-open', 'bindtap')()
  assert.equal(page('sticker-picker', 'u-p').open, false)
  assert.equal(page('compose-input', 'disabled'), true)
  if (resized) {
    windowHeight = height - keyboard
    resize({ size: { windowHeight } })
    input('keyboardheightchange', keyboard)
    assert.equal(mask(), '100%')
    input('focus', 0)
  } else {
    input('focus', keyboard)
    input('keyboardheightchange', keyboard)
  }
  composer({ detail: { height: keyboard } })
  assert.equal(page('chat-room', 'style'), '')
  assert.equal(mask(), height - keyboard + 'px')
  assert.equal(Boolean(get('exchange-mask', 'cramped')), height - keyboard < 280)
  assert.equal(typeof get('exchange-submit', 'bindtap'), 'function')
  input('blur')
  input('keyboardheightchange', keyboard) // delayed positive height after Android back
  assert.equal(mask(), '100%')
  assert.equal(Boolean(get('exchange-mask', 'cramped')), false)
  input('focus', keyboard)
  input('keyboardheightchange', 0)
  assert.equal(mask(), '100%')
  get('exchange-close', 'bindtap')()
  assert.equal(page('compose-input', 'disabled'), false)
  assert.equal(page('compose-input', 'value'), 'draft')
  composer({ detail: { height: keyboard } })
  assert.equal(page('chat-room', 'style'), '', 'late keyboard event must not lift the unfocused composer')
  page('compose-input', 'bindfocus')({ detail: {} })
  assert.equal(page('chat-room', 'style'), keyboard + 'px')
  page('compose-input', 'bindblur')()
  assert.equal(page('chat-room', 'style'), '')
  if (height === 720) {
    // Shrink the window with the keyboard down, both before and after opening.
    windowHeight = 490
    get('exchange-open', 'bindtap')()
    input('focus', 322)
    assert.equal(mask(), '168px')
    input('keyboardheightchange', 0)
    windowHeight = 720
    resize({ size: { windowHeight } })
    input('keyboardheightchange', 322)
    assert.equal(mask(), '398px')
    input('blur')
    windowHeight = 490
    resize({ size: { windowHeight } })
    input('focus', 322)
    assert.equal(mask(), '168px')
  }
  scope.stop()
}
console.log('WeChat exchange keyboard layout event checks passed')
