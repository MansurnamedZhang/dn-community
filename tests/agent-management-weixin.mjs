// Exercise the emitted WeChat page and store. Only the platform bridge is simulated.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, isRef, nextTick, normalizeClass, reactive, ref, unref, watch } from 'vue'
import { runtimeSite } from './runtime.mjs'
import { loadWeixinStore } from './weixin-fixture.mjs'

const root = resolve(import.meta.dirname, '../.qa/mp-shared')
const read = (path) => readFileSync(resolve(root, path), 'utf8')
const site = await runtimeSite()
const scope = effectScope()
let stage = 'loopback'

async function post(path, data, headers) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: 'POST',
    headers,
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  return response.json()
}

const web = (path, data, session) =>
  post(path, data, {
    Origin: site.origin,
    'Content-Type': 'application/json',
    ...(session && { Authorization: 'Bearer ' + session }),
  })

const storage = new Map()
let leaked = false
function audit(...values) {
  if (JSON.stringify(values).includes('dn_agent_')) leaked = true
}

let session, issued, requestId, bridgeError, delay
let attempts = 0
let copies = 0
let copyFailed = false
const confirmations = []
const actions = []
const name = '小程序编辑助手'

async function dispatch({ url, method, header, data, success }) {
  // Never send a build URL to fetch, even on unexpected requests.
  const path = ['login', 'action'].find((p) => url === store.img('/api/' + p))
  const headers = new Headers(header)
  assert.ok(path && method === 'POST')
  assert.ok(headers.get('x-dn-client') === 'weixin' && !headers.has('origin'))
  if (path === 'action') {
    assert.ok(session && headers.get('authorization') === 'Bearer ' + session)
    assert.ok(data.type === 'agentKeys' && typeof data.action === 'string')
  }
  headers.set('Referer', 'https://servicewechat.com/' + site.appid + '/1/page-frame.html')
  audit(data, header)
  const result = await post(path, data, headers)
  if (path === 'login') {
    assert.ok(result.token && result.state.agentAccess === true)
    session = result.token
  } else {
    const { keys, history, token, issuedId } = result
    assert.ok(Array.isArray(keys) && Array.isArray(history))
    assert.ok(Object.keys(result).every((k) => ['keys', 'history', 'token', 'issuedId'].includes(k)))
    audit(keys, history, issuedId)
    if (data.action === 'create' || data.action === 'rotate') {
      assert.ok(data.name === name && typeof data.requestId === 'string' && data.requestId !== requestId)
      assert.ok(
        data.action === 'create'
          ? data.days === 30 && data.previewOnly === false
          : data.days === 7 && data.previewOnly === true,
      )
      assert.deepEqual([...data.scopes].sort(), ['events:read', 'posts:edit', 'posts:read'])
      assert.ok(/^dn_agent_[A-Za-z0-9_-]{43}$/.test(token) && token !== issued)
      issued = token
      requestId = data.requestId
    } else assert.ok(!Object.hasOwn(result, 'token'))
    actions.push(data.action)
    if (delay && delay.owner === session) await delay.promise
  }
  success?.({ statusCode: 200, data: result })
}

const uni = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync(key, value) {
    audit(key, value)
    storage.set(key, value)
  },
  removeStorageSync: (key) => storage.delete(key),
  showToast(options) {
    audit(options)
    if (options.title.includes('复制失败')) copyFailed = true
  },
  pageScrollTo() {},
  showModal(options) {
    audit(options)
    confirmations.push(options.title)
    options.success({ confirm: confirmations.length > 1 })
  },
  setClipboardData({ data, success, fail }) {
    attempts++
    if (!issued || data !== issued) {
      bridgeError = new Error('Unexpected clipboard value')
      return fail()
    }
    if (attempts === 1) return fail()
    copies++
    success?.()
  },
  request(options) {
    dispatch(options).catch((error) => {
      bridgeError = error
      options.fail?.()
    })
  },
}

async function until(check) {
  const deadline = Date.now() + 7500
  while (!check() && !bridgeError && Date.now() < deadline) await sleep(10)
  if (bridgeError) throw bridgeError
  assert.ok(check())
}

let store, unload

