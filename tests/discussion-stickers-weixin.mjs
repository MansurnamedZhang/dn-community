// Exercise emitted WeChat bindings and components with a local store and platform bridge.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, normalizeClass, reactive, ref, unref, watch } from 'vue'

const root = new URL('../.qa/mp-shared/', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const { usingComponents, componentPlaceholder } = JSON.parse(read('pages/detail.json'))
for (const [tag, name] of [
  ['sticker-picker', 'StickerPicker'],
  ['sticker-art', 'StickerArt'],
]) {
  assert.ok(usingComponents[tag]?.endsWith('/room/' + name), 'missing registration: ' + tag)
  assert.ok(componentPlaceholder?.[tag], 'missing subpackage placeholder: ' + tag)
}

// Resolve the compiler's generated keys from each component's WXML, including loop rows.
function bindings(file, section) {
  const markup = read(file + '.wxml')
  const tags = (section ? markup.split('id="' + section + '"')[1] : markup).match(/<[\w-]+\b[^>]*>/g)
  return (name, attr = 'bindtap', index = 0) => {
    const tag = tags
      .filter(
        (s) =>
          s.startsWith('<' + name + ' ') ||
          s
            .match(/class="([^"]+)"/)?.[1]
            .split(/[^\w-]+/)
            .includes(name),
      )
      .at(index)
    const expression = tag?.split(' ' + attr + '="{{')[1]?.split('}}"')[0]
    assert.ok(expression, file + ' missing ' + name + '.' + attr)
    return expression.split('.').at(-1)
  }
}
const detail = bindings('pages/detail', 'discussion')
const picker = bindings('room/StickerPicker')
const art = bindings('room/StickerArt')
const identity = (value) => value
const uni = { setNavigationBarTitle() {}, hideKeyboard() {} }
const vendor = {
  computed,
  ref,
  unref,
  watch,
  nextTickMP: nextTick,
  index: uni,
  defineComponent: identity,
  _export_sfc: identity,
  e: (...parts) => Object.assign({}, ...parts),
  f: (items, render) => items.map(render),
  n: normalizeClass,
  p: identity,
  o: identity,
  t: String,
  onShareAppMessage() {},
  onShow() {},
  onPullDownRefresh() {},
}

function load(file, modules = {}) {
  let component
  const exports = {}
  const register = (value) => (component = value)
  runInNewContext(
    read(file + '.js'),
    {
      exports,
      wx: { createPage: register, createComponent: register },
      require(id) {
        assert.ok(Object.hasOwn(modules, id), id)
        return modules[id]
      },
    },
    { filename: file + '.js' },
  )
  return component ?? exports
}
const stickers = load('lib/stickers')
const topics = load('lib/topics')
const components = { '../common/vendor.js': vendor, '../lib/stickers.js': stickers }
const Picker = load('room/StickerPicker', components)
const Art = load('room/StickerArt', components)

