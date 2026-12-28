// Exercise the actual compiled gallery, signed image response and fallback. No network leaves this fixture.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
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
let stop,
  dispose,
  preview,
  currentPath,
  blocked = false,
  fetches = 0
const api = {
  getStorageSync: () => '',
  getFileSystemManager: () => localFileSystem,
  env: { USER_DATA_PATH: 'wxfile://usr' },
  previewImage(input) {
    preview = input
  },
  async request({ url, header, method, responseType, success, fail }) {
    assert.ok(url === store.apiBase + currentPath)
    assert.equal(header['X-DN-Client'], 'weixin')
    assert.ok(!header.Authorization)
    assert.equal(responseType, 'arraybuffer')
    assert.equal(method, 'GET')
    fetches++
    if (blocked) return fail()
    const r = await fetch(site.origin + currentPath, {
      headers: { ...header, Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html' },
      redirect: 'error',
    })
    success({ statusCode: r.status, data: await r.arrayBuffer() })
  },
}
const { store } = loadWeixinStore(root)
const vendor = {
  index: api,
  computed,
  reactive,
  shallowRef,
  watch(...args) {
    stop = watch(...args)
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
let expireImage
function moduleFromBuild(name, deps) {
  let component
  const exports = {}
  runInNewContext(
    readFileSync(resolve(root, name), 'utf8'),
    {
      exports,
      wx: { createComponent: (x) => (component = x) },
      setTimeout(fn) {
        expireImage = fn
        return fn
      },
      clearTimeout(fn) {
        if (fn === expireImage) expireImage = undefined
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
  const data = readFileSync('src/static/art/coffee.png')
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
  currentPath = state.entries[0].images[0]
  const deps = { '../common/vendor.js': vendor, '../lib/store.js': store }
  deps['../lib/weixinImage.js'] = moduleFromBuild('lib/weixinImage.js', deps)
  const component = moduleFromBuild('components/PhotoGallery.js', deps)
  const markup = readFileSync(resolve(root, 'components/PhotoGallery.wxml'), 'utf8')
  const loop = markup.match(/wx:for="\{\{(\w+)\}\}"/)[1]
  const prop = (key) => markup.match(new RegExp(key + '="\\{\\{photo\\.(\\w+)\\}\\}"'))[1]
  const props = reactive({ urls: [currentPath] })
  const render = component.setup(props)
  const first = () => render(props, {})[loop][0]
  const src = () => first()[prop('src')]
  const call = (type, payload = {}) => first()[prop(type)](payload)
  assert.ok(src() === store.apiBase + currentPath)
  assert.equal(first()[prop('mode')], 'aspectFit')
  const oldNode = { currentTarget: { dataset: { attempt: first()[prop('data-attempt')] } } }
  await call('binderror')
  assert.equal(fetches, 1)
  assert.ok(src().startsWith('wxfile://usr/'))
  assert.ok(disk.get(src()).equals(data))
  await call('binderror', oldNode)
  await call('bindload', { ...oldNode, detail: { width: 2, height: 1 } })
  assert.equal(disk.size, 1)
  assert.ok(Object.values(first()).includes('加载中…'))
  // Retrying a slow local decode must free the old file and allow a fresh fallback.
  expireImage()
  assert.ok(Object.values(first()).includes('点击重试'))
  await call('catchtap')
  assert.equal(disk.size, 0)
  assert.ok(src() === store.apiBase + currentPath)
  await call('binderror')
  assert.equal(fetches, 2)
  assert.ok(disk.get(src()).equals(data))
  await call('bindload', { detail: { width: 600, height: 800 } })
  assert.ok(Object.values(first()).some((v) => typeof v === 'string' && v.startsWith('padding-top:133.33')))
  await call('catchtap')
  assert.equal(preview.current, src())
  props.urls = [currentPath]
  await nextTick()
  assert.equal(src(), preview.current)
  assert.equal(disk.size, 1)
  props.urls = [currentPath, '/static/art/mark.png']
  await nextTick()
  assert.equal(disk.size, 0)
  assert.equal(first()[prop('mode')], 'aspectFill')
  blocked = true
  await call('binderror')
  assert.ok(Object.values(first()).includes('点击重试'))
  blocked = false
  await call('catchtap')
  assert.ok(src() === store.apiBase + currentPath)
  await call('binderror')
  assert.ok(disk.get(src()).equals(data))
  await call('bindload', { detail: { width: 600, height: 800 } })
  await call('catchtap')
  assert.equal(preview.urls.length, 1, 'do not preview unavailable images')
  const second = render(props, {})[loop][1]
  second[prop('bindload')]({ detail: { width: 40, height: 40 } })
  await call('catchtap')
  assert.equal(preview.urls.length, 2)
  dispose()
  assert.equal(disk.size, 0)
  console.log(
    'PASS compiled WeChat gallery: image failure → signed request → local bytes → preview, refresh, retry and cleanup',
  )
} finally {
  stop?.()
  dispose?.()
  await site.close()
}
