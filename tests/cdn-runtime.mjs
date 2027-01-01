// Built Worker + real Durable Object alarms. All COS traffic ends in this process.
import assert from 'node:assert/strict'
import { createDecipheriv, createHash } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { Resvg } from '@resvg/resvg-js'
import { runtimeSite } from './runtime.mjs'

const imageCos = {
  mode: 'live',
  weixin: true,
  bucket: 'example-images-1000000000',
  secretId: 'SyntheticSecretId',
  secretKey: 'SyntheticSecretKey',
  cdnKey: 'test'.repeat(8),
}
const objects = new Map()
const puts = []
const deletes = []
const release = Promise.withResolvers()
let interceptorError

async function outboundService(request) {
  try {
    const url = new URL(request.url)
    assert.equal(url.origin, 'https://' + imageCos.bucket + '.cos.ap-shanghai.myqcloud.com')
    assert.equal(url.search, '')
    const [, id] = /^\/dn-v1\/([a-f0-9]{48})\.bin$/.exec(url.pathname)
    assert.match(
      request.headers.get('authorization'),
      /^q-sign-algorithm=sha1&q-ak=SyntheticSecretId&.*&q-signature=[a-f0-9]{40}$/,
    )
    if (request.method === 'DELETE') {
      deletes.push(id)
      return new Response(null, { status: objects.delete(id) ? 204 : 404 })
    }
    assert.equal(request.method, 'PUT')
    assert.equal(request.headers.get('content-type'), 'application/octet-stream')
    const bytes = Buffer.from(await request.arrayBuffer())
    assert.equal(request.headers.get('content-md5'), createHash('md5').update(bytes).digest('base64'))
    puts.push({ id, at: Date.now() })
    if (puts.length === 1) await release.promise
    objects.set(id, bytes)
    return new Response(null)
  } catch (error) {
    interceptorError = error
    return new Response(null, { status: 500 })
  }
}

function checkUrl(value, id) {
  const url = new URL(value)
  assert.equal(url.origin, 'https://images.example.invalid')
  assert.equal(url.pathname, '/dn-v1/' + id + '.bin')
  const t = url.searchParams.get('t')
  assert.match(t, /^\d{10}$/)
  const sign = createHash('md5')
    .update(imageCos.cdnKey + url.pathname + t)
    .digest('hex')
  assert.equal(url.search, '?sign=' + sign + '&t=' + t)
}

async function until(test, message) {
  const deadline = Date.now() + 12000
  while (!(await test())) {
    if (interceptorError) throw interceptorError
    assert.ok(Date.now() < deadline, message)
    await sleep(50)
  }
}

const idOf = (path) => path.split('?')[0].split('/').at(-1)
const title = '湖边风景'
const weixinHeaders = (site) => ({
  'X-DN-Client': 'weixin',
  'X-DN-Avatars': 'identity-v1',
  Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
})
async function request(site, path, token, body, headers = {}, status = 200) {
  assert.ok(path.startsWith('/api/'))
  const response = await fetch(site.origin + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
      ...headers,
    },
    body: body && JSON.stringify(body),
  })
  assert.equal(response.status, status, path.split('?')[0])
  if (path.startsWith('/api/images/')) assert.match(response.headers.get('cache-control'), /no-store/)
  if (response.headers.get('content-type').startsWith('image/'))
    return Buffer.from(await response.arrayBuffer())
  return response.json()
}

async function denyImage(call, path, token, headers) {
  for (const suffix of ['', '&delivery=1']) {
    const denied = await call(path + suffix, token, null, headers, 403)
    assert.deepEqual(Object.keys(denied), ['error'])
  }
}

