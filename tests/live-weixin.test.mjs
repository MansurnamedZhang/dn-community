import assert from 'node:assert/strict'
import test from 'node:test'
import { createLiveSync } from '../src/lib/live.ts'

function fixture(t, refresh = async () => true, origin = 'https://community.test:8443/', httpsOnly = false) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  t.mock.method(Math, 'random', () => 0.5)
  const listeners = new Set()
  const tasks = []
  const api = {
    onNetworkStatusChange: (callback) => listeners.add(callback),
    offNetworkStatusChange: (callback) => listeners.delete(callback),
    connectSocket(request) {
      if (![request.success, request.fail, request.complete].some((cb) => typeof cb === 'function')) {
        return Promise.resolve()
      }
      const task = {
        request,
        sent: [],
        onOpen: (fn) => (task.open = fn),
        onError: (fn) => (task.error = fn),
        onClose: (fn) => (task.closed = fn),
        onMessage: (fn) => (task.receive = (data) => fn({ data })),
        send: (frame) => task.sent.push(frame),
        close: t.mock.fn(() => task.closed()),
        ready() {
          task.open()
          task.receive('ready')
        },
      }
      tasks.push(task)
      return task
    },
  }
  globalThis.uni = api
  const options = {
    token: () => 'first',
    refresh: t.mock.fn(refresh),
    onStatus: t.mock.fn(),
  }
  const client = createLiveSync(options, origin, httpsOnly)
  t.after(() => {
    client.stop()
    delete globalThis.uni
  })
  return {
    api,
    client,
    tasks,
    options,
    listeners,
    network(isConnected) {
      for (const listener of listeners) listener({ isConnected })
    },
    reads: () => options.refresh.mock.callCount(),
    status: () => options.onStatus.mock.calls.at(-1)?.arguments[0],
    async tick(ms) {
      t.mock.timers.tick(ms)
      await Promise.resolve()
    },
  }
}

test('微信 SocketTask 使用无凭据的 WSS 地址，首帧认证，合并通知并补读在途更新', async (t) => {
  const first = Promise.withResolvers()
  const { client, tasks, listeners, reads, status, tick } = fixture(t, () => first.promise)
  client.start()
  client.start()
  assert.equal(listeners.size, 1)
  assert.equal(tasks.length, 1)
  const [task] = tasks
  assert.equal(task.request.url, 'wss://community.test:8443/api/live')
  assert.deepEqual(task.request.header, { 'X-DN-Client': 'weixin' })
  assert.equal(status(), 'connecting')
  assert.equal(task.sent.length, 0)
  task.open()
  assert.deepEqual(
    task.sent.map(({ data }) => JSON.parse(data)),
    [{ type: 'auth', token: 'first' }],
  )
  task.receive('changed')
  await tick(100)
  assert.equal(reads(), 0)
  task.receive('ready')
  task.receive('ready')
  assert.equal(status(), 'live')
  task.receive('changed')
  await tick(100)
  task.receive('changed')
  await tick(100)
  assert.equal(reads(), 1)
  first.resolve(true)
  await tick(0)
  assert.equal(reads(), 2)
  task.receive('changed')
  task.receive('changed')
  await tick(99)
  assert.equal(reads(), 2)
  await tick(1)
  assert.equal(reads(), 3)
})

test('微信连接同步失败、发送失败及重复错误只各触发一次退避，迟到事件无法干扰新连接', async (t) => {
  const { api, client, tasks, status, tick } = fixture(t)
  const connect = api.connectSocket
  api.connectSocket = (request) => {
    request.fail()
    return connect(request)
  }
  client.start()
  assert.equal(status(), 'offline')
  assert.equal(tasks[0].close.mock.callCount(), 1)
  api.connectSocket = connect
  await tick(999)
  assert.equal(tasks.length, 1)
  await tick(1)
  const second = tasks[1]
  second.open()
  second.sent[0].fail()
  second.error()
  second.closed()
  assert.equal(status(), 'offline')
  await tick(1999)
  assert.equal(tasks.length, 2)
  await tick(1)
  tasks[2].ready()
  tasks[0].open()
  assert.equal(tasks[0].sent.length, 0)
  second.request.fail()
  second.receive('revoked')
  assert.equal(status(), 'live')
  assert.equal(tasks[2].close.mock.callCount(), 0)
})

test('微信握手与心跳超时后重连，就绪时补拉，断开后仍低频补拉', async (t) => {
  const { client, tasks, reads, tick } = fixture(t)
  client.start()
  tasks[0].open()
  await tick(10000)
  assert.equal(tasks[0].close.mock.callCount(), 1)
  await tick(1000)
  const task = tasks[1]
  task.ready()
  await tick(20000)
  assert.equal(task.sent[1].data, 'ping')
  task.receive('pong')
  await tick(20000)
  assert.equal(task.sent[2].data, 'ping')
  await tick(10000)
  assert.equal(task.close.mock.callCount(), 1)
  await tick(1000)
  tasks[2].ready()
  assert.equal(reads(), 2)
  tasks[2].closed()
  await tick(28000)
  assert.equal(reads(), 3)
})

