import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'
import { createLiveSync } from '../src/lib/live.ts'

function fixture(t, refresh = async () => true) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.mock.method(Math, 'random', () => 0.5)
  const sockets = []
  class FakeSocket {
    sent = []
    closed = false
    constructor(url) {
      this.url = url
      sockets.push(this)
    }
    send(frame) {
      this.sent.push(frame)
    }
    close() {
      this.closed = true
    }
    receive(data) {
      this.onmessage?.({ data })
    }
    ready() {
      this.onopen()
      this.receive('ready')
    }
  }
  const browser = Object.assign(new EventTarget(), {
    location: { protocol: 'https:', host: 'community.test:8080' },
    document: Object.assign(new EventTarget(), { hidden: false }),
    navigator: { onLine: true },
    WebSocket: FakeSocket,
  })
  globalThis.window = browser
  const options = {
    token: () => 'first',
    refresh: t.mock.fn(refresh),
    onStatus: t.mock.fn(),
  }
  const client = createLiveSync(options)
  t.after(() => {
    client.stop()
    delete globalThis.window
  })
  return {
    browser,
    options,
    sockets,
    client,
    reads: () => options.refresh.mock.callCount(),
    status: () => options.onStatus.mock.calls.at(-1)?.arguments[0],
    async tick(ms) {
      t.mock.timers.tick(ms)
      await Promise.resolve()
    },
  }
}

test('同源连接首帧认证，连续通知合并，在途通知仍触发下一次读取', async (t) => {
  const first = Promise.withResolvers()
  const { client, sockets, reads, status, tick } = fixture(t, () => first.promise)
  client.start()
  client.start()
  assert.equal(sockets.length, 1)
  const [ws] = sockets
  assert.equal(ws.url, 'wss://community.test:8080/api/live')
  assert.equal(status(), 'connecting')
  ws.ready()
  assert.deepEqual(ws.sent.map(JSON.parse), [{ type: 'auth', token: 'first' }])
  assert.equal(status(), 'live')
  assert.equal(reads(), 1)
  ws.receive('changed')
  await tick(100)
  ws.receive('changed')
  await tick(100)
  assert.equal(reads(), 1)
  first.resolve(true)
  await tick(0)
  assert.equal(reads(), 2)
  ws.receive('changed')
  ws.receive('changed')
  await tick(99)
  assert.equal(reads(), 2)
  await tick(1)
  assert.equal(reads(), 3)
})

test('断线退避，握手与心跳超时重连，重新就绪后补拉', async (t) => {
  const { client, browser, sockets, reads, status, tick } = fixture(t)
  browser.location.protocol = 'http:'
  client.start()
  assert.equal(sockets[0].url, 'ws://community.test:8080/api/live')
  sockets[0].onclose()
  assert.equal(status(), 'offline')
  await tick(999)
  assert.equal(sockets.length, 1)
  await tick(1)
  sockets[1].onopen()
  await tick(10000)
  assert.ok(sockets[1].closed)
  await tick(1999)
  assert.equal(sockets.length, 2)
  await tick(1)
  sockets[2].ready()
  await tick(20000)
  assert.equal(sockets[2].sent.at(-1), 'ping')
  sockets[2].receive('pong')
  await tick(20000)
  assert.deepEqual(sockets[2].sent.slice(1), ['ping', 'ping'])
  await tick(10000)
  assert.ok(sockets[2].closed)
  await tick(1000)
  sockets[3].ready()
  assert.equal(reads(), 2)
})

test('换身份隔离旧连接和在途请求，停止后清理定时器及监听', async (t) => {
  const first = Promise.withResolvers()
  const { client, browser, options, sockets, reads, status, tick } = fixture(t, () => first.promise)
  client.start()
  const [old] = sockets
  const stale = [old.onopen, old.onclose, old.onmessage]
  old.ready()
  old.receive('changed')
  await tick(100)
  options.token = () => 'second'
  client.start()
  assert.ok(old.closed)
  const next = sockets[1]
  next.ready()
  assert.equal(JSON.parse(next.sent[0]).token, 'second')
  for (const callback of stale) callback({ data: 'revoked' })
  first.resolve(true)
  await tick(1000)
  assert.equal(old.sent.length, 1)
  assert.equal(status(), 'live')
  assert.equal(reads(), 2)
  next.receive('changed')
  next.onerror()
  client.stop()
  assert.ok(next.closed)
  assert.equal(getEventListeners(browser.document, 'visibilitychange').length, 0)
  assert.equal(getEventListeners(browser, 'online').length, 0)
  assert.equal(getEventListeners(browser, 'offline').length, 0)
  await tick(60000)
  assert.equal(sockets.length, 2)
  assert.equal(reads(), 2)
  assert.equal(status(), 'offline')
})

