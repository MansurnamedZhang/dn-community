import test from 'node:test'
import assert from 'node:assert/strict'
import { createCosTransport } from '../cloud/cos-transport.mjs'

const config = {
  bucket: 'example-images-1000000000',
  secretId: 'SyntheticSecretId',
  secretKey: 'SyntheticSecretKey',
  cdnKey: 'test'.repeat(8),
}
const id = '0abcdef1'.repeat(6)
const clock = () => 1582791032999
const bytes = Uint8Array.from({ length: 32 }, (_, i) => i)
const endpoint = `https://example-images-1000000000.cos.ap-shanghai.myqcloud.com/dn-v1/${id}.bin`

// Independent Python hashlib, hmac and urllib.parse.quote results for the
// fixed synthetic inputs above. The checksum contains both '/' and padding.
const authPrefix =
  'q-sign-algorithm=sha1&q-ak=SyntheticSecretId&q-sign-time=1582790972;1582791332&q-key-time=1582790972;1582791332&q-header-list='

test('COS PUT signs the binary content checksum, type and fixed Shanghai host', async () => {
  let request,
    cancelled = false
  const cos = createCosTransport(
    config,
    (url, init) => {
      request = new Request(url, init)
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true
          },
        }),
      )
    },
    clock,
  )
  await cos.put(id, bytes)
  assert.equal(request.url, endpoint)
  assert.equal(request.method, 'PUT')
  assert.equal(request.redirect, 'manual')
  assert.equal(request.headers.get('x-cos-acl'), null)
  assert.equal(request.headers.get('content-type'), 'application/octet-stream')
  assert.equal(request.headers.get('content-md5'), 'tP/LI3N87DFaSk0aoqYgzg==')
  assert.equal(
    request.headers.get('authorization'),
    authPrefix +
      'content-md5;content-type;host&q-url-param-list=&q-signature=5dde26a878f3826d10e847337ddd544587baca7a',
  )
  assert.deepEqual(new Uint8Array(await request.arrayBuffer()), bytes)
  assert.ok(cancelled)
})

test('DELETE signs host only and accepts an already absent object', async () => {
  const requests = []
  const cos = createCosTransport(
    config,
    (url, init) => {
      requests.push(new Request(url, init))
      return new Response(null, { status: requests.length === 1 ? 204 : 404 })
    },
    clock,
  )
  await cos.remove(id)
  await cos.remove(id)
  assert.equal(requests.length, 2)
  for (const request of requests) {
    assert.equal(request.url, endpoint)
    assert.equal(request.method, 'DELETE')
    assert.equal(request.redirect, 'manual')
    assert.equal(request.body, null)
    assert.equal(request.headers.get('content-md5'), null)
    assert.equal(
      request.headers.get('authorization'),
      authPrefix + 'host&q-url-param-list=&q-signature=15226351958aff81d592525e79908e41ee347594',
    )
  }
})

test('Type D signs the exact object path and issuance time in whole decimal seconds', () => {
  const cos = createCosTransport(config, assert.fail, clock)
  assert.equal(
    cos.url(id),
    `https://images.example.invalid/dn-v1/${id}.bin?sign=3e63d66b308c27a1c4be64c1ac7511de&t=1582791032`,
  )
  assert.throws(() => createCosTransport(config, assert.fail, () => NaN).url(id))
  assert.throws(() => createCosTransport(config, assert.fail, () => 1e13).url(id))
})

test('another private bucket and region stay inside the COS endpoint', async () => {
  let target
  const cos = createCosTransport(
    { ...config, bucket: 'community-photos-1000000001', region: 'ap-guangzhou' },
    (url) => {
      target = new URL(url)
      return new Response(null, { status: 204 })
    },
    clock,
  )
  await cos.remove(id)
  assert.equal(target.origin, 'https://community-photos-1000000001.cos.ap-guangzhou.myqcloud.com')
})

