// Exercise the emitted WeChat search code with a reactive fixture and no real accounts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, nextTick, reactive, ref, watch } from 'vue'

const root = resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/mp-weixin')
const read = (file) => readFileSync(resolve(root, file), 'utf8')
function load(file, modules = {}, globals = {}) {
  const exports = {}
  runInNewContext(read('lib/' + file + '.js'), {
    ...globals,
    exports,
    require(key) {
      assert.ok(Object.hasOwn(modules, key), key)
      return modules[key]
    },
  })
  return exports
}

const event = {
  id: 'a',
  authorId: 'host',
  title: '春日骑行',
  category: '户外',
  kind: 'event',
  location: '湖边',
  program: { blocks: [{ items: [{ label: '签到', text: '取头盔' }] }] },
}
const state = reactive({
  members: [{ id: 'host', active: true, name: '小程', badge: { label: '领队' } }],
  entries: [event, { ...event, id: 'b', hidden: true }],
  listings: [
    { id: 'gear', authorId: 'host', title: '闲置手套', priceFen: 800, status: 'active' },
    { id: 'old', title: '已售车铃', status: 'sold' },
  ],
  comments: [
    { entryId: 'a', id: 'first', body: '周六' },
    { entryId: 'a', id: 'second', body: '下午出发' },
    { entryId: 'b', id: 'hidden', body: '仅下架活动可见' },
    { entryId: 'gear', id: 'wrong', body: '无关评论' },
  ],
})
const stickers = load('stickers')
const { searchContent: search } = load('search', {
  '../common/vendor.js': { computed },
  './store.js': { state, eventTime: () => '周六' },
  './memberBadges.js': load('memberBadges'),
  './money.js': load('money'),
  './stickers.js': stickers,
})
assert.deepEqual(
  Array.from(search('领队'), (row) => row.id),
  ['a', 'gear'],
)
for (const term of ['骑行', '湖边', '签到 取头盔']) {
  assert.equal(search(term).length, 1, term)
  assert.equal(search(term)[0].id, 'a')
}
for (const term of ['  ', '周六 下午', '仅下架活动可见', '已售车铃', '无关评论']) {
  assert.equal(search(term).length, 0, term)
}
assert.equal(search('闲置手套')[0].type, '橱窗')
assert.equal(search('下午')[0].comment.id, 'second')
state.comments.push({ entryId: 'a', id: 'gear-mention', body: '别忘了带手套' })
assert.deepEqual(
  Array.from(search('手套'), (row) => row.id),
  ['gear', 'a'],
)
state.comments.push({ entryId: 'a', id: 'also-in-title', body: '春日骑行' })
assert.equal(search('春日骑行')[0].comment, undefined)

const code = stickers.stickerPacks[0].items[0].code
state.comments.push({ entryId: 'a', id: 'art', body: code })
assert.equal(search(code).length, 0)
state.comments.push({ entryId: 'a', id: 'new', body: '🚲'.repeat(12) + '下午 C++ [v2].*\n' + code })
const [hit] = search('  c++ [V2].*  ')
assert.equal(hit.comment.keyword, 'C++ [v2].*')
assert.equal(hit.comment.after, '')
assert.ok(hit.comment.before.startsWith('…'))
assert.ok(hit.comment.before.isWellFormed())
assert.equal(search('下午').length, 1)
assert.equal(search('下午')[0].comment.id, 'new')
state.comments.pop()
assert.equal(search('下午')[0].comment.id, 'second')
state.entries[0].hidden = true
assert.equal(search('下午').length, 0)
state.comments = []
state.entries[0].hidden = false
assert.equal(search('下午').length, 0)
console.log('PASS WeChat comment previews, visibility, live removal, stickers and literal matches')

