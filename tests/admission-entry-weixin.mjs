// Run the compiled access page with Vue and in-memory WeChat and identity APIs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, reactive, ref, unref, watch } from 'vue'

const root = process.argv[2] ?? resolve(import.meta.dirname, '../.qa/mp-shared')
const read = (ext) => readFileSync(resolve(root, 'pages/access.' + ext), 'utf8')
const script = read('js')
const tags = read('wxml').match(/<[\w-]+\b[^>]*>/g)
const gates = tags.filter((tag) => tag.startsWith('<gate ')).map((tag) => tag.match(/u-p="{{(\w+)}}"/)[1])
const pass = (value) => value
const ticket = 'a'.repeat(32)

// Compiler-generated keys change when the template changes. Resolve them from WXML.
function binding(css, attr) {
  const tag = tags.find((tag) =>
    tag
      .match(/class="([^"]+)"/)?.[1]
      .match(/[\w-]+/g)
      ?.includes(css),
  )
  const key = tag?.match(new RegExp(attr + '="{{(?:\\w+\\.)?(\\w+)}}"'))?.[1]
  assert.ok(key, 'Missing ' + attr + ' on .' + css)
  return key
}

async function scan(t, mode, pending = false) {
  let page, load, show, ready, unload
  const calls = []
  const modules = {
    '../common/vendor.js': {
      computed,
      reactive,
      ref,
      unref,
      watch,
      defineComponent: pass,
      _export_sfc: pass,
      o: pass,
      p: pass,
      n: pass,
      t: String,
      e: (...parts) => Object.assign({}, ...parts),
      f: (items, render) => items.map(render),
      onLoad: (fn) => (load = fn),
      onShow: (fn) => (show = fn),
      onReady: (fn) => (ready = fn),
      onHide() {},
      onUnload: (fn) => (unload = fn),
    },
    '../lib/store.js': { phase: ref('login'), isShared: ref(true) },
    '../lib/shareTarget.js': { parseTarget() {} },
    '../lib/identity.js': {
      isWeixinClient: true,
      parseAccessQuery: ({ join }) => ({ kind: 'join', ticket: join }),
      hasPriorLogin: () => true,
      pendingClaim: (value) => (pending && value === ticket ? 'saved' : ''),
      pendingShare() {},
      async identityRequest(op, fields) {
        calls.push([op, { ...fields }])
        if (op === 'venuePoll') return { status: 'pending' }
        return { mode, claim: 'fresh', expiresAt: Date.now() + 60_000 }
      },
    },
  }
  runInNewContext(script, {
    wx: { createPage: (value) => (page = value) },
    require(id) {
      if (id === '../common/assets.js') {
        const assets = {}
        runInNewContext(readFileSync(resolve(root, 'common/assets.js'), 'utf8'), { exports: assets })
        return assets
      }
      assert.ok(Object.hasOwn(modules, id), id)
      return modules[id]
    },
    setTimeout,
    clearTimeout,
  })
  const scope = effectScope()
  t.after(() => {
    unload()
    scope.stop()
  })
  const render = scope.run(() => page.setup({}))
  load({ join: ticket })
  show()
  ready()
  await setImmediate()
  assert.deepEqual(calls, pending ? [['venuePoll', { claim: 'saved' }]] : [['venueInspect', { ticket }]])
  const get = (css, attr, row = render()) => row[binding(css, attr)]
  assert.equal(get('venue-art', 'src'), '/static/posters/tea.jpg', 'admission banner must load from main')
  const login = () => gates.some((key) => render()[key]?.embedded)
  const setLoginBusy = (busy) => render()[read('wxml').match(/bindloginBusy="{{(\w+)}}"/)[1]](busy)
  return { get, login, calls, setLoginBusy }
}

test('审核码遇到登录历史仍默认填写，切换已有账号后可返回草稿', async (t) => {
  const { get, login, calls, setLoginBusy } = await scan(t, 'review')
  assert.equal(typeof get('venue-submit', 'bindtap'), 'function')
  assert.equal(get('access-back', 'aria-pressed'), true)
  assert.equal(get('access-recover', 'aria-pressed'), false)
  assert.equal(login(), false)
  get('venue-name', 'bindinput')({ detail: { value: '测试小雨' } })
  const kind = (attr) => get('venue-kind', attr, get('venue-kind', 'wx:for')[1])
  kind('bindtap')()
  assert.equal(get('venue-more', 'aria-expanded'), false)
  get('venue-more', 'bindtap')()
  get('venue-bio', 'bindinput')({ detail: { value: '喜欢画画' } })
  get('access-recover', 'bindtap')()
  assert.equal(login(), true)
  assert.equal(get('access-recover', 'aria-pressed'), true)
  assert.equal(get('access-back', 'aria-pressed'), false)
  assert.equal(get('venue-submit', 'bindtap'), undefined)
  setLoginBusy(true)
  assert.equal(get('access-back', 'disabled'), true)
  get('access-back', 'bindtap')()
  assert.equal(login(), true)
  setLoginBusy(false)
  assert.equal(get('access-back', 'disabled'), false)
  get('access-back', 'bindtap')()
  assert.equal(login(), false)
  assert.equal(get('access-back', 'aria-pressed'), true)
  assert.equal(get('venue-name', 'value'), '测试小雨')
  assert.equal(kind('aria-pressed'), true)
  assert.equal(get('venue-bio', 'value'), '喜欢画画')
  assert.equal(calls.length, 1)
})

test('同票据已提交时优先查询待审核申请', async (t) => {
  const { get, login } = await scan(t, 'review', true)
  assert.equal(get('venue-pending', 'wx:elif'), true)
  assert.equal(get('venue-submit', 'bindtap'), undefined)
  assert.equal(login(), false)
})

test('动态码遇到登录历史仍默认登录', async (t) => {
  const { get, login } = await scan(t, 'dynamic')
  assert.equal(login(), true)
  assert.equal(get('venue-submit', 'bindtap'), undefined)
})