test('撤销后必须由新请求确认账号已恢复，再退避重连', async (t) => {
  const before = Promise.withResolvers()
  const after = Promise.withResolvers()
  const responses = [before.promise, after.promise]
  const { client, sockets, reads, status, tick } = fixture(
    t,
    () => responses.shift() ?? Promise.resolve(true),
  )
  client.start()
  sockets[0].ready()
  sockets[0].receive('revoked')
  before.resolve(true)
  await tick(0)
  assert.equal(reads(), 2)
  await tick(2000)
  assert.equal(sockets.length, 1)
  after.resolve(true)
  await tick(0)
  await tick(999)
  assert.equal(sockets.length, 1)
  await tick(1)
  assert.equal(sockets.length, 2)
  sockets[1].ready()
  assert.equal(status(), 'live')
  assert.equal(reads(), 3)
})

test('撤销后复核失败时只补拉，后续补拉成功才可重连', async (t) => {
  let recovered = false
  const { client, browser, sockets, reads, status, tick } = fixture(t, async () => recovered)
  client.start()
  sockets[0].onopen()
  sockets[0].receive('revoked')
  assert.ok(sockets[0].closed)
  assert.equal(status(), 'offline')
  assert.equal(reads(), 1)
  client.start()
  browser.dispatchEvent(new Event('online'))
  await tick(0)
  await tick(60000)
  assert.equal(sockets.length, 1)
  recovered = true
  await tick(30000)
  await tick(1000)
  assert.equal(sockets.length, 2)
})

for (const action of ['停用', '变更凭证']) {
  test(`撤销复核期间${action}，即使 HTTP 请求成功也不重连`, async (t) => {
    const { client, options, sockets, reads, tick } = fixture(t, async () => {
      if (action === '停用') client.stop()
      else options.token = () => 'second'
      return true
    })
    client.start()
    sockets[0].onopen()
    sockets[0].receive('revoked')
    await tick(0)
    await tick(60000)
    assert.equal(sockets.length, 1)
    assert.equal(reads(), 1)
  })
}

test('长连接正常时仅在补拉失败后重试，页面隐藏即关闭，恢复后重连', async (t) => {
  let recovered = false
  const { client, browser, sockets, reads, tick } = fixture(t, async () => recovered)
  client.start()
  const [ws] = sockets
  ws.ready()
  await tick(20000)
  ws.receive('pong')
  recovered = true
  await tick(10000)
  assert.equal(reads(), 2)
  await tick(10000)
  ws.receive('pong')
  await tick(20000)
  assert.equal(reads(), 2)
  browser.document.hidden = true
  browser.document.dispatchEvent(new Event('visibilitychange'))
  assert.ok(ws.closed)
  await tick(60000)
  assert.equal(sockets.length, 1)
  assert.equal(reads(), 2)
  browser.document.hidden = false
  browser.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(sockets.length, 2)
  assert.equal(reads(), 3)
})

test('不支持 WebSocket 时低频补拉，后台和断网暂停，恢复可用立即同步', async (t) => {
  const { client, browser, reads, status, tick } = fixture(t)
  browser.WebSocket = undefined
  client.start()
  assert.equal(status(), 'offline')
  await tick(30000)
  assert.equal(reads(), 1)
  browser.document.hidden = true
  browser.document.dispatchEvent(new Event('visibilitychange'))
  await tick(90000)
  assert.equal(reads(), 1)
  browser.document.hidden = false
  browser.document.dispatchEvent(new Event('visibilitychange'))
  await tick(0)
  assert.equal(reads(), 2)
  browser.navigator.onLine = false
  browser.dispatchEvent(new Event('offline'))
  await tick(90000)
  assert.equal(reads(), 2)
  browser.navigator.onLine = true
  browser.dispatchEvent(new Event('online'))
  assert.equal(reads(), 3)
})