test('invalid credentials, bucket names, ids and byte lengths never reach fetch', async () => {
  const sent = []
  const fake = (_, init) => {
    sent.push(init.body.byteLength)
    return new Response(null)
  }
  for (const invalid of [
    { bucket: 'invalid/host-1000000000' },
    { bucket: 'space name-1000000000' },
    { bucket: '-invalid-1000000000' },
    { region: 'ap-shanghai.evil.invalid' },
    { region: 'ap-guangzhou/extra' },
    { region: 'ap-guangzhou:80' },
    { region: null },
    { bucket: config.bucket + '.attacker.invalid' },
    { bucket: 'example-images-12345678' },
    { bucket: 'example-images-1234567890123' },
    { secretId: 'id&q-ak=wrong' },
    { secretKey: '' },
    { cdnKey: 'a'.repeat(31) },
    { cdnKey: 'A'.repeat(41) },
    { cdnKey: 'a'.repeat(31) + '_' },
  ])
    assert.throws(
      () => createCosTransport({ ...config, ...invalid }, fake, clock),
      /Invalid image transport configuration/,
    )
  const cos = createCosTransport(config, fake, clock)
  for (const invalid of [id.toUpperCase(), '../' + id, id + '?x', id.slice(1), id + 'a', [id]]) {
    assert.throws(() => cos.url(invalid))
    await assert.rejects(cos.remove(invalid))
    await assert.rejects(cos.put(invalid, bytes))
  }
  const max = 1.5 * 1024 ** 2 - 1 + 28
  for (const invalid of [
    new Uint8Array(28),
    new ArrayBuffer(max + 1),
    new ArrayBuffer(max + 2),
    'a'.repeat(32),
    null,
  ]) {
    await assert.rejects(cos.put(id, invalid))
  }
  await cos.put(id, new ArrayBuffer(29))
  await cos.put(id, Buffer.alloc(max))
  assert.deepEqual(sent, [29, max])
})

test('only non-retryable COS client errors signal a permanent failure to the mirror queue', async () => {
  for (const status of [400, 401, 403, 404, 405, 408, 409, 413, 423, 425, 429, 500, 503]) {
    const cos = createCosTransport(config, () => new Response(config.secretKey, { status }), clock)
    const permanent = [400, 401, 403, 404, 405, 413].includes(status)
    for (const operation of [cos.put, cos.remove]) {
      if (status === 404 && operation === cos.remove) continue
      await assert.rejects(operation(id, bytes), (error) => {
        assert.equal(error.message, 'Image transport failed')
        assert.equal(error.cause, undefined)
        assert.equal(error.permanent, permanent ? true : undefined)
        assert.deepEqual(Object.keys(error), permanent ? ['permanent'] : [])
        return true
      })
    }
  }
})

test('redirects and upstream failures are discarded without exposing credentials, URLs or response details', async () => {
  let cancelled = 0
  const errors = [301, 307, 404, 403, 500]
  const cos = createCosTransport(
    config,
    (url, { headers }) => {
      const status = errors.shift()
      if (!status) throw new Error(url + headers.authorization + config.secretKey)
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled++
          },
        }),
        { status, headers: { location: 'https://elsewhere.invalid/' } },
      )
    },
    clock,
  )
  for (const operation of [cos.remove, cos.put, cos.put, cos.remove, cos.put, cos.remove]) {
    await assert.rejects(operation(id, bytes), (error) => {
      assert.equal(error.message, 'Image transport failed')
      assert.equal(error.cause, undefined)
      return true
    })
  }
  assert.equal(cancelled, 5)
})

test('aborts a stalled fetch within ten seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let signal
  const cos = createCosTransport(
    config,
    (_, init) =>
      new Promise((resolve, reject) => {
        signal = init.signal
        signal.addEventListener('abort', () => reject(signal.reason))
      }),
    clock,
  )
  const stalled = cos.put(id, bytes)
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(10_000)
  assert.equal(signal.aborted, true)
  await assert.rejects(stalled, /^Error: Image transport failed$/)
})

test('the deadline also covers response body cancellation', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let cancelled = false
  const cos = createCosTransport(
    config,
    () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true
            return new Promise(() => {})
          },
        }),
      ),
    clock,
  )
  const stalled = cos.remove(id)
  await Promise.resolve()
  assert.ok(cancelled)
  t.mock.timers.tick(10_000)
  await assert.rejects(stalled, /^Error: Image transport failed$/)
})
