import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'

// Node strips TypeScript but needs the extension on the bundler's relative import.
const hooks = registerHooks({
  resolve(id, context, next) {
    return next(
      ['./weixinImage', './imageCdn', './imageOrigin', './webOrigins'].includes(id) ? id + '.ts' : id,
      context,
    )
  },
})
const { acquireImage, prioritizeImage, syncImageCache, clearImageCache } =
  await import('../src/lib/imageCache.ts')
hooks.deregister()

const base = 'https://community.test/dn-community'
const local = 'http://127.0.0.1:37861'
const path = (id, sid = 42) =>
  '/api/images/' + id.toString(16).padStart(48, '0') + '?access=' + sid + '.' + 'ab'.repeat(32)
const urls = Array.from({ length: 51 }, (_, i) => path(i))
const image = (size = 16) => new Response(new Uint8Array(size), { headers: { 'Content-Type': 'image/jpeg' } })
const denied = (err) => err.fallback === false
const original = path(1)
const delivery = original + '&delivery=1'
const id = '1'.padStart(48, '0')
const cdn = 'https://images.example.invalid/dn-v1/' + id + '.bin?sign=' + 'de'.repeat(16) + '&t=1893456000'
const renewed = cdn.replace('1893456000', '1893456100')
const plain = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
function encryptedImage() {
  const key = randomBytes(32)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const bytes = Buffer.concat([iv, cipher.update(plain), cipher.final(), cipher.getAuthTag()])
  return { ticket: { key: key.toString('hex'), mime: 'image/png', url: renewed }, bytes }
}
test.afterEach(clearImageCache)

function browser(t, respond = async () => image()) {
  let serial = 0
  const revoked = []
  const fetch = t.mock.method(globalThis, 'fetch', respond)
  t.mock.method(URL, 'createObjectURL', () => 'blob:test-' + ++serial)
  t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url))
  syncImageCache('', urls)
  return { fetch, revoked }
}

test('只接受当前快照的完整同源地址，本机模拟仅返回原图路径', async (t) => {
  const { fetch } = browser(t)
  const invalid = [
    base + path(1),
    '//evil.test' + path(1),
    path(1) + '&x=1',
    path(1).slice(0, -1),
    '/static/a.png',
  ]
  syncImageCache('', invalid)
  for (const url of [...invalid, path(1)]) await assert.rejects(acquireImage(url), denied)
  syncImageCache(local, [local + path(1)])
  const file = await acquireImage(local + path(1))
  assert.equal(file.src, local + path(1))
  file.release()
  assert.equal(fetch.mock.callCount(), 0)
})

test('同图合并、卸载复用、最后一次释放损坏项后重新获取，签名变更立即撤销', async (t) => {
  const { fetch, revoked } = browser(t)
  const [a, b] = await Promise.all([acquireImage(path(1)), acquireImage(path(1))])
  assert.equal(a.src, b.src)
  const [url, request] = fetch.mock.calls[0].arguments
  assert.equal(url, path(1))
  assert.equal(request.mode, 'same-origin')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.redirect, 'error')
  assert.equal(request.cache, 'no-store')
  assert.equal(request.headers, undefined)
  a.release()
  a.release(true)
  b.release()
  syncImageCache('', [path(1)])
  const cached = await acquireImage(path(1))
  assert.equal(cached.src, a.src)
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(revoked, [])
  cached.release(true)
  assert.deepEqual(revoked, [a.src])
  const replacement = await acquireImage(path(1))
  assert.notEqual(replacement.src, a.src)
  syncImageCache('', [path(1, 43)])
  await assert.rejects(acquireImage(path(1)), denied)
  replacement.release()
  const changed = await acquireImage(path(1, 43))
  clearImageCache()
  assert.deepEqual(revoked, [a.src, replacement.src, changed.src])
})

