// Run the compiled cover and image modules with an in-memory WeChat bridge. No network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setImmediate as flush, setTimeout as sleep } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { computed, effectScope, reactive, ref, watch } from 'vue'
import { loadWeixinStore } from './weixin-fixture.mjs'

const root = resolve(import.meta.dirname, '../.qa/mp-shared')
const read = (name) => readFileSync(resolve(root, name), 'utf8')
const signed = (id) => '/api/images/' + id.repeat(48) + '?access=1.' + 'f'.repeat(64)
const [coffee, original, thumb, preview] = ['a', 'b', 'c', 'd'].map(signed)
const payload = Uint8Array.from(readFileSync(resolve(root, 'static/art/mark.png'))).buffer
const disk = new Map()
const requests = [],
  errors = [],
  disposers = []
const proxy = {}
let mounted,
  observe,
  disconnected = false,
  statusCode = 200
const api = {
  getStorageSync: () => '',
  env: { USER_DATA_PATH: 'wxfile://usr' },
  getFileSystemManager: () => ({
    readdirSync: () => [],
    unlinkSync: (path) => disk.delete(path),
    writeFile({ filePath, data, success }) {
      disk.set(filePath, data)
      success()
    },
  }),
  request({ url, success }) {
    requests.push(url)
    success({ statusCode, data: payload })
  },
  createIntersectionObserver(target) {
    assert.equal(target, proxy)
    return {
      relativeToViewport() {
        return this
      },
      observe(selector, callback) {
        assert.equal(selector, '.cover-frame')
        observe = callback
      },
      disconnect() {
        disconnected = true
      },
    }
  },
}
const { store, cache } = loadWeixinStore(root, api)
const base = store.img('/api/state').slice(0, -'/api/state'.length)
store.state.imageMeta = {
  ['a'.repeat(48)]: { art: 'coffee', width: 1080, height: 420 },
  ['b'.repeat(48)]: { thumb, preview, width: 1500, height: 840 },
}
const identity = (value) => value
const vendor = {
  index: api,
  computed,
  ref,
  watch,
  getCurrentInstance: () => ({ proxy }),
  onMounted: (fn) => (mounted = fn),
  onBeforeUnmount: (fn) => disposers.push(fn),
  defineComponent: identity,
  _export_sfc: identity,
  e: (...parts) => Object.assign({}, ...parts),
  n: identity,
  o: identity,
}
const deps = { '../common/vendor.js': vendor, './store.js': store, '../lib/imageCache.js': cache }
function load(name) {
  let component
  const exports = {}
  runInNewContext(
    read(name),
    {
      exports,
      setTimeout,
      clearTimeout,
      wx: { createComponent: (value) => (component = value) },
      require(id) {
        assert.ok(Object.hasOwn(deps, id), id)
        return deps[id]
      },
    },
    { filename: name },
  )
  return component || exports
}
for (const name of ['imageSources', 'photoVisibility'])
  deps['../lib/' + name + '.js'] = load('lib/' + name + '.js')
cache.syncImageCache(base, [coffee, original, thumb, preview].map(store.img))
const component = load('components/SmartCover.js')
const markup = read('components/SmartCover.wxml').match(/<image\b[^>]*\bcover-picture\b[^>]*>/)[0]
const props = reactive({ src: coffee, size: 'preview' })
const scope = effectScope()
const render = scope.run(() => component.setup(props, { emit: (...args) => errors.push(args) }))
const attr = (name) => render(props, {})[markup.match(new RegExp(name + '="{{(\\w+)}}"'))[1]]
const src = () => attr('src')
const intersect = async (intersectionRatio) => {
  assert.ok(!disconnected, 'observer disconnected before unmount')
  observe({ intersectionRatio })
  await flush()
}

try {
  mounted()
  await intersect(1)
  assert.equal(src(), '/static/art/coffee.png')
  props.size = 'thumb'
  await flush()
  assert.equal(src(), '/static/art/coffee-thumb.png')
  await intersect(0)
  props.src = store.img(original)
  await flush()
  assert.equal(requests.length, 0)
  assert.equal(src(), undefined)

  await intersect(1)
  const file = src()
  assert.ok(file?.startsWith('wxfile://usr/') && disk.get(file) === payload)
  attr('bindload')({ currentTarget: { dataset: { attempt: attr('data-attempt') } } })
  await intersect(0)
  assert.equal(src(), undefined)
  await intersect(1)
  assert.equal(src(), file)
  assert.ok(requests.length === 1 && requests[0] === store.img(thumb))
  await intersect(0)
  // A broken lease can remove the file only if both prior offscreen transitions released it.
  const probe = await cache.acquireImage(store.img(thumb))
  assert.equal(probe.src, file)
  probe.release(true)
  assert.equal(disk.size, 0)

  statusCode = 503
  await intersect(1)
  for (let i = 0; i < 100 && !src(); i++) await sleep(10)
  assert.ok(src() === store.img(thumb) && requests.length === 3, 'retry once, then native fallback')
  statusCode = 200
  attr('binderror')({})
  await flush()
  assert.ok(requests.length === 4 && requests.at(-1) === store.img(original) && disk.has(src()))
  statusCode = 403
  props.size = 'preview'
  await flush()
  assert.ok(requests.length === 5 && requests.at(-1) === store.img(preview))
  assert.ok(errors.length === 1 && errors[0][0] === 'error')
  assert.equal(src(), undefined, '403 must not load either the native URL or the cached original')
} finally {
  disposers.forEach((fn) => fn())
  scope.stop()
  cache.clearImageCache()
}
assert.ok(disconnected)
assert.equal(disk.size, 0)
console.log('PASS compiled WeChat covers: local art, visibility, reuse, release, retry, fallback and denial')