function mount() {
  const app = JSON.parse(read('app.json'))
  assert.ok(app.subPackages.some((p) => p.root === 'agents' && p.pages.includes('access')))
  assert.ok(read('components/Account.wxml').includes('agent-open'))
  assert.ok(read('components/Account.js').includes('/agents/access'))
  const tags = read('agents/access.wxml').match(/<[\w-]+\b[^>]*>/g)
  function binding(css, attr) {
    const tag = tags.find((t) =>
      t
        .match(/class="([^"]+)"/)?.[1]
        .split(/[^\w-]+/)
        .includes(css),
    )
    const key = tag?.split(attr + '="{{')[1]?.split('}}"')[0]
    assert.ok(key, css + ' ' + attr)
    return key.split('.').at(-1)
  }
  let page, load, show, hide
  const pass = (x) => x
  const vendor = {
    computed,
    isRef,
    reactive,
    ref,
    unref,
    watch,
    nextTick,
    nextTickMP: nextTick,
    index: uni,
    defineComponent: pass,
    _export_sfc: pass,
    e: (...parts) => Object.assign({}, ...parts),
    f: (items, render) =>
      Array.isArray(items) ? items.map(render) : Object.entries(items).map(([k, v]) => render(v, k)),
    n: normalizeClass,
    o: pass,
    p: pass,
    t: String,
    onLoad: (fn) => (load = fn),
    onShow: (fn) => (show = fn),
    onHide: (fn) => (hide = fn),
    onUnload: (fn) => (unload = fn),
    onBeforeUnmount: (fn) => (unload = fn),
  }
  const modules = { '../common/vendor.js': vendor, '../lib/store.js': store }
  const context = {
    wx: { createPage: (component) => (page = component) },
    uni,
    console: { log: audit, info: audit, debug: audit, warn: audit, error: audit },
    require(id) {
      assert.ok(Object.hasOwn(modules, id))
      return modules[id]
    },
  }
  const access = {}
  runInNewContext(read('agents/useAccess.js'), { ...context, exports: access })
  modules['./useAccess.js'] = access
  runInNewContext(read('agents/access.js'), context)
  const render = scope.run(() => page.setup({}))
  load?.({})
  show?.()
  const draw = () => {
    const view = render({}, {})
    audit(view)
    return view
  }
  const get = (css, attr = 'bindtap', row = draw()) => row[binding('agent-' + css, attr)]
  return { draw, get, hide, show }
}