test('同一轮优先下载首屏，最多四个并发，队列中的同图可提升优先级', async (t) => {
  const pending = new Map()
  const { fetch } = browser(t, (url) => new Promise((resolve) => pending.set(url, resolve)))
  const work = urls.slice(0, 6).map((url) => acquireImage(url, 'low'))
  work.push(acquireImage(path(6), 'high'), acquireImage(path(7), 'normal'))
  await tick()
  assert.deepEqual([...pending.keys()], [path(6), path(7), path(0), path(1)])
  work.push(acquireImage(path(5), 'high'))
  pending.get(path(6))(image())
  await tick()
  assert.equal([...pending.keys()].at(-1), path(5))
  prioritizeImage(path(4))
  prioritizeImage(path(6))
  prioritizeImage(path(1234))
  pending.get(path(7))(image())
  await tick()
  assert.equal([...pending.keys()].at(-1), path(4))
  for (const done of pending.values()) done(image())
  await tick()
  for (const done of pending.values()) done(image())
  const leases = await Promise.all(work)
  assert.equal(fetch.mock.callCount(), 8)
  for (const file of leases) file.release()
})

test('手动重试中止慢请求，同图所有等待者共享新结果，旧响应不可覆盖', async (t) => {
  const slow = Promise.withResolvers()
  const { fetch, revoked } = browser(t)
  fetch.mock.mockImplementationOnce(() => slow.promise)
  const original = acquireImage(path(1))
  const sibling = acquireImage(path(1))
  await tick()
  const retry = acquireImage(path(1), 'high', true)
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true)
  await tick()
  assert.equal(fetch.mock.callCount(), 2)
  const leases = await Promise.all([original, sibling, retry])
  slow.resolve(image())
  await tick()
  leases.push(await acquireImage(path(1), 'high', true))
  assert.ok(leases.every((file) => file.src === 'blob:test-1'))
  assert.equal(fetch.mock.callCount(), 2)
  for (const file of leases) file.release()
  clearImageCache()
  assert.deepEqual(revoked, ['blob:test-1'])
  await assert.rejects(acquireImage(path(1), 'high', true), denied)
})

test('登出取消在途和排队任务，旧请求迟到不能污染同 URL 的下一次登录', async (t) => {
  const delayed = Promise.withResolvers()
  const { fetch, revoked } = browser(t, () => delayed.promise)
  const stale = urls.slice(0, 6).map((url) => assert.rejects(acquireImage(url), denied))
  await tick()
  clearImageCache()
  await Promise.all(stale)
  assert.equal(fetch.mock.callCount(), 4)
  assert.ok(fetch.mock.calls.every((call) => call.arguments[1].signal.aborted))
  syncImageCache('', [path(1)])
  fetch.mock.mockImplementation(async () => image())
  const fresh = acquireImage(path(1))
  delayed.resolve(image())
  const file = await fresh
  assert.equal(file.src, 'blob:test-1')
  assert.deepEqual(revoked, [])
  assert.equal(fetch.mock.callCount(), 5)
  file.release()
})

test('LRU 按数量和字节淘汰未持有的图片', async (t) => {
  const { fetch, revoked } = browser(t)
  const pinned = await acquireImage(path(0))
  for (const url of [...urls.slice(1, 48), path(1), path(48)]) (await acquireImage(url)).release()
  assert.deepEqual(revoked, ['blob:test-3'])
  pinned.release()
  clearImageCache()
  assert.equal(revoked.length, 49)
  syncImageCache('', urls)
  fetch.mock.mockImplementation(async () => image(1024 * 1024))
  const held = await Promise.all(urls.slice(0, 17).map((url) => acquireImage(url)))
  assert.equal(revoked.length, 49)
  for (const file of held) file.release()
  assert.equal(revoked.length, 50)
})

