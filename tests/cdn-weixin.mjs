// Compiled MP store, image cache, vendor and file writer. All requests remain in memory.
import assert from 'node:assert/strict'
import { createCipheriv, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { loadWeixinStore } from './weixin-fixture.mjs'

const root = resolve(import.meta.dirname, '../.qa/mp-shared')
const id = '1a'.repeat(24)
const path = '/api/images/' + id + '?access=17.' + 'f'.repeat(64)
const cdn = 'https://images.example.invalid/dn-v1/' + id + '.bin?sign=' + 'c'.repeat(32) + '&t=1893456000'
const thumbId = '2b'.repeat(24)
const thumb = path.replace(id, thumbId)
const preview = path.replace(id, '3c'.repeat(24))
const thumbCdn = cdn.replace(id, thumbId)
const otherDevice = path.split('?')[0] + '?access=18.' + 'b'.repeat(64)
const renewed = cdn.replace('1893456000', '1893456100')
const original = readFileSync(resolve(root, 'static/art/mark.png'))
const key = randomBytes(32)
const iv = randomBytes(12)
const cipher = createCipheriv('aes-256-gcm', key, iv)
const encrypted = Buffer.concat([iv, cipher.update(original), cipher.final(), cipher.getAuthTag()])
const ticket = { key: key.toString('hex'), mime: 'image/png', url: renewed }
const bytes = (buffer) => Uint8Array.from(buffer).buffer
const denied = (error) => error.fallback === false

async function fixture(cdnImages = { [id]: cdn }, withGroup = false, listing = false) {
  const requests = []
  const checks = []
  const disk = new Map()
  let holdState = false
  let snapshot = { me: { id: 'fixture', active: true }, entries: [{ images: [path] }], listings: [] }
  if (listing) {
    snapshot.entries = [{ images: [] }]
    snapshot.listings = [{ id: 'own', authorId: 'fixture', images: [path] }]
  }
  if (cdnImages) snapshot.cdnImages = cdnImages
  if (withGroup) snapshot.imageMeta = { [id]: { thumb, preview, width: 640, height: 480 } }
  const { store, cache } = loadWeixinStore(root, {
    getStorageSync: () => 'fixture',
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getFileSystemManager: () => ({
      readdirSync: () => [],
      writeFile({ filePath, data, success }) {
        disk.set(filePath, Buffer.from(data))
        success()
      },
      unlinkSync: (path) => disk.delete(path),
    }),
    request(options) {
      if (options.url === store.img('/api/state')) {
        const answer = (allow) => {
          const state = allow ? snapshot : { ...snapshot, entries: [], imageMeta: {}, cdnImages: {} }
          options.success({ statusCode: 200, data: { state: structuredClone(state) } })
        }
        if (holdState) checks.push(answer)
        else answer(true)
        return
      }
      const request = { ...options, aborted: false }
      requests.push(request)
      return { abort: () => (request.aborted = true) }
    },
  })
  store.setForeground(false)
  assert.ok(await store.refresh(true))
  const url = store.img(path)
  const urls = {
    image: url,
    ticket: url + '&delivery=1',
    cdn,
    renewed,
    thumb: store.img(thumb),
    thumbTicket: store.img(thumb) + '&delivery=1',
    thumbCdn,
    preview: store.img(preview),
  }
  const kinds = () => requests.map((r) => Object.keys(urls).find((name) => urls[name] === r.url))
  function respond(kind, statusCode, data) {
    const req = requests.find((r) => r.url === urls[kind])
    assert.ok(req && !req.aborted, 'Missing active ' + kind + ' request')
    assert.equal(req.method, 'GET')
    assert.equal(req.redirect, 'manual')
    assert.equal(req.enableCookie, false)
    assert.equal(req.withCredentials, false)
    assert.equal(req.enableCache, false)
    const isTicket = kind === 'ticket' || kind === 'thumbTicket'
    assert.equal(req.responseType, isTicket ? 'text' : 'arraybuffer')
    assert.equal(req.dataType, isTicket ? 'json' : 'text')
    if (kind === 'cdn' || kind === 'renewed' || kind === 'thumbCdn')
      assert.deepEqual(Object.keys(req.header), [])
    else assert.deepEqual({ ...req.header }, { 'X-DN-Client': 'weixin' })
    req.success({ statusCode, data })
    req.complete({ statusCode })
  }
  const result = cache.acquireImage(url)
  await tick()
  if (cdnImages?.[id] === cdn) {
    // Neither response has been delivered yet. Both requests must already be in flight.
    assert.deepEqual(kinds().sort(), ['cdn', 'ticket'])
    assert.equal(disk.size, 0)
  }
  async function verify() {
    const file = await result
    assert.match(file.src, /^wxfile:\/\/usr\/dn-view-v1-\d+-\d+\.png$/)
    assert.equal(disk.size, 1)
    assert.ok(disk.get(file.src).equals(original), 'written bytes must match the original exactly')
    const count = requests.length
    const cached = await cache.acquireImage(url)
    assert.equal(cached.src, file.src)
    assert.equal(requests.length, count)
    // Removal from a later snapshot must revoke the file even while both consumers are mounted.
    snapshot = { ...snapshot, entries: [], cdnImages: {} }
    assert.ok(await store.refresh(true))
    assert.equal(disk.size, 0)
    await assert.rejects(cache.acquireImage(url), denied)
    file.release()
    cached.release()
  }
  async function assertBlocked(...paths) {
    const before = requests.length
    const rejected = paths.map((value) => assert.rejects(cache.acquireImage(store.img(value)), denied))
    await tick()
    assert.equal(requests.length, before, 'revoked or foreign-device URL must not start a transfer')
    await Promise.all(rejected)
  }
  return {
    requests,
    kinds,
    respond,
    result,
    disk,
    verify,
    cache,
    store,
    checks,
    assertBlocked,
    holdPermissions() {
      holdState = true
    },
  }
}

{
  const f = await fixture()
  f.respond('cdn', 200, bytes(encrypted))
  await tick()
  assert.equal(f.disk.size, 0, 'encrypted bytes alone must never be displayed')
  f.respond('ticket', 200, JSON.stringify(ticket))
  await f.verify()
  assert.equal(f.requests.length, 2)
}
{
  const f = await fixture()
  f.respond('ticket', 200, ticket)
  f.respond('cdn', 403)
  await tick()
  f.respond('renewed', 200, bytes(encrypted))
  await f.verify()
  assert.equal(f.requests.length, 3)
}
for (const status of [401, 403, 404, 410]) {
  const f = await fixture()
  f.holdPermissions()
  if (status === 403) f.respond('cdn', 200, bytes(encrypted))
  f.respond('ticket', status)
  await assert.rejects(f.result, denied)
  if (status !== 403) assert.ok(f.requests.find((r) => r.url === cdn).aborted)
  assert.equal(f.disk.size, 0)
  assert.equal(f.requests.length, 2, 'ticket denial forbids an origin fallback')
  assert.equal(f.checks.length, 1, 'one fresh permission snapshot per denial')
  await f.assertBlocked(path)
  f.checks[0](false)
}
for (const viaCdn of [true, false]) {
  const f = await fixture(viaCdn ? { [id]: cdn, [thumbId]: thumbCdn } : { [id]: cdn }, true)
  f.respond('cdn', 200, bytes(encrypted))
  f.respond('ticket', 200, ticket)
  const full = await f.result
  const pending = f.cache.acquireImage(f.store.img(preview))
  await tick()
  f.respond('preview', 200, bytes(original))
  const shown = await pending
  assert.equal(f.disk.size, 2)
  assert.ok(f.disk.has(full.src) && f.disk.has(shown.src))
  await f.assertBlocked(otherDevice)

  // A pre-denial poll may still carry the old group. Hold both state responses until
  // the cache has removed the live leases without waiting for permission reconciliation.
  f.holdPermissions()
  const stale = f.store.refresh(true)
  const thumbnail = f.cache.acquireImage(f.store.img(thumb))
  await tick()
  if (viaCdn) f.respond('thumbCdn', 200, bytes(encrypted))
  f.respond(viaCdn ? 'thumbTicket' : 'thumb', 403)
  await assert.rejects(thumbnail, denied)
  assert.equal(f.checks.length, 2, 'the pending poll cannot stand in for a new permission check')
  assert.equal(f.disk.size, 0, 'thumbnail denial must remove both leased sizes immediately')
  assert.equal(f.store.state.entries[0].images.length, 0)
  assert.equal(Object.keys(f.store.state.imageMeta).length, 0)
  assert.equal(Object.keys(f.store.state.cdnImages).length, 0)
  assert.deepEqual(
    f.kinds().sort(),
    (viaCdn
      ? ['cdn', 'ticket', 'preview', 'thumbCdn', 'thumbTicket']
      : ['cdn', 'ticket', 'preview', 'thumb']
    ).sort(),
  )
  await f.assertBlocked(path, thumb, preview, otherDevice)
  f.checks[0](true)
  await stale
  await f.assertBlocked(path, thumb, preview, otherDevice)
  f.checks[1](false)
  await tick()
  await f.assertBlocked(path, thumb, preview, otherDevice)
  full.release()
  shown.release()
  assert.equal(f.disk.size, 0)
}
{
  const f = await fixture({ [id]: cdn }, true, true)
  f.holdPermissions()
  f.respond('ticket', 403)
  await assert.rejects(f.result, denied)
  const own = () => f.store.state.listings[0]
  assert.equal(own().images.length, 0)
  assert.deepEqual([...f.store.listingPhotoDraft(own())], [path])
  f.checks[0](true)
  await tick()
  assert.equal(own().images.length, 1)
  const read = f.store.refresh(true)
  f.store.invalidatePhoto(f.store.img(path))
  assert.equal(f.checks.length, 2, 'repeated denial must not trigger a refresh loop')
  f.checks[1](false)
  await read
  assert.equal(f.store.state.entries.length, 0, 'independent removals on an older read must apply')
  assert.equal(own().images.length, 0, 'an old read cannot restore the denied image')
  assert.deepEqual([...f.store.listingPhotoDraft(own())], [path])
  await f.assertBlocked(path, thumb, preview)
}
for (const failure of ['offline', 'corrupt', 'unavailable']) {
  const f = await fixture()
  if (failure === 'unavailable') f.respond('ticket', 409)
  else {
    f.respond('ticket', 200, ticket)
    if (failure === 'offline') f.respond('cdn', 503)
    else {
      const damaged = Buffer.from(encrypted)
      damaged[damaged.length - 1] ^= 1
      f.respond('cdn', 200, bytes(damaged))
    }
  }
  await tick()
  assert.equal(f.disk.size, 0)
  assert.equal(f.kinds().at(-1), 'image')
  f.respond('image', 200, bytes(original))
  await f.verify()
  assert.equal(f.requests.length, 3)
}
{
  const f = await fixture()
  f.cache.clearImageCache()
  await assert.rejects(f.result, denied)
  assert.ok(f.requests.every((r) => r.aborted))
  assert.equal(f.disk.size, 0)
}
for (const mapping of [null, { [id]: cdn.replace(id, 'b'.repeat(48)) }]) {
  const f = await fixture(mapping)
  assert.deepEqual(f.kinds(), ['image'])
  f.respond('image', 200, bytes(original))
  await f.verify()
}
console.log(
  'PASS compiled WeChat CDN: parallel ticket and bytes, file identity, renewal, refusal, grouped revocation, stale and foreign sessions, fallback and legacy snapshots',
)