async function checkMode(name, config, mirror, webDelivery) {
  const uploads = []
  const site = await runtimeSite({
    imageCos: config,
    outboundService: async (request) => {
      uploads.push([request.method, request.url, (await request.arrayBuffer()).byteLength])
      return new Response(null)
    },
  })
  try {
    assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    const call = request.bind(null, site)
    const { token } = await call('/api/login', null, { invite: site.code, name: '模式验收' })
    const data = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>').render().asPng()
    const { state, entryId } = await call('/api/action', token, {
      type: 'create',
      kind: 'topic',
      category: '日常闲聊',
      title,
      body: '模式验收',
      images: Array(3).fill('data:image/png;base64,' + data.toString('base64')),
    })
    const paths = state.entries.find((item) => item.id === entryId).images
    const objectUrl = (path) =>
      `https://${imageCos.bucket}.cos.ap-shanghai.myqcloud.com/dn-v1/${idOf(path)}.bin`
    let path = paths[0]
    if (mirror) {
      // The third PUT in the second batch proves that the first has already
      // completed. A 409 for that image must be policy, not a pending upload.
      await until(() => uploads.length >= 3, name + ' did not mirror the images')
      assert.deepEqual(
        uploads.slice().sort(),
        paths.map((p) => ['PUT', objectUrl(p), data.length + 28]).sort(),
      )
      path = paths.find((p) => objectUrl(p) === uploads[0][1])
    } else {
      await sleep(800)
      assert.equal(uploads.length, 0)
    }
    const id = idOf(path)
    const weixin = weixinHeaders(site)
    await denyImage(call, path, null, { Referer: weixin.Referer })
    await denyImage(call, path, null, weixin)
    await call('/api/state', token, null, weixin, 403)
    const snapshot = (await call('/api/state', token)).state
    assert.deepEqual(await call(path), data)
    const ticket = await call(path + '&delivery=1', null, null, {}, webDelivery ? 200 : 409)
    if (webDelivery) {
      checkUrl(snapshot.cdnImages[id], id)
      checkUrl(ticket.url, id)
      assert.match(ticket.key, /^[a-f0-9]{64}$/)
    } else {
      assert.equal(snapshot.cdnImages, undefined)
      assert.deepEqual(Object.keys(ticket), ['error'])
    }
    console.log('PASS', name, 'delivery policy and authenticated original')
  } finally {
    await site.close()
  }
}

async function checkAgentMirrors(call, session, photo) {
  const { token } = await call('/api/agent/keys', session, {
    action: 'create',
    requestId: crypto.randomUUID(),
    name: '配图验收',
    days: 7,
    scopes: ['posts:create', 'images:upload'],
  })
  const input = {
    kind: 'note',
    body: '沿途风景',
    images: ['data:image/png;base64,' + photo.toString('base64')],
  }
  const publish = (extra) => call('/api/agent/v1/posts', token, { ...input, ...extra })
  const before = puts.length
  const draft = await publish({ dryRun: true })
  assert.equal(draft.preview.imageCount, 1)
  await sleep(700)
  assert.equal(puts.length, before)
  const created = await publish()
  assert.equal(created.imageCount, 1)
  assert.equal((await publish()).replayed, true)
  // No /state read until the alarm has independently picked up all three renditions.
  await until(() => objects.size === 3, 'Agent original, thumbnail or preview not mirrored')
  assert.equal(puts.length, before + 3)
  const { state } = await call('/api/state', session)
  const original = state.entries.find((item) => item.id === created.entryId).images[0]
  const { thumb, preview } = state.imageMeta[idOf(original)]
  assert.deepEqual([...objects.keys()].sort(), [original, thumb, preview].map(idOf).sort())
  assert.ok((await call(original)).equals(photo))
  await call('/api/action', session, { type: 'remove', entryId: created.entryId })
  await until(() => objects.size === 0, 'Agent image cleanup did not complete')
  console.log('PASS Agent dry run, single publication, automatic image variants, mirror and cleanup')
}