test('网络中断和 5xx 退避重试一次，403、404 和非法内容不重试', async (t) => {
  const { fetch } = browser(t)
  fetch.mock.mockImplementationOnce(async () => {
    throw new Error('offline')
  })
  const file = await acquireImage(path(1))
  file.release()
  assert.equal(fetch.mock.callCount(), 2)
  fetch.mock.mockImplementation(async () => new Response(null, { status: 503 }))
  await assert.rejects(acquireImage(path(2)))
  assert.equal(fetch.mock.callCount(), 4)
  for (const status of [403, 404]) {
    fetch.mock.mockImplementation(async () => new Response(null, { status }))
    await assert.rejects(acquireImage(path(3)), denied)
  }
  fetch.mock.mockImplementation(async () => new Response('HTML'))
  await assert.rejects(acquireImage(path(4)))
  assert.equal(fetch.mock.callCount(), 7)
})

test('登出同时取消退避中的重试，不再请求已失效签名', async (t) => {
  const { fetch } = browser(t, async () => new Response(null, { status: 503 }))
  const pending = assert.rejects(acquireImage(path(1)), denied)
  await tick()
  clearImageCache()
  await pending
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(fetch.mock.callCount(), 1)
})

test('微信会话复用专属文件，撤销中止下载，迟到的写入完成后立即删除', async (t) => {
  const url = base + path(1)
  const files = new Set()
  const data = new Uint8Array(16)
  data.set([255, 216, 255])
  data.set([255, 217], 14)
  const fs = {
    readdirSync: () => [],
    unlinkSync: (path) => files.delete(path),
    writeFile: t.mock.fn(({ filePath, success }) => {
      files.add(filePath)
      success()
    }),
  }
  const request = t.mock.fn(({ success }) => success({ statusCode: 200, data: data.buffer }))
  globalThis.uni = { env: { USER_DATA_PATH: 'wxfile://usr' }, getFileSystemManager: () => fs, request }
  t.after(() => delete globalThis.uni)
  syncImageCache(base, [url])
  const file = await acquireImage(url)
  assert.match(file.src, /^wxfile:\/\/usr\/dn-view-v1-\d+-\d+\.jpg$/)
  assert.deepEqual(request.mock.calls[0].arguments[0].header, { 'X-DN-Client': 'weixin' })
  assert.ok(request.mock.calls[0].arguments[0].timeout < 15000)
  file.release()
  const cached = await acquireImage(url)
  assert.equal(cached.src, file.src)
  assert.equal(request.mock.callCount(), 1)
  syncImageCache(base, [])
  assert.equal(files.size, 0)
  syncImageCache(base, [url])
  request.mock.mockImplementationOnce(({ success }) => success({ statusCode: 403, data: data.buffer }))
  await assert.rejects(acquireImage(url), denied)
  const abort = t.mock.fn()
  request.mock.mockImplementationOnce(() => ({ abort }))
  const pending = assert.rejects(acquireImage(url), denied)
  await tick()
  clearImageCache()
  await pending
  assert.equal(abort.mock.callCount(), 1)
  syncImageCache(base, [url])
  let complete
  fs.writeFile.mock.mockImplementationOnce(({ filePath, success }) => {
    complete = () => {
      files.add(filePath)
      success()
    }
  })
  const writing = assert.rejects(acquireImage(url), denied)
  await tick()
  clearImageCache()
  complete()
  await writing
  await tick()
  assert.equal(files.size, 0)
})

test('CDN 仅接受同一图片 id 的固定域名及完整签名地址', async (t) => {
  const { fetch } = browser(t)
  for (const url of [
    cdn.replace('https:', 'http:'),
    cdn.replace('invalid/', 'invalid.evil/'),
    cdn.replace(id, 'a'.repeat(48)),
    cdn.replace('dn-v1', '../dn-v1'),
    cdn.replace('sign=', 'sign=X'),
    cdn.slice(0, -1),
    cdn + '&token=x',
  ]) {
    syncImageCache('', [original], { [id]: url })
    const file = await acquireImage(original)
    file.release(true)
  }
  assert.deepEqual(
    fetch.mock.calls.map((c) => c.arguments[0]),
    Array(7).fill(original),
  )
})