// Simulate the native viewport separately from Vue's state updates. A measurement
// may arrive after another image, a user gesture, or a different page becomes active.
function anchorFixture() {
  const scope = effectScope()
  const id = ref('')
  const jumps = []
  const providers = new Map()
  let ready,
    hide,
    unload,
    timer,
    measure,
    now = 0
  const vendor = {
    ref,
    watch,
    nextTickMP: nextTick,
    onReady(fn) {
      ready = fn
    },
    onHide(fn) {
      hide = fn
    },
    onUnload(fn) {
      unload = fn
    },
    provide: (key, fn) => providers.set(key, fn),
    inject: (key) => providers.get(key),
    index: {
      getWindowInfo: () => ({ windowHeight: 720 }),
      pageScrollTo: (opts) => jumps.push(opts.selector),
      createSelectorQuery: () => ({
        select(selector) {
          assert.equal(selector, jumps.at(-1))
          return this
        },
        boundingClientRect() {
          return this
        },
        exec(fn) {
          measure = (top) => fn([{ top, bottom: top + 120 }])
        },
      }),
    },
  }
  const anchor = load(
    'commentAnchor',
    { '../common/vendor.js': vendor },
    {
      Date: { now: () => now },
      setTimeout(fn) {
        assert.ok(!timer)
        return (timer = fn)
      },
      clearTimeout(fn) {
        if (fn === timer) timer = undefined
      },
    },
  )
  const touch = scope.run(() => anchor.useCommentAnchor(() => id.value))
  return {
    id,
    jumps,
    ready,
    hide,
    unload,
    touch,
    resize: anchor.usePhotoResizeNotice(),
    pending: () => !!timer,
    expire: () => {
      now += 15000
    },
    sample() {
      const fn = timer
      timer = undefined
      measure = undefined
      fn()
      assert.ok(measure)
      return measure
    },
    close: () => scope.stop(),
  }
}
for (const stop of ['touch', 'hide', 'unload', 'removed', 'expired']) {
  const a = anchorFixture()
  a.id.value = 'c1'
  await nextTick()
  assert.deepEqual(a.jumps, [])
  a.ready()
  await new Promise(setImmediate)
  assert.deepEqual(a.jumps, ['#comment-c1'])
  a.sample()(100)
  assert.equal(a.jumps.length, 1, 'no scroll while visible')
  a.resize()
  a.resize()
  a.sample()(800)
  assert.equal(a.jumps.length, 2, 'image pushed the comment below the fold')
  a.resize()
  a.sample()(-120)
  assert.equal(a.jumps.length, 3, 'a late image error moved the reply above the viewport')
  a.resize()
  const stale = a.sample()
  if (stop === 'removed') {
    a.id.value = ''
    await nextTick()
  } else if (stop === 'expired') a.expire()
  else a[stop]()
  stale(800)
  a.resize()
  assert.equal(a.pending(), false, stop)
  assert.equal(a.jumps.length, 3, stop)
  a.close()
}
const index = read('pages/index.wxml')
assert.match(index, /<view class="mp-header [^"]+">\s*<view class="top /)
assert.match(index, /search-cap[^]*?<\/view>\s*<\/view>\s*<\/view>\s*<view [^>]*search-list/)
assert.match(index, /<button wx:if="[^"]+"[^>]*aria-label="搜索社区"/)
assert.match(read('components/Showcase.wxml'), /<input [^>]*aria-label="搜索橱窗"[^>]*bindinput=/)
const styles = read('pages/index.wxss')
assert.match(styles, /min-width:\s*860px\)\s*\{[^{]*\.mp-header[^{]*\{[^}]*position:sticky/)
assert.match(styles, /\.mp-header[^{]*\{[^}]*position:sticky[^}]*top:0[^}]*z-index:12[^}]*background:/)
assert.match(styles, /\.navigation[^{]*\{[^}]*position:fixed[^}]*bottom:0/)
assert.match(read('pages/detail.wxml'), /class="page detail [^"]+"[^>]*bindtouchstart=/)
console.log('PASS WeChat sticky header, bottom nav, search controls, image reflow and anchor cleanup')
