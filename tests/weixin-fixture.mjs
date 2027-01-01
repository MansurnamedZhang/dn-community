// Run the emitted mini-program store, replacing only the platform APIs it uses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, resolve } from 'node:path'
import { compileFunction, createContext } from 'node:vm'
import { reactive, ref } from 'vue'
import WebSocket from 'ws'

export function weixinFixture(site) {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.ok(site.appid, 'Missing test AppID')
  const root = resolve(import.meta.dirname, '..', '.qa/mp-shared')
  const storage = new Map()
  const sockets = new Set()
  const waits = new Set()
  const events = []
  const errors = []
  const referer = `https://servicewechat.com/${site.appid}/1/page-frame.html`
  let blocked = false

  // Never pass a build URL to a network API. Both transports terminate at this test's Miniflare.
  function local(url, socket = false) {
    const target = new URL(url)
    assert.equal(target.origin, socket ? origin.replace(/^https:/, 'wss:') : origin)
    assert.equal(target.href, target.origin + target.pathname)
    assert.ok(target.pathname.startsWith(prefix + '/api/'), 'MP request lost the configured prefix')
    const path = target.pathname.slice(prefix.length)
    assert.match(path, socket ? /^\/api\/live$/ : /^\/api\/(login|action|state|logout|changes)$/)
    return (socket ? site.origin.replace('http:', 'ws:') : site.origin) + path
  }

  function headers(header) {
    const result = new Headers(header)
    assert.equal(result.get('x-dn-client'), 'weixin')
    assert.equal(result.has('origin'), false)
    result.set('Referer', referer)
    return Object.fromEntries(result)
  }

  const uni = {
    getStorageSync: (key) => storage.get(key),
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.delete(key),
    showToast: ({ title }) => errors.push(title),
    request({ url, header, method, data, timeout, success, fail }) {
      const target = local(url)
      let aborted = false
      if (target.endsWith('/api/state')) events.push('read')
      const changes = target.endsWith('/api/changes')
      const outgoing = headers(header)
      const req = request(target, { method, headers: outgoing, timeout }, (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (body += chunk))
        res.on('end', () => {
          if (aborted) return
          waits.delete(req)
          if (changes && res.statusCode === 403) events.push('https-revoked')
          else if (res.statusCode >= 400) errors.push(`${res.statusCode} ${new URL(target).pathname}`)
          if (res.statusCode === 200 && target.endsWith('/api/logout')) events.push('logout')
          const data = JSON.parse(body)
          if (changes && data.changed) {
            events.push(outgoing['x-dn-since'] === 'initial' ? 'https-ready' : 'https-changed')
          }
          success?.({ statusCode: res.statusCode, data })
        })
      })
      if (changes) {
        assert.ok(outgoing['x-dn-since'], 'Missing HTTPS revision')
        assert.equal(waits.size, 0, 'Overlapping MP HTTPS subscriptions')
        waits.add(req)
        events.push('waiting')
      }
      req.on('timeout', () => req.destroy(new Error('Local request timed out')))
      req.on('error', (error) => {
        waits.delete(req)
        if (aborted) return
        errors.push(error.message)
        fail?.(error)
      })
      req.end(JSON.stringify(data))
      return {
        abort() {
          aborted = true
          if (waits.delete(req)) events.push('https-abort')
          req.destroy()
        },
      }
    },
    connectSocket({ url, header, success, complete }) {
      events.push('socket-attempt')
      if (blocked) throw new Error('Socket unavailable in fixture')
      const ws = new WebSocket(local(url, true), { headers: headers(header) })
      sockets.add(ws)
      ws.on('close', () => sockets.delete(ws))
      ws.on('error', (error) => errors.push(error.message))
      queueMicrotask(() => {
        success?.()
        complete?.()
      })
      return {
        onOpen: (fn) => ws.on('open', fn),
        onMessage: (fn) =>
          ws.on('message', (frame) => {
            const data = frame.toString()
            events.push(data)
            fn({ data })
          }),
        onClose: (fn) => ws.on('close', (code, reason) => fn({ code, reason: reason.toString() })),
        onError: (fn) => ws.on('error', fn),
        send: ({ data, success, fail }) => ws.send(data, (error) => (error ? fail?.(error) : success?.())),
        close: ({ code, reason } = {}) => ws.close(code, reason),
      }
    },
  }

  const { store, httpsOnly } = loadWeixinStore(root, uni)
  assert.equal(store.isShared.value, true, 'Build the shared mp-weixin target first')
  const { origin, pathname } = new URL(store.img('/api/state'))
  assert.ok(origin.startsWith('https://'), 'Shared MP build must use HTTPS')
  assert.match(pathname, /^(?:\/dn-community)?\/api\/state$/)
  const prefix = pathname.slice(0, -'/api/state'.length)
  return {
    store,
    httpsOnly,
    waits,
    events,
    errors,
    sockets,
    async loadImage(signedPath) {
      assert.match(signedPath, /^\/api\/images\/[a-f0-9]{48}\?access=\d+\.[a-f0-9]{64}$/)
      assert.ok(store.img(signedPath) === origin + prefix + signedPath, 'Incorrect MP signed image URL')
      // A native image sends the frame Referer but no custom request headers.
      const response = await fetch(site.origin + signedPath, {
        headers: { Referer: referer },
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      })
      assert.equal(response.status, 200)
      return Buffer.from(await response.arrayBuffer())
    },
    blockSockets(value) {
      blocked = value
    },
    close() {
      store.setForeground(false)
      for (const ws of sockets) ws.terminate()
    },
  }
}

// Inspect what the compiled client actually passes to the live transport.
export function loadWeixinStore(root, uni = { getStorageSync: () => '' }, offset = 0) {
  let httpsOnly
  // Keep the emitted vendor crypto and image modules in one VM, as in the mini-program.
  // No real platform methods are available during vendor initialization.
  const context = createContext({
    global: {},
    ...(offset
      ? {
          Date: class extends Date {
            static now() {
              return Date.now() + offset
            }
          },
        }
      : {}),
    wx: { getSystemInfoSync: () => ({ platform: 'devtools' }) },
    App() {},
    Page() {},
    Component() {},
    getApp() {},
    getCurrentPages: () => [{ route: 'pages/index' }],
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  })
  const vendor = resolve(root, 'common/vendor.js')
  const modules = new Map()
  function load(filename) {
    if (modules.has(filename)) return modules.get(filename)
    if (filename !== vendor) assert.equal(dirname(filename), resolve(root, 'lib'))
    const exports = {}
    modules.set(filename, exports)
    const run = compileFunction(readFileSync(filename, 'utf8'), ['exports', 'require'], {
      filename,
      parsingContext: context,
    })
    run(exports, (path) => load(resolve(dirname(filename), path)))
    if (filename === resolve(root, 'lib/live.js')) {
      const create = exports.createLiveSync
      exports.createLiveSync = (options, base, mode) => {
        httpsOnly = mode
        return create(options, base, mode)
      }
    }
    return exports
  }
  Object.assign(load(vendor), { ref, reactive, index: uni })
  context.uni = context.wx = uni
  const store = load(resolve(root, 'lib/store.js'))
  // The identity-only client has no live transport or community image cache.
  return {
    store,
    httpsOnly,
    cache: httpsOnly === undefined ? undefined : load(resolve(root, 'lib/imageCache.js')),
    loadIdentity: () => load(resolve(root, 'lib/identity.js')),
  }
}