test('网页并行请求密文与授权，验真后显示，轮换 CDN 签名不影响会话复用', async (t) => {
  const { ticket, bytes } = encryptedImage()
  const auth = Promise.withResolvers()
  const { fetch, revoked } = browser(t, async (url) =>
    url === delivery ? auth.promise : new Response(bytes),
  )
  syncImageCache('', [original], { [id]: cdn })
  const loaded = acquireImage(original)
  await tick()
  assert.deepEqual(fetch.mock.calls.map((c) => c.arguments[0]).sort(), [delivery, cdn])
  for (const {
    arguments: [url, options],
  } of fetch.mock.calls) {
    assert.equal(options.method, 'GET')
    assert.equal(options.mode, url === delivery ? 'same-origin' : 'cors')
    assert.equal(options.headers, undefined)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
    assert.equal(options.redirect, 'error')
    assert.equal(options.cache, 'no-store')
  }
  assert.equal(URL.createObjectURL.mock.callCount(), 0)
  auth.resolve(Response.json(ticket))
  const file = await loaded
  const blob = URL.createObjectURL.mock.calls[0].arguments[0]
  assert.equal(blob.type, ticket.mime)
  assert.ok(plain.equals(Buffer.from(await blob.arrayBuffer())))
  file.release()
  syncImageCache('', [original], { [id]: renewed })
  assert.equal((await acquireImage(original)).src, file.src)
  assert.equal(fetch.mock.callCount(), 2)
  clearImageCache()
  assert.deepEqual(revoked, [file.src])
})

test('原站 4xx 除 409 外禁止降级或重试，即使 CDN 更早失败', async (t) => {
  const { fetch } = browser(t)
  const rejected = []
  syncImageCache('', [original], { [id]: cdn }, (url) => rejected.push(url))
  for (const status of [401, 403, 404, 410, 429]) {
    fetch.mock.mockImplementation(async (url) => {
      if (url === cdn) throw new Error('offline')
      await tick()
      return new Response(null, { status })
    })
    await assert.rejects(acquireImage(original), denied)
  }
  assert.equal(fetch.mock.callCount(), 10)
  assert.deepEqual(rejected, Array(4).fill(original))
  assert.equal(
    fetch.mock.calls.some((call) => call.arguments[0] === original),
    false,
  )
  assert.equal(URL.createObjectURL.mock.callCount(), 0)
})

test('旧签名 403 只接受同域同图的新地址，最多重试一次', async (t) => {
  const { ticket, bytes } = encryptedImage()
  const { fetch } = browser(t)
  const onDenied = t.mock.fn()
  syncImageCache('', [original], { [id]: cdn }, onDenied)
  for (const [url, success] of [
    [renewed, true],
    [renewed, false],
    [renewed.replace(id, 'b'.repeat(48)), false],
  ]) {
    const calls = []
    fetch.mock.mockImplementation(async (target) => {
      calls.push(target)
      if (target === delivery) return Response.json({ ...ticket, url })
      if (target === original) return image()
      if (target === renewed && success) return new Response(bytes)
      return new Response(null, { status: 403 })
    })
    const file = await acquireImage(original)
    assert.deepEqual(
      calls.sort(),
      [delivery, cdn, ...(url === renewed ? [renewed] : []), ...(success ? [] : [original])].sort(),
    )
    file.release(true)
  }
  assert.equal(onDenied.mock.callCount(), 0)
})

test('原图直连或 CDN 降级后被拒绝，仅通知一次，允许同步撤销其他尺寸', async (t) => {
  const { ticket } = encryptedImage()
  const thumb = path(2)
  const { revoked } = browser(t, async (url) => {
    if (url === thumb) return image()
    if (url === delivery) return Response.json(ticket)
    if (url === cdn || url === renewed) return new Response(null, { status: 403 })
    return new Response(null, { status: 410 })
  })
  const rejected = []
  for (const mapping of [undefined, { [id]: cdn }]) {
    syncImageCache('', [original, thumb], mapping, (url) => {
      rejected.push(url)
      syncImageCache('', [])
    })
    const held = await acquireImage(thumb)
    await Promise.all([
      assert.rejects(acquireImage(original), denied),
      assert.rejects(acquireImage(original), denied),
    ])
    assert.equal(revoked.at(-1), held.src)
    await assert.rejects(acquireImage(thumb), denied)
    held.release()
  }
  assert.deepEqual(rejected, [original, original])
})