try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  stage = 'member sessions'
  const admin = await web('login', { invite: site.code, name: '社区管理' })
  const { invite } = await web('action', { type: 'invite' }, admin.token)
  const member = await web('login', { invite, name: '测试伙伴' })
  store = loadWeixinStore(root, uni).store
  // loadWeixinStore runs with a separate VM console. Check that code path explicitly.
  assert.ok(!/\bconsole\./.test(read('lib/store.js')))
  assert.ok(store.isShared.value && store.img('/api/action').startsWith('https://'))
  store.setForeground(false)
  scope.run(() => watch(store.state, audit, { flush: 'sync' }))
  async function login(account) {
    const { invite } = await web('action', { type: 'deviceCode' }, account.token)
    assert.ok(await store.login({ invite }))
    assert.ok(store.state.me.id === account.state.me.id && store.state.agentAccess === true)
    assert.ok(session !== account.token)
  }
  await login(member)
  stage = 'compiled page'
  const page = mount()
  const { get } = page
  const rows = () => get('key', 'wx:for')
  function tapKey(action) {
    const [row] = rows()
    assert.equal(get(action, 'disabled', row), false)
    return get(action, 'bindtap', row)()
  }
  function fillGrant() {
    assert.equal(get('new', 'disabled'), false)
    get('new')()
    get('name', 'bindinput')({ detail: { value: name } })
    const edit = get('scope', 'wx:for').find((row) => get('scope', 'data-scope', row) === 'posts:edit')
    assert.ok(edit)
    get('scope', 'bindtap', edit)()
    assert.equal(get('create', 'disabled'), false)
  }
  await until(() => actions.includes('list') && get('new'))
  stage = 'grant and confirm editing'
  fillGrant()
  await get('create')()
  await sleep(0)
  assert.ok(confirmations.length === 1 && !requestId && !issued)
  await get('create')()
  await until(() => issued && get('copy'))
  stage = 'clipboard denial and retry'
  assert.equal(attempts, 0)
  await get('copy')()
  assert.ok(copyFailed && attempts === 1 && copies === 0)
  assert.ok(!JSON.stringify(page.draw()).includes('已复制'))
  const copy = get('copy')
  await copy()
  assert.ok(attempts === 2 && copies === 1 && JSON.stringify(page.draw()).includes('已复制'))
  assert.ok(!leaked)
  stage = 'hide and reopen'
  page.hide()
  await nextTick()
  assert.ok(!get('copy'))
  page.show()
  await until(() => rows()?.length === 1)
  assert.ok(!get('copy'))
  // A stale event handler must not be able to copy the old secret after reopening.
  await copy()
  assert.equal(attempts, 2)

  stage = 'web pause and MP resume'
  const { keys, issuedId } = await store.agentKeys('list', { requestId })
  const [{ id, revision }] = keys
  assert.ok(issuedId === id)
  const paused = await web('agent/keys', { action: 'pause', id, revision }, member.token)
  audit(paused)
  assert.ok(paused.keys[0].paused)
  await get('refresh')()
  await tapKey('resume')
  const resumed = await store.agentKeys('list')
  assert.ok(!resumed.keys[0].paused && resumed.history[0].action === 'resume')

  stage = 'edit, pause and rotate using the compiled controls'
  await tapKey('edit')
  get('preview')()
  assert.equal(get('create', 'disabled'), false)
  await get('create')()
  assert.ok(!get('copy') && rows().length === 1)
  const edited = await store.agentKeys('list')
  assert.ok(edited.keys[0].id === id && edited.keys[0].previewOnly && edited.history[0].action === 'update')
  await tapKey('pause')
  await tapKey('rotate')
  const week = get('days', 'wx:for').find((row) => get('days', 'data-days', row) === 7)
  assert.ok(week)
  get('days', 'bindtap', week)()
  await get('create')()
  await get('copy')()
  assert.ok(attempts === 3 && copies === 2)
  get('hide')()
  assert.ok(!get('copy'))
  const rotated = await store.agentKeys('list', { requestId })
  const [replacement] = rotated.keys
  assert.ok(rotated.keys.length === 1 && replacement.id !== id && replacement.id === rotated.issuedId)
  assert.ok(replacement.paused && replacement.previewOnly && rotated.history[0].action === 'rotate')
  assert.equal(replacement.expiresAt - replacement.createdAt, 7 * 86400000)
  await tapKey('resume')
  await tapKey('revoke')
  assert.equal(rows().length, 0)
  const revoked = await web('agent/keys', { action: 'list' }, member.token)
  audit(revoked)
  assert.ok(!revoked.keys.length && revoked.history[0].action === 'revoke')

  stage = 'switch account after issuance but before delivery'
  fillGrant()
  delay = { ...Promise.withResolvers(), owner: session }
  const before = actions.length
  const stale = store.agentKeys('list').then(
    () => false,
    () => true,
  )
  await until(() => actions.length > before)
  const pendingGrant = get('create')()
  await until(() => actions.at(-1) === 'create')
  assert.ok(!get('copy') && get('create', 'disabled'))
  await login(admin)
  delay.resolve()
  delay = undefined
  assert.ok(await stale)
  await pendingGrant
  await until(() => get('new', 'disabled') === false)
  const other = await store.agentKeys('list')
  assert.ok(!other.keys.length && !other.history.length && !get('copy'))
  assert.ok(!JSON.stringify(page.draw()).includes(name))
  await copy()
  const owner = await web('agent/keys', { action: 'list', requestId }, member.token)
  audit(owner)
  assert.ok(owner.keys.length === 1 && owner.issuedId === owner.keys[0].id && !owner.token)
  audit([...storage], store.state)
  assert.deepEqual(
    actions.filter((a) => a !== 'list'),
    ['create', 'resume', 'update', 'pause', 'rotate', 'resume', 'revoke', 'create'],
  )
  assert.deepEqual(confirmations, [
    '允许编辑本人帖子？',
    '允许编辑本人帖子？',
    '恢复授权？',
    '确认换发令牌？',
    '恢复授权？',
    '撤销授权？',
    '允许编辑本人帖子？',
  ])
  assert.ok(!leaked && !bridgeError && attempts === 3 && copies === 2)
  console.log(
    'PASS compiled WeChat grant, clipboard retry, hide, edit, pause, resume, rotate, revoke and account switch',
  )
} catch (error) {
  // Never print a credential, login code, response body or rendered page.
  console.error('FAIL', stage, String(error.stack).match(/agent-management-weixin\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  delay?.resolve()
  unload?.()
  scope.stop()
  await site.close()
}