async function browserCheck(site, invite, ids) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const cdn = [],
    tickets = [],
    direct = []
  let corrupt = false,
    denyOriginal = false,
    routeError,
    pageErrors = 0
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    await context.routeWebSocket(
      (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
      (ws) => ws.close(),
    )
    await context.route('**/*', async (route, request) => {
      const url = new URL(request.url())
      if (url.origin === site.origin) {
        if (url.pathname.startsWith('/api/images/')) {
          const list = url.searchParams.has('delivery') ? tickets : direct
          list.push(idOf(url.pathname))
          if (denyOriginal && list === tickets && idOf(url.pathname) === ids[0]) {
            url.searchParams.set('access', 'invalid')
            return route.continue({ url: url.href })
          }
        }
        return route.continue()
      }
      if (url.origin !== 'https://images.example.invalid') return route.abort()
      try {
        const id = url.pathname.split('/').at(-1).slice(0, -4)
        checkUrl(url.href, id)
        const headers = await request.allHeaders()
        for (const header of ['authorization', 'cookie', 'referer']) assert.ok(!headers[header])
        cdn.push(id)
        const body = Buffer.from(objects.get(id))
        if (corrupt) body[body.length - 1] ^= 1
        return route.fulfill({
          status: 200,
          contentType: 'application/octet-stream',
          headers: { 'access-control-allow-origin': site.origin },
          body,
        })
      } catch (error) {
        routeError = error
        return route.abort()
      }
    })
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', () => pageErrors++)
    await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
    await page.locator('.login-mode').click()
    await page.locator('.web-code-mode').click()
    await page.locator('.gate-code input').fill(invite)
    await page.locator('.gate-submit').click()
    const photo = page.locator('.post').filter({ hasText: title }).locator('.photo.ready')
    await photo.locator('.picture img').waitFor({ state: 'attached' })
    await photo.click()
    await page.waitForFunction(() => document.querySelector('#u-a-p img')?.naturalWidth === 1440)
    if (routeError) throw routeError
    assert.ok(cdn.includes(ids[0]) && cdn.includes(ids[2]))
    assert.ok(cdn.every((id) => tickets.includes(id)))
    assert.equal(direct.length, 0)
    corrupt = true
    cdn.length = tickets.length = 0
    await page.reload({ waitUntil: 'domcontentloaded' })
    await photo.locator('.picture img').waitFor({ state: 'attached' })
    if (routeError) throw routeError
    assert.ok(cdn.includes(ids[2]) && tickets.includes(ids[2]) && direct.includes(ids[2]))
    // A real 403 from the Worker must supersede the cached preview and the
    // concurrently downloaded ciphertext, without a direct origin retry.
    corrupt = false
    denyOriginal = true
    await Promise.all([
      page.waitForResponse(
        (r) => r.url().startsWith(site.origin + '/api/images/' + ids[0]) && r.status() === 403,
      ),
      page.waitForRequest(site.origin + '/api/state'),
      photo.click(),
    ])
    assert.equal(direct.includes(ids[0]), false)
    assert.equal(await page.locator('#u-a-p img').count(), 0)
    assert.equal(pageErrors, 0)
    console.log(
      'PASS H5 decrypted preview and original, corruption fallback and no fallback on ticket denial',
    )
  } finally {
    await browser.close()
  }
}