test('换会话及手动重试后，迟到的原站拒绝不能撤销当前结果', async (t) => {
  const { fetch, revoked } = browser(t)
  const old = t.mock.fn()
  const current = t.mock.fn()
  const staleAuth = Promise.withResolvers()
  const staleImage = Promise.withResolvers()
  fetch.mock.mockImplementation(async (url) => (url === delivery ? staleAuth.promise : image()))
  syncImageCache('', [original], { [id]: cdn }, old)
  const pending = assert.rejects(acquireImage(original), denied)
  await tick()
  clearImageCache()
  await pending
  syncImageCache('', [original], undefined, current)
  fetch.mock.mockImplementationOnce(() => staleImage.promise)
  const first = acquireImage(original)
  await tick()
  const replacement = await acquireImage(original, 'high', true)
  staleImage.resolve(new Response(null, { status: 403 }))
  staleAuth.resolve(new Response(null, { status: 401 }))
  await tick()
  assert.equal((await first).src, replacement.src)
  assert.equal(old.mock.callCount(), 0)
  assert.equal(current.mock.callCount(), 0)
  assert.deepEqual(revoked, [])
  replacement.release()
})

test('票据未就绪、密文错误、类型不匹配、超限和域名不可用均回退签名原图', async (t) => {
  const { ticket, bytes } = encryptedImage()
  const bad = Buffer.from(bytes)
  bad[bad.length - 1] ^= 1
  const { fetch } = browser(t)
  syncImageCache('', [original], { [id]: cdn })
  for (const [auth, payload] of [
    [new Response(null, { status: 409 }), bytes],
    [Response.json(ticket), bad],
    [Response.json({ ...ticket, mime: 'image/jpeg' }), bytes],
    [Response.json({ ...ticket, key: 'invalid' }), bytes],
    [Response.json(ticket), new Uint8Array(1.5 * 1024 * 1024 + 28)],
    [Response.json(ticket), null],
  ]) {
    const calls = []
    fetch.mock.mockImplementation(async (url) => {
      calls.push(url)
      if (url === delivery) return auth
      if (url === original) return image()
      if (!payload) throw new Error('offline')
      return new Response(payload)
    })
    const file = await acquireImage(original)
    assert.deepEqual(calls.sort(), [cdn, delivery, original].sort())
    assert.equal(URL.createObjectURL.mock.calls.at(-1).arguments[0].size, 16)
    file.release(true)
  }
})

test('撤权并行中止两个请求，迟到的密文和票据不能发布或回退', async (t) => {
  const { ticket, bytes } = encryptedImage()
  const delayed = Promise.withResolvers()
  const { fetch } = browser(t, async (url) => {
    await delayed.promise
    return url === delivery ? Response.json(ticket) : new Response(bytes)
  })
  syncImageCache('', [original], { [id]: cdn })
  const pending = assert.rejects(acquireImage(original), denied)
  await tick()
  clearImageCache()
  await pending
  assert.ok(fetch.mock.calls.every((call) => call.arguments[1].signal.aborted))
  delayed.resolve()
  await tick()
  assert.equal(fetch.mock.callCount(), 2)
  assert.equal(URL.createObjectURL.mock.callCount(), 0)
})