test('微信断网暂停、联网立即重连补拉，后台停止后注销监听并隔离同一身份的旧回调', async (t) => {
  const { client, tasks, network, listeners, reads, status, tick } = fixture(t)
  client.start()
  const [listener] = listeners
  tasks[0].ready()
  tasks[0].receive('changed')
  network(false)
  assert.equal(status(), 'offline')
  assert.equal(tasks[0].close.mock.callCount(), 1)
  await tick(60000)
  assert.equal(reads(), 1)
  assert.equal(tasks.length, 1)
  network(true)
  assert.equal(tasks.length, 2)
  assert.equal(reads(), 2)
  client.stop()
  assert.equal(listeners.size, 0)
  await tick(60000)
  assert.equal(reads(), 2)
  assert.equal(tasks.length, 2)
  client.start()
  tasks[2].ready()
  listener({ isConnected: false })
  tasks[1].open()
  tasks[1].receive('revoked')
  assert.equal(tasks[1].sent.length, 0)
  assert.equal(status(), 'live')
  assert.equal(listeners.size, 1)
  assert.equal(reads(), 3)
})

test('微信切换账号后旧请求与旧任务失效，撤销后仅由新读取成功恢复连接', async (t) => {
  const first = Promise.withResolvers()
  const responses = [first.promise, Promise.resolve(true), Promise.resolve(false)]
  const { client, tasks, options, listeners, reads, status, tick } = fixture(
    t,
    () => responses.shift() ?? Promise.resolve(true),
  )
  client.start()
  tasks[0].ready()
  tasks[0].receive('changed')
  await tick(100)
  options.token = () => 'second'
  client.start()
  assert.equal(listeners.size, 1)
  tasks[1].ready()
  assert.equal(JSON.parse(tasks[1].sent[0].data).token, 'second')
  tasks[0].receive('revoked')
  first.resolve(true)
  assert.equal(status(), 'live')
  tasks[1].receive('revoked')
  assert.equal(status(), 'offline')
  await tick(0)
  assert.equal(reads(), 3)
  await tick(30000)
  assert.equal(reads(), 4)
  assert.equal(tasks.length, 2)
  await tick(1000)
  assert.equal(tasks.length, 3)
  options.token = () => ''
  client.start()
  assert.equal(listeners.size, 0)
  await tick(60000)
  assert.equal(tasks.length, 3)
})

test('微信不向非 HTTPS 源发起连接，仍可低频补拉', async (t) => {
  const { client, tasks, reads, status, tick } = fixture(t, undefined, 'http://community.test')
  client.start()
  assert.equal(status(), 'offline')
  await tick(30000)
  assert.equal(tasks.length, 0)
  assert.equal(reads(), 1)
})

function mockRequests(t, api) {
  const requests = []
  api.request = (options) => {
    const abort = t.mock.fn(() => options.fail({}))
    requests.push({ ...options, abort })
    return { abort }
  }
  return requests
}

test('微信握手挂起时三秒内启动 HTTPS 监听，套接字就绪即停止，忽略迟到响应', async (t) => {
  const { api, client, tasks, reads, status, tick } = fixture(t)
  const requests = mockRequests(t, api)
  client.start()
  await tick(2500)
  await tick(499)
  assert.equal(requests.length, 0)
  await tick(1)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://community.test:8443/api/changes')
  assert.equal(requests[0].header.Authorization, 'Bearer first')
  requests[0].success({ statusCode: 200, data: { revision: 'r1', changed: true } })
  await tick(150)
  assert.equal(reads(), 1)
  assert.equal(requests[1].header['X-DN-Since'], 'r1')
  tasks[0].ready()
  assert.equal(requests[1].abort.mock.callCount(), 1)
  requests[1].success({ statusCode: 401 })
  await tick(11000)
  assert.equal(requests.length, 2)
  assert.equal(reads(), 2)
  assert.equal(status(), 'live')
})

test('微信默认优先连接带固定前缀的 WSS，失败后 HTTPS 监听沿用同一前缀', async (t) => {
  const { api, client, tasks, tick } = fixture(t, undefined, 'https://community.test:8443/dn-community/')
  const requests = mockRequests(t, api)
  client.start()
  assert.equal(tasks[0].request.url, 'wss://community.test:8443/dn-community/api/live')
  assert.equal(requests.length, 0)
  tasks[0].error()
  await tick(500)
  assert.equal(requests[0].url, 'https://community.test:8443/dn-community/api/changes')
  await tick(500)
  assert.equal(tasks.length, 2)
  tasks[1].ready()
  assert.equal(requests[0].abort.mock.callCount(), 1)
})