async function exercise(kind, scope) {
  const entry = reactive({
    id: kind + '-1',
    kind,
    authorId: 'host',
    images: [],
    likes: [],
    attendees: [],
    startsAt: 1000,
    capacity: 6,
    createdAt: 10,
    title: '周末徒步',
  })
  const state = reactive({ entries: [entry], chats: [], comments: [], me: { id: 'me', active: true } })
  let onLoad
  let fail = false
  const calls = []
  const scrolls = []
  const routes = []
  const page = load('pages/detail', {
    ...components,
    '../common/vendor.js': {
      ...vendor,
      index: { ...uni, pageScrollTo: ({ selector }) => scrolls.push(selector) },
      onLoad: (fn) => (onLoad = fn),
    },
    '../lib/commentAnchor.js': { useCommentAnchor: () => () => {} },
    '../lib/topics.js': topics,
    '../lib/presentation.js': load('lib/presentation'),
    '../lib/events.js': { advancedSignup: () => false, attendeeCount: () => 0, eventRange: String },
    '../lib/money.js': {},
    '../lib/share.js': { usePageShare: () => ({ sharing: ref(false), closeShare() {} }) },
    '../lib/store.js': {
      state,
      now: ref(100),
      eventTime: String,
      timeAgo: String,
      go: (path) => routes.push(path),
      toast() {},
      member: (id) => ({ id, name: id, active: true }),
      async act(type, data) {
        calls.push({ type, ...data })
        if (fail) return false
        const commentId = 'c' + calls.length
        state.comments.push({ id: commentId, authorId: state.me.id, createdAt: 100, ...data })
        // A refresh can already include someone else's newer comment.
        if (data.replyTo) {
          state.comments.push({
            id: 'other',
            authorId: 'host',
            entryId: entry.id,
            createdAt: 101,
            body: '见！',
          })
        }
        return { commentId }
      },
    },
  })
  const render = scope.run(() => page.setup({}))
  onLoad({ id: entry.id })
  await nextTick()
  const get = (name, attr, index) => render({}, {})[detail(name, attr, index)]
  const rows = () => get('reply', 'wx:for')
  const preview = () => get('sticker-art', 'u-p')
  const panel = reactive({ open: false, busy: false })
  const draw = scope.run(() => Picker.setup(panel))
  const grid = () =>
    draw(
      {
        ...panel,
        $emit(event, code) {
          assert.equal(event, 'send')
          get('sticker-picker', 'bindsend')(code)
        },
      },
      {},
    )
  function checkArt(props, code) {
    assert.equal(props?.code, code)
    const show = scope.run(() => Art.setup(props))
    const image = show(props, {})
    assert.equal(image[art('discussion-sticker', 'data-code')], code)
    const src = image[art('discussion-sticker', 'src')]
    assert.equal(src, stickers.readSticker(code).src)
    assert.match(src, /^\/room\/static\/stickers\/[ab]\d+\.png$/)
    assert.ok(existsSync(new URL(src.slice(1), root)), 'missing bundled sticker ' + src)
    image[art('discussion-sticker', 'binderror')]()
    const fallback = Object.values(show(props, {}))
    assert.ok(!fallback.includes(src) && fallback.includes(code), 'missing images fall back to readable text')
  }
  async function choose(pack, code) {
    const count = calls.length
    const props = () => get('sticker-picker', 'u-p')
    if (!props()?.open) get('comment-sticker-toggle')()
    Object.assign(panel, props())
    assert.ok(panel.open && !panel.busy)
    await nextTick()
    grid()[picker('stickers-tab', 'wx:for')][pack][picker('stickers-tab')]()
    await nextTick()
    const items = grid()[picker('stickers-grid', 'wx:for')][pack][picker('sticker-choice', 'wx:for')]
    const button = items.find((item) => item[picker('sticker-choice', 'data-code')] === code)
    assert.equal(button[picker('sticker-choice', 'aria-label')], '选择' + code)
    button[picker('sticker-choice')]()
    await nextTick()
    assert.equal(calls.length, count, 'selection must wait for Send')
    assert.equal(preview()?.size, 'pending')
    checkArt(preview(), code)
    Object.assign(panel, props() ?? { open: false })
    await nextTick()
  }

  const first = '[表情·见见·算我一个]'
  const second = '[表情·DN·好耶]'
  const message = '周六见！'
  const expected = { type: 'comment', entryId: entry.id, body: first }
  assert.ok(get('send', 'disabled'))
  await choose(0, first)
  get('remove-sticker')()
  assert.ok(!preview() && get('send', 'disabled'))
  await choose(0, first)
  assert.ok(!get('send', 'disabled'))
  await get('send')()
  assert.deepEqual(calls, [expected])
  assert.ok(!preview() && get('send', 'disabled'))
  const postedArt = detail('sticker-art', 'u-p', -1)
  checkArt(rows()[0][postedArt], first)

  await rows()[0][detail('link', 'bindtap', -1)]()
  const input = (value) => get('comment', 'bindinput')({ detail: { value } })
  input(message)
  await choose(0, first)
  await choose(1, second)
  assert.equal(get('comment', 'value'), message)
  const limit = '字'.repeat(500 - [...second].length - 1)
  input(limit)
  assert.ok(!get('send', 'disabled'))
  input(limit + '字')
  assert.ok(get('send', 'disabled'))
  await get('send')()
  assert.equal(calls.length, 1, 'the 500-character limit includes the newline and sticker code')
  input(message)
  const reply = { ...expected, body: message + '\n' + second, replyTo: 'c1' }
  fail = true
  const send = get('send')
  const pending = send()
  assert.ok(get('send', 'disabled'))
  await send()
  await pending
  assert.deepEqual(calls, [expected, reply], 'double tap must not duplicate a write')
  assert.equal(get('comment', 'value'), message)
  checkArt(preview(), second)
  fail = false
  await get('send')()
  assert.deepEqual(calls, [expected, reply, reply], 'retry preserves text, sticker and reply target')
  assert.equal(scrolls.at(-1), '#comment-c3', 'scroll to the confirmed comment')
  assert.equal(get('comment', 'value'), '')
  assert.ok(!preview() && get('send', 'disabled'))
  assert.ok(Object.values(rows()[1]).includes(message))
  checkArt(rows()[1][postedArt], second)

  if (kind === 'topic') {
    state.topicTools = true
    entry.topic = { type: 'help', status: 'resolved', version: 1 }
    entry.engagement = { acceptedId: 'c3' }
    await nextTick()
    const answer = render({}, {})[bindings('pages/detail')('sticker-art', 'u-p')]
    assert.equal(answer?.size, 'compact')
    checkArt(answer, second)
  }

  if (kind === 'topic' || kind === 'note') {
    // Exercise the actual visibility expression and captured tap handler, not just the API.
    const controls = bindings('pages/detail')
    const edit = (attr) => render({}, {})[controls('edit-post', attr)]
    state.postEditing = true
    state.me.role = 'admin'
    assert.ok(!edit('wx:if'), 'moderators cannot rewrite another author')
    state.me.id = entry.authorId
    state.me.role = 'member'
    assert.ok(edit('wx:if'))
    const tapEdit = edit('bindtap')
    tapEdit()
    assert.deepEqual(routes, ['/pages/write?kind=' + kind + '&id=' + entry.id])
    state.postEditing = false
    assert.ok(!edit('wx:if'), 'older service cannot handle post edits')
    tapEdit()
    state.postEditing = true
    state.me.active = false
    assert.ok(!edit('wx:if'))
    tapEdit()
    assert.equal(routes.length, 1)
    console.log('PASS compiled WeChat detail edit visibility and routing:', kind)
  }

  if (kind === 'event') {
    await choose(0, first)
    const stale = get('send')
    entry.hidden = true
    await nextTick()
    assert.ok(get('discussion-closed', 'wx:if'))
    assert.ok(!get('comment-sticker-toggle') && !get('send'))
    await stale()
    assert.equal(calls.length, 3, 'a hidden event rejects even a previously bound Send')
  }
}

for (const kind of ['topic', 'note', 'event']) {
  const scope = effectScope()
  try {
    await exercise(kind, scope)
    console.log('PASS compiled WeChat discussion stickers:', kind)
  } finally {
    scope.stop()
  }
}