test('微信 CDN 无登录凭据，原站独有来源标记，文件只含验真后的图片', async (t) => {
  const { ticket, bytes } = encryptedImage()
  const files = new Map()
  const request = t.mock.fn(({ url, success }) => {
    const data = url === base + delivery ? ticket : Uint8Array.from(bytes).buffer
    success({ statusCode: 200, data })
  })
  globalThis.uni = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    request,
    getFileSystemManager: () => ({
      readdirSync: () => [],
      unlinkSync: (path) => files.delete(path),
      writeFile({ filePath, data, success }) {
        files.set(filePath, Buffer.from(data))
        success()
      },
    }),
  }
  t.after(() => delete globalThis.uni)
  const rejected = []
  syncImageCache(base, [base + original], { [id]: cdn }, (url) => rejected.push(url))
  const file = await acquireImage(base + original)
  assert.ok(files.get(file.src).equals(plain))
  assert.equal(files.size, 1)
  assert.match(file.src, /\/dn-view-v1-\d+-\d+\.png$/)
  assert.deepEqual(
    request.mock.calls.map((call) => call.arguments[0].url).sort(),
    [base + delivery, cdn].sort(),
  )
  for (const {
    arguments: [options],
  } of request.mock.calls) {
    assert.equal(options.method, 'GET')
    assert.deepEqual(options.header, options.url === cdn ? {} : { 'X-DN-Client': 'weixin' })
    assert.equal(options.responseType, options.url === cdn ? 'arraybuffer' : 'text')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.enableCookie, false)
    assert.equal(options.withCredentials, false)
    assert.equal(options.enableCache, false)
  }
  file.release(true)
  assert.equal(files.size, 0)
  const abort = t.mock.fn()
  request.mock.mockImplementation(({ url, success }) => {
    if (url === cdn) return { abort }
    success({ statusCode: 403 })
  })
  await assert.rejects(acquireImage(base + original), denied)
  assert.equal(abort.mock.callCount(), 1)
  assert.equal(files.size, 0)
  request.mock.mockImplementation(({ url, fail }) => {
    if (url === cdn) return fail()
    fail({ statusCode: 401 })
  })
  await assert.rejects(acquireImage(base + original), denied)
  assert.equal(request.mock.callCount(), 6)
  const pending = []
  request.mock.mockImplementation((options) => {
    pending.push(options)
    return { abort }
  })
  const cancelled = assert.rejects(acquireImage(base + original), denied)
  await tick()
  clearImageCache()
  await cancelled
  assert.equal(abort.mock.callCount(), 3)
  for (const { url, success } of pending)
    success({ statusCode: 200, data: url === cdn ? Uint8Array.from(bytes).buffer : ticket })
  await tick()
  assert.equal(files.size, 0)
  assert.equal(request.mock.callCount(), 8)
  assert.deepEqual(rejected, [base + original, base + original])
})

test('国内站仅同源中转签名密文，鉴权和续签仍走本人的社区会话', async (t) => {
  globalThis.__DN_WEB_ORIGINS__ = ['https://main.example.invalid', 'https://web.example.invalid']
  t.after(() => {
    delete globalThis.__DN_WEB_ORIGINS__
  })
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', {
    value: { origin: 'https://web.example.invalid' },
    configurable: true,
  })
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'location', saved)
    else delete globalThis.location
  })
  const { ticket, bytes } = encryptedImage()
  const { fetch } = browser(t, async (path) => {
    if (path === delivery) return Response.json(ticket)
    if (path === cdn.slice('https://images.example.invalid'.length))
      return new Response(null, { status: 403 })
    if (path === renewed.slice('https://images.example.invalid'.length)) return new Response(bytes)
    return new Response(null, { status: 404 })
  })
  syncImageCache('', [original], { [id]: cdn })
  const resource = await acquireImage(original)
  assert.match(resource.src, /^blob:/)
  assert.deepEqual(
    fetch.mock.calls.map((x) => x.arguments[0]),
    [
      cdn.slice('https://images.example.invalid'.length),
      delivery,
      renewed.slice('https://images.example.invalid'.length),
    ],
  )
  for (const {
    arguments: [, options],
  } of fetch.mock.calls) {
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
  }
  resource.release()
})