test('微信仅登记 request 时直接长轮询，成功后显示实时，断线与恢复均不探测 WSS', async (t) => {
  const base = 'https://community.test/dn-community'
  const { api, client, tasks, network, reads, status, tick } = fixture(t, undefined, base, true)
  const requests = mockRequests(t, api)
  client.start()
  await tick(0)
  assert.equal(status(), 'connecting')
  assert.equal(requests[0].url, base + '/api/changes')
  assert.deepEqual(requests[0].header, {
    'X-DN-Client': 'weixin',
    'X-DN-Since': 'initial',
    Authorization: 'Bearer first',
  })
  requests[0].success({ statusCode: 200, data: { revision: 'r1', changed: false } })
  assert.equal(status(), 'live')
  await tick(150)
  assert.equal(reads(), 1)
  assert.equal(requests[1].header['X-DN-Since'], 'r1')
  requests[1].success({ statusCode: 200, data: { revision: 'r1', changed: false } })
  await tick(150)
  assert.equal(reads(), 1)
  requests[2].success({ statusCode: 200, data: { revision: 'r2', changed: true } })
  await tick(150)
  assert.equal(reads(), 2)
  requests[3].fail()
  assert.equal(status(), 'offline')
  await tick(5000)
  assert.equal(requests[4].header['X-DN-Since'], 'initial')
  requests[4].success({ statusCode: 200, data: { revision: 'r2' } })
  await tick(150)
  assert.equal(status(), 'live')
  network(false)
  assert.equal(requests[5].abort.mock.callCount(), 1)
  await tick(60000)
  assert.equal(requests.length, 6)
  network(true)
  await tick(0)
  requests[6].success({ statusCode: 200, data: { revision: 'r3' } })
  await tick(150)
  assert.equal(status(), 'live')
  client.stop()
  assert.equal(requests[7].abort.mock.callCount(), 1)
  assert.equal(tasks.length, 0)
})

test('微信仅 HTTPS 模式下连续 403 先检查成员状态再退避，恢复后重置等待时间', async (t) => {
  const { api, client, reads, tick } = fixture(t, undefined, undefined, true)
  const requests = mockRequests(t, api)
  client.start()
  await tick(0)
  async function deny(delay) {
    const before = reads()
    const count = requests.length
    requests.at(-1).success({ statusCode: 403 })
    await tick(0)
    assert.equal(reads(), before + 1)
    await tick(delay - 1)
    assert.equal(requests.length, count)
    await tick(1)
    assert.equal(requests.length, count + 1)
  }
  await deny(1000)
  await deny(2000)
  await deny(4000)
  requests.at(-1).success({ statusCode: 200, data: { revision: 'restored', changed: true } })
  await tick(150)
  await deny(1000)
  const count = requests.length
  requests.at(-1).success({ statusCode: 403 })
  await tick(0)
  client.stop()
  await tick(30000)
  assert.equal(requests.length, count)
})

test('微信仅 HTTPS 模式下撤销复核成功后继续长轮询，切换身份重置版本', async (t) => {
  const { api, client, tasks, options, reads, status, tick } = fixture(t, undefined, undefined, true)
  const requests = mockRequests(t, api)
  client.start()
  await tick(0)
  requests[0].success({ statusCode: 403 })
  await tick(0)
  assert.equal(reads(), 1)
  await tick(1000)
  requests[1].success({ statusCode: 200, data: { revision: 'old' } })
  await tick(150)
  assert.equal(status(), 'live')
  options.token = () => 'second'
  client.start()
  assert.equal(requests[2].abort.mock.callCount(), 1)
  await tick(0)
  assert.equal(requests[3].header.Authorization, 'Bearer second')
  assert.equal(requests[3].header['X-DN-Since'], 'initial')
  requests[3].success({ statusCode: 200, data: { revision: 'new' } })
  requests[2].success({ statusCode: 401 })
  await tick(10000)
  assert.equal(status(), 'live')
  assert.equal(tasks.length, 0)
})

test('微信拒绝凭据、额外路径、查询和片段，均不尝试 WSS 或 HTTPS 监听', async (t) => {
  const { api, options, tasks, tick } = fixture(t)
  const requests = mockRequests(t, api)
  for (const origin of [
    'https://name:secret@community.test',
    'https://community.test/other',
    'https://community.test/DN-COMMUNITY',
    'https://community.test/dn-community/extra',
    'https://community.test/dn-community?token=secret',
    'https://community.test/dn-community#fragment',
  ]) {
    const client = createLiveSync(options, origin)
    client.start()
    await tick(5000)
    client.stop()
    assert.equal(tasks.length, 0, origin)
    assert.equal(requests.length, 0, origin)
  }
})