const site = await runtimeSite({ imageCos, outboundService })
const call = request.bind(null, site)
try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const { token } = await call('/api/login', null, { invite: site.code, name: '本地验收' })
  const photo = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1080">
    <defs><linearGradient id="g" x2="0.9" y2="1">
      <stop stop-color="#f5b888"/><stop offset="1" stop-color="#58d9de"/>
    </linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`)
    .render()
    .asPng()
  const { state, entryId } = await call('/api/action', token, {
    type: 'create',
    kind: 'topic',
    category: '日常闲聊',
    title,
    body: '风和日丽',
    images: ['data:image/png;base64,' + photo.toString('base64')],
  })
  const original = state.entries.find((item) => item.id === entryId).images[0]
  const { thumb, preview } = state.imageMeta[idOf(original)]
  assert.ok(thumb && preview)
  const paths = [original, thumb, preview]
  const ids = paths.map(idOf)
  assert.equal(state.cdnImages, undefined)
  await until(() => puts.length > 0, 'alarm never began uploading')
  // Simulate a slow COS response. Authenticated state and original must still work.
  assert.equal((await call('/api/state', token)).state.cdnImages, undefined)
  assert.deepEqual(await call(original), photo)
  await call(original + '&delivery=1', null, null, {}, 409)
  assert.equal(objects.size, 0)
  release.resolve()
  await until(() => objects.size === ids.length, 'alarm did not drain the second batch')
  assert.equal(puts.length, 3)
  assert.ok(puts[2].at - puts[1].at >= 350, 'third PUT bypassed the next alarm')
  const weixin = weixinHeaders(site)
  const deviceCode = await call('/api/action', token, { type: 'deviceCode' })
  const phone = await call('/api/login', null, { invite: deviceCode.invite }, weixin)
  assert.equal(phone.state.me.id, state.me.id)
  assert.equal(phone.state.identityOnly, true)
  assert.deepEqual(Object.keys(phone.state).sort(), ['identityOnly', 'me'])
  let ready
  await until(async () => {
    ready = (await call('/api/state', token)).state
    return Object.keys(ready.cdnImages || {}).length === ids.length
  }, 'mirror entries were not marked ready')
  assert.deepEqual(Object.keys(ready.cdnImages).sort(), [...ids].sort())
  for (const path of paths) {
    const id = idOf(path)
    checkUrl(ready.cdnImages[id], id)
    // Even a valid web signature cannot grant a WeChat client or identity session image access.
    await denyImage(call, path, null, weixin)
    await denyImage(call, path, phone.token, { Origin: site.origin })
    const ticket = await call(path + '&delivery=1')
    checkUrl(ticket.url, id)
    assert.match(ticket.key, /^[0-9a-f]{64}$/)
    assert.ok(!JSON.stringify(ready).includes(ticket.key))
    const sealed = objects.get(id)
    const source = await call(path)
    assert.equal(sealed.length, source.length + 28)
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(ticket.key, 'hex'), sealed.subarray(0, 12))
    decipher.setAuthTag(sealed.subarray(-16))
    assert.deepEqual(Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]), source)
  }
  await call(original.split('?')[0] + '?delivery=1', token, null, {}, 403)
  await call(original.replace(ids[0], ids[1]) + '&delivery=1', null, null, {}, 403)
  await call(original + '&delivery=0', null, null, {}, 400)
  const { invite } = await call('/api/action', phone.token, { type: 'deviceCode' }, weixin)
  const paired = await call('/api/login', null, { invite })
  assert.equal(paired.state.me.id, phone.state.me.id)
  const second = paired.state.entries.find((item) => item.id === entryId).images[0]
  assert.ok(second !== original)
  await call('/api/logout', phone.token, {}, weixin)
  await call('/api/state', phone.token, null, weixin, 401)
  assert.deepEqual(await call(second), photo)
  await call(second + '&delivery=1')
  await call('/api/logout', paired.token, {})
  await call(second + '&delivery=1', null, null, {}, 403)
  await call(second, null, null, {}, 403)
  await call(original + '&delivery=1')
  console.log(
    'PASS built Worker, independent alarm batches, encrypted web delivery, WeChat isolation and logout',
  )

  if (process.argv.includes('--browser')) {
    const device = await call('/api/action', token, { type: 'deviceCode' })
    await browserCheck(site, device.invite, ids)
  }

  const removed = await call('/api/action', token, { type: 'remove', entryId })
  assert.equal(removed.state.cdnImages, undefined)
  for (const path of paths) {
    await call(path + '&delivery=1', null, null, {}, 404)
    await call(path, null, null, {}, 404)
  }
  await until(() => objects.size === 0, 'alarm did not delete all remote objects')
  assert.deepEqual(deletes.sort(), [...ids].sort())
  if (interceptorError) throw interceptorError
  console.log('PASS deletion revoked all three image paths and removed their simulated COS objects')
  await checkAgentMirrors(call, token, photo)
} finally {
  release.resolve()
  await site.close()
}

await checkMode('missing binding', undefined, false, false)
await checkMode('invalid binding', { ...imageCos, cdnKey: 'short' }, false, false)
await checkMode('mirror', { ...imageCos, mode: 'mirror' }, true, false)
await checkMode('web only', { ...imageCos, weixin: false }, true, true)
