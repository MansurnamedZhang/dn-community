import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dn-pwa-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const read = (file) => readFileSync(join(dir, file))
  function build(index = '<html>v1</html>', mode = '') {
    writeFileSync(join(dir, 'index.html'), index)
    execFileSync(process.execPath, [join(import.meta.dirname, '../scripts/pwa.mjs')], {
      env: { ...process.env, UNI_OUTPUT_DIR: dir, VITE_DN_MODE: mode },
    })
    return read('sw.js').toString()
  }
  return { read, build }
}

test('共享网页入口和版本探针一致，同一构建标记稳定，更新资源后版本变化', (t) => {
  const { read, build } = fixture(t)
  function version(entry) {
    const sw = build(`<html><head></head><body><script src="/${entry}.js"></script></body></html>`, 'shared')
    const json = JSON.parse(read('version.json'))
    assert.match(json.version, /^[a-f0-9]{16}$/)
    assert.deepEqual(Object.keys(json), ['version'])
    assert.ok(read('index.html').toString().includes(`<meta name="dn-build" content="${json.version}">`))
    assert.ok(sw.includes(json.version))
    return json.version
  }
  const first = version('first')
  assert.equal(version('first'), first)
  assert.notEqual(version('second'), first)
})

test('桌面入口使用本地图标，内容变更才更新离线版本', (t) => {
  const { read, build } = fixture(t)
  const worker = build()
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.name, 'DN营里见')
  assert.equal(manifest.short_name, 'DN营里见')
  assert.match(manifest.description, /杭州创营 OPC 社区/)
  assert.equal(manifest.start_url, '/')
  assert.equal(manifest.scope, '/')
  assert.equal(manifest.display, 'standalone')
  assert.deepEqual(
    manifest.icons.map((icon) => icon.purpose),
    ['any', 'any', 'maskable'],
  )
  function checkPng(file, width) {
    const png = read(file)
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(png.readUInt32BE(16), width)
    assert.equal(png.readUInt32BE(20), width)
  }
  checkPng('apple-touch-icon.png', 180)
  manifest.icons.forEach(({ src, sizes }, i) => {
    const size = [192, 512, 512][i]
    assert.match(src, /^\/[\w-]+\.png$/)
    assert.equal(sizes, size + 'x' + size)
    checkPng(src, size)
  })
  const page = read('offline.html').toString()
  assert.match(page, /<h1>暂时连不上 DN营里见<\/h1>/)
  assert.match(page, /href="\/">重新连接/)
  assert.doesNotMatch(page, /(?:src|href)="(?:https?:)?\/\//)
  assert.equal(build(), worker)
  assert.notEqual(build('<html>v2</html>'), worker)
  assert.doesNotMatch(worker, /skipWaiting|clients\.claim/)
})

test('仅缓存匿名离线页，导航优先联网，其他请求全部交给浏览器', async (t) => {
  const { read, build } = fixture(t)
  const origin = 'https://community.test'
  const handlers = {}
  const saved = new Map()
  const deleted = []
  let current
  let online = true
  runInNewContext(build(), {
    URL,
    Response,
    self: { location: { origin }, addEventListener: (type, callback) => (handlers[type] = callback) },
    Request: class extends Request {
      constructor(path, options) {
        super(new URL(path, origin), options)
      }
    },
    caches: {
      async open(key) {
        current = key
        return {
          add: (request) => saved.set(request.url, request),
          match: (path) => saved.get(new URL(path, origin).href),
        }
      },
      keys: async () => [current, 'dn-hangzhou-offline-old', 'other-app'],
      delete: (key) => deleted.push(key),
    },
    async fetch() {
      if (!online) throw new Error('offline')
      return 'online'
    },
  })

  await new Promise((waitUntil) => handlers.install({ waitUntil }))
  await new Promise((waitUntil) => handlers.activate({ waitUntil }))
  assert.deepEqual(deleted, ['dn-hangzhou-offline-old'])
  const url = origin + '/offline.html'
  assert.deepEqual([...saved.keys()], [url])
  const page = saved.get(url)
  assert.equal(page.credentials, 'omit')
  assert.equal(page.redirect, 'error')
  assert.equal(page.integrity, 'sha256-' + createHash('sha256').update(read('offline.html')).digest('base64'))

  function visit(path, options = {}) {
    const request = {
      url: new URL(path, origin).href,
      method: 'GET',
      mode: 'navigate',
      headers: new Headers(),
      ...options,
    }
    let result
    handlers.fetch({ request, respondWith: (response) => (result = response) })
    return result
  }
  assert.equal(await visit('/'), 'online')
  online = false
  assert.equal(await visit('/'), page)
  assert.equal(await visit('/index.html'), page)
  for (const path of [
    '/api/state',
    '/api/images/42?sig=abc',
    '/?token=abc',
    '/private',
    'https://other.test/',
  ]) {
    assert.equal(visit(path), undefined)
  }
  assert.equal(visit('/api/action', { method: 'POST' }), undefined)
  assert.equal(visit('/', { method: 'POST' }), undefined)
  assert.equal(visit('/', { mode: 'cors' }), undefined)
  assert.equal(visit('/', { headers: new Headers({ authorization: 'Bearer test' }) }), undefined)
  assert.deepEqual([...saved.keys()], [url])
})
