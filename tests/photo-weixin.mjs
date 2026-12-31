// Exercise the actual compiled gallery, signed image response and fallback. No network leaves this fixture.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { setTimeout as sleep } from 'node:timers/promises'
import { Resvg } from '@resvg/resvg-js'
import { computed, reactive, shallowRef, watch, nextTick } from 'vue'
import { runtimeSite } from './runtime.mjs'
import { loadWeixinStore } from './weixin-fixture.mjs'

const root = resolve(import.meta.dirname, '..', '.qa/mp-shared')
const site = await runtimeSite()
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const disk = new Map()
const localFileSystem = {
  readdirSync: () => [...disk.keys()],
  unlinkSync: (key) => disk.delete(key),
  writeFile({ filePath, data, success }) {
    disk.set(filePath, Buffer.from(data))
    success()
  },
}
const stops = []
const visible = shallowRef(false)
const allowed = new Set()
const requests = []
let dispose, preview, blocked, denied, hold
const api = {
  getStorageSync: () => '',
  getFileSystemManager: () => localFileSystem,
  env: { USER_DATA_PATH: 'wxfile://usr' },
  previewImage(input) {
    preview = input
  },
  async request({ url, header, method, responseType, success, fail }) {
    assert.ok(allowed.has(url), 'Unknown image or dropped signature')
    assert.equal(header['X-DN-Client'], 'weixin')
    assert.ok(!header.Authorization)
    assert.equal(responseType, 'arraybuffer')
    assert.equal(method, 'GET')
    requests.push(url)
    if (blocked) return fail()
    if (hold) await hold.promise
    if (url === denied) return success({ statusCode: 403, data: new ArrayBuffer(0) })
    const r = await fetch(site.origin + url.slice(apiBase.length), {
      headers: { ...header, Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html' },
      redirect: 'error',
    })
    success({ statusCode: r.status, data: await r.arrayBuffer() })
  },
}
const { store, cache } = loadWeixinStore(root, api)
const apiBase = store.img('/api/state').slice(0, -'/api/state'.length)
assert.ok(apiBase.startsWith('https://'))
const vendor = {
  index: api,
  computed,
  reactive,
  shallowRef,
  watch(...args) {
    stops.push(watch(...args))
  },
  onBeforeUnmount(fn) {
    dispose = fn
  },
  defineComponent: (x) => x,
  _export_sfc: (x) => x,
  e: (...items) => Object.assign({}, ...items),
  f: (items, fn) => items.map(fn),
  s: (x) => x,
  t: String,
  o: (fn) => fn,
}
let expireImage, expireSiblings
function moduleFromBuild(name, deps) {
  let component
  const exports = {}
  runInNewContext(
    readFileSync(resolve(root, name), 'utf8'),
    {
      exports,
      wx: { createComponent: (x) => (component = x) },
      setTimeout(fn, ms) {
        if (ms === 5000) {
          expireSiblings = fn
          return fn
        }
        if (ms !== 10000) return setTimeout(fn, ms)
        expireImage = fn
        return fn
      },
      clearTimeout(fn) {
        if (fn === expireImage) expireImage = undefined
        else if (fn === expireSiblings) expireSiblings = undefined
        else clearTimeout(fn)
      },
      require: (id) => {
        assert.ok(Object.hasOwn(deps, id))
        return deps[id]
      },
    },
    { filename: name },
  )
  return component || exports
}
async function until(test) {
  for (let i = 0; i < 300; i++) {
    if (test()) return
    await sleep(10)
  }
  assert.fail('Timed out waiting for compiled gallery state')
}
const post = async (path, body, token) => {
  const r = await fetch(site.origin + '/api/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body),
    redirect: 'error',
  })
  assert.equal(r.status, 200)
  return r.json()
}
try {
  const login = await post('login', { invite: site.code, name: '图片验收' })
  const data = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440">
    <defs><linearGradient id="sky" x2="0.9" y2="1">
      <stop stop-color="#f5b888"/><stop offset="1" stop-color="#58d9de"/>
    </linearGradient></defs><rect width="100%" height="100%" fill="url(#sky)"/></svg>`)
    .render()
    .asPng()
  const { state } = await post(
    'action',
    {
      type: 'create',
      kind: 'topic',
      category: '日常闲聊',
      title: '周末咖啡',
      body: '一杯咖啡',
      images: ['data:image/png;base64,' + data.toString('base64')],
    },
    login.token,
  )
  const currentPath = state.entries[0].images[0]
  store.state.imageMeta = state.imageMeta
  const meta = state.imageMeta[currentPath.split('?')[0].split('/').at(-1)]
  assert.ok(meta.preview && meta.thumb && meta.placeholder)
  // Simulate a slow poll already in flight when the full-size request is denied.
  const reads = []
  const { store: tested } = loadWeixinStore(root, {
    getStorageSync: () => 'fixture',
    request: ({ success, url }) => {
      assert.ok(url.endsWith('/api/state'))
      reads.push((snapshot) => success({ statusCode: 200, data: { state: structuredClone(snapshot) } }))
    },
  })
  tested.setForeground(false)
  const cdnImages = Object.fromEntries(
    [currentPath, meta.preview, meta.thumb].map((path) => {
      const id = path.split('?')[0].split('/').at(-1)
      return [
        id,
        'https://images.example.invalid/dn-v1/' + id + '.bin?sign=' + 'd'.repeat(32) + '&t=1893456000',
      ]
    }),
  )
  const initial = tested.refresh(true)
  reads.shift()({ ...state, cdnImages })
  await initial
  assert.equal(Object.keys(tested.state.cdnImages).length, 3)
  const stale = tested.refresh(true)
  tested.invalidatePhoto(tested.img(currentPath))
  assert.equal(reads.length, 2, 'a denial must start a fresh permission check')
  reads.shift()({ ...state, cdnImages })
  await stale
  assert.equal(tested.state.entries[0].images.length, 0, 'stale poll must not restore the original')
  assert.equal(Object.keys(tested.state.imageMeta).length, 0, 'stale poll must not restore cached variants')
  assert.equal(Object.keys(tested.state.cdnImages).length, 0, 'stale poll must not restore CDN URLs')
  const fresh = tested.refresh(true)
  reads.shift()(state)
  await fresh
  assert.equal(tested.state.entries[0].images[0], currentPath, 'a new authorization can restore the image')
  for (const url of [currentPath, meta.preview, meta.thumb]) allowed.add(store.img(url))
  const toasts = []
  const invalidations = []
  const deps = {
    '../common/vendor.js': vendor,
    '../lib/store.js': {
      ...store,
      toast: (message) => toasts.push(message),
      invalidatePhoto: (url) => invalidations.push(url),
    },
  }
  deps['./store.js'] = store
  deps['../lib/imageSources.js'] = moduleFromBuild('lib/imageSources.js', deps)
  deps['../lib/photoVisibility.js'] = { usePhotoVisibility: () => ({ visible }) }
  let layoutNotices = 0
  deps['../lib/commentAnchor.js'] = { usePhotoResizeNotice: () => () => layoutNotices++ }
  const leases = new Set()
  deps['../lib/imageCache.js'] = {
    ...cache,
    async acquireImage(...args) {
      const file = await cache.acquireImage(...args)
      leases.add(file)
      return {
        src: file.src,
        release(broken) {
          leases.delete(file)
          file.release(broken)
        },
      }
    },
  }
  cache.syncImageCache(apiBase, [...allowed])
  const component = moduleFromBuild('components/PhotoGallery.js', deps)
  const markup = readFileSync(resolve(root, 'components/PhotoGallery.wxml'), 'utf8')
  const loop = markup.match(/wx:for="\{\{(\w+)\}\}"/)[1]
  const prop = (key) => markup.match(new RegExp(key + '="\\{\\{photo\\.(\\w+)\\}\\}"'))[1]
  const props = reactive({ urls: [currentPath], detail: false })
  const render = component.setup(props)
  const first = () => render(props, {})[loop][0]
  const src = () => first()[prop('src')]
  const call = (type, payload = {}) => first()[prop(type)](payload)
  await nextTick()
  assert.equal(requests.length, 0, 'offscreen gallery should not request an image')
  assert.ok(Object.values(first()).includes(meta.placeholder))
  visible.value = true
  await until(() => src()?.startsWith('wxfile://usr/'))
  assert.ok(requests.length === 1 && requests[0] === store.img(meta.preview))
  assert.equal(first()[prop('mode')], 'aspectFit')
  const oldNode = { currentTarget: { dataset: { attempt: first()[prop('data-attempt')] } } }
  assert.ok(disk.get(src()).length < data.length)
  const oldFile = src()
  // Retrying a slow local decode must free the old file and start a fresh transfer.
  expireImage()
  assert.ok(Object.values(first()).includes('点击重试'))
  await call('catchtap')
  await until(() => src()?.startsWith('wxfile://usr/'))
  assert.ok(!disk.has(oldFile))
  assert.equal(requests.length, 2)
  await call('binderror', oldNode)
  await call('bindload', { ...oldNode, detail: { width: 2, height: 1 } })
  assert.equal(disk.size, 1)
  assert.ok(expireImage, 'stale load event must not complete a new attempt')
  await call('bindload', { detail: { width: 720, height: 960 } })
  assert.ok(Object.values(first()).some((v) => typeof v === 'string' && v.startsWith('padding-top:133.33')))
  const shown = src()
  blocked = true
  await call('catchtap')
  assert.equal(preview.current, src())
  assert.match(toasts.at(-1), /原图.*重试/)
  assert.equal(requests.length, 4, 'transient failure should be retried once')
  blocked = false
  hold = Promise.withResolvers()
  const oldPreview = preview
  const pendingPreview = call('catchtap')
  await until(() => requests.length === 5)
  props.urls = [currentPath]
  await nextTick()
  expireSiblings()
  await sleep(0)
  assert.equal(preview, oldPreview, 'the siblings deadline must not replace the selected original')
  hold.resolve()
  await pendingPreview
  await until(() => disk.size === 2)
  assert.notEqual(preview, oldPreview, 'an unrelated refresh should preserve the pending preview')
  assert.ok(disk.get(preview.current).equals(data), 'viewer must receive the original bytes')
  assert.equal(leases.size, 2)
  preview.fail()
  assert.equal(preview.current, shown, 'viewer failure must preserve the displayed image')
  props.urls = [currentPath]
  await nextTick()
  assert.equal(src(), shown)
  assert.equal(disk.size, 2)
  visible.value = false
  await nextTick()
  assert.equal(leases.size, 0, 'release both the preview and the original offscreen')
  assert.equal(src(), undefined)
  assert.ok(Object.values(first()).includes(meta.placeholder))
  assert.ok(Object.values(first()).some((v) => typeof v === 'string' && v.startsWith('padding-top:133.33')))
  visible.value = true
  await until(() => src() === shown)
  assert.equal(requests.length, 5, 're-entering the viewport should reuse the cached file')
  await call('bindload', { detail: { width: 720, height: 960 } })
  await call('catchtap')
  assert.equal(leases.size, 2)
  assert.equal(requests.length, 5)
  denied = store.img(meta.thumb)
  props.urls = [currentPath, '/static/art/coffee.png']
  await nextTick()
  await until(() => Object.values(first()).includes('点击重试'))
  assert.equal(src(), undefined, 'HTTP 403 must not use the native network fallback')
  denied = undefined
  blocked = true
  const before = requests.length
  await call('catchtap')
  await until(() => src() === store.img(meta.thumb))
  assert.equal(requests.length - before, 2, 'network failure retries once before native fallback')
  await call('binderror')
  assert.ok(Object.values(first()).includes('点击重试'))
  blocked = false
  await call('catchtap')
  await until(() => src()?.startsWith('wxfile://usr/'))
  assert.equal(first()[prop('mode')], 'aspectFill')
  assert.ok(disk.get(src()).length < disk.get(shown).length)
  await call('bindload', { detail: { width: 270, height: 360 } })
  await call('catchtap')
  assert.equal(preview.urls.length, 1, 'do not preview unavailable images')
  const second = render(props, {})[loop][1]
  assert.equal(second[prop('src')], '/static/art/coffee-thumb.png')
  second[prop('bindload')]({ detail: { width: 40, height: 40 } })
  await call('catchtap')
  assert.equal(preview.urls.length, 2)
  assert.equal(preview.urls[1], '/static/art/coffee.png')
  assert.ok(disk.get(preview.current).equals(data))
  assert.equal(layoutNotices, 0, 'feed images must not reposition a detail page')
  props.urls = ['/static/art/coffee.png']
  props.detail = true
  await nextTick()
  await call('bindload', { detail: { width: 720, height: 960 } })
  assert.equal(layoutNotices, 1, 'a legacy detail photo changed its placeholder ratio')
  await call('bindload', { detail: { width: 720, height: 960 } })
  assert.equal(layoutNotices, 1, 'ignore duplicate load events')
  props.urls = ['/static/art/lake.png']
  await nextTick()
  await call('binderror')
  assert.equal(layoutNotices, 2, 'a failed detail photo collapsed to the retry row')
  props.detail = false
  // Clicking retry during a stalled transfer must issue a new request before the first is released.
  props.urls = []
  await nextTick()
  cache.clearImageCache()
  assert.equal(disk.size, 0)
  cache.syncImageCache(apiBase, [...allowed])
  hold = Promise.withResolvers()
  const count = requests.length
  props.urls = [currentPath]
  await until(() => requests.length > count)
  expireImage()
  const retried = call('catchtap')
  await until(() => requests.length === count + 2)
  hold.resolve()
  await retried
  await until(() => src()?.startsWith('wxfile://usr/'))
  assert.equal(leases.size, 1)
  visible.value = false
  await nextTick()
  assert.equal(expireImage, undefined)
  assert.equal(leases.size, 0)
  visible.value = true
  await until(() => src()?.startsWith('wxfile://usr/'))
  await call('bindload', { detail: { width: 720, height: 960 } })
  const lastPreview = preview
  hold = Promise.withResolvers()
  const cancelled = call('catchtap')
  await until(() => requests.length === count + 3)
  visible.value = false
  await nextTick()
  hold.resolve()
  await cancelled
  await until(() => disk.size === 2)
  assert.equal(preview, lastPreview, 'a hidden gallery must not reopen a stale preview')
  assert.equal(leases.size, 0)
  cache.clearImageCache()
  cache.syncImageCache(apiBase, [...allowed])
  denied = store.img(currentPath)
  visible.value = true
  await until(() => src()?.startsWith('wxfile://usr/'))
  await call('bindload', { detail: { width: 720, height: 960 } })
  hold = Promise.withResolvers()
  const deniedAfterScroll = call('catchtap')
  await until(() => requests.length === count + 5)
  visible.value = false
  await nextTick()
  hold.resolve()
  await deniedAfterScroll
  await until(() => invalidations.length === 1)
  visible.value = true
  await nextTick()
  assert.equal(requests.length, count + 5, 'denied original should never retry')
  assert.equal(preview, lastPreview, 'never display a cached preview after an access denial')
  assert.ok(invalidations.length === 1 && invalidations[0] === denied)
  assert.equal(render(props, {})[loop].length, 0)
  assert.equal(leases.size, 0)
  // A late transfer must never replace a new gallery or revive it after unmount.
  cache.clearImageCache()
  cache.syncImageCache(apiBase, [...allowed])
  hold = Promise.withResolvers()
  props.urls = [currentPath]
  await until(() => requests.length === count + 6)
  props.urls = ['/static/art/mark.png']
  await nextTick()
  hold.resolve()
  await until(() => disk.size === 1)
  assert.equal(src(), '/static/art/mark.png')
  dispose()
  assert.equal(leases.size, 0)
  cache.clearImageCache()
  assert.equal(disk.size, 0)
  console.log(
    'PASS compiled WeChat gallery: visibility, signed variants, original bytes, denied/slow fallback, stale events, retry and cleanup',
  )
} finally {
  hold?.resolve()
  for (const stop of stops) stop()
  dispose?.()
  await site.close()
}
