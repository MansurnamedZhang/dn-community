import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { runtimeSite } from './runtime.mjs'
import { apkUrl, previewPath } from '../cloud/android-distribution.mjs'
import { resolve } from 'node:path'
import { readAndroidReleases } from '../scripts/android-catalog.mjs'
import { imageOriginForBuild } from '../src/lib/imageOrigin.ts'

const releases = readAndroidReleases(resolve(import.meta.dirname, '..'), process.env)
const images = imageOriginForBuild(process.env.DN_IMAGE_CDN_ORIGIN)

const cdnKey = randomBytes(16).toString('hex')
const imageCos = {
  mode: 'live',
  cdnKey,
  secretId: randomBytes(12).toString('hex'),
  secretKey: randomBytes(20).toString('hex'),
  bucket: 'synthetic-1000000000',
}
let remote = 0
const app = await runtimeSite({
  imageCos,
  outboundService() {
    remote++
    return new Response(null, { status: 500 })
  },
})
try {
  const get = (target, method = 'GET') => fetch(app.origin + target, { method, redirect: 'manual' })
  const assertTicket = (release, value) => {
    const link = new URL(value)
    const t = Number(link.searchParams.get('t')) * 1000
    assert.ok(Math.abs(Date.now() - t) < 60000)
    assert.ok(value === apkUrl(release, cdnKey, t, images))
  }
  assert.equal((await get(previewPath, 'POST')).status, 405)
  assert.equal((await get('/api/android/not-listed.apk')).status, 404)
  assert.equal((await get('/api/state')).status, 401)
  const response = await get(previewPath)
  assert.equal(response.status, releases.length ? 200 : 404)
  if (releases.length) {
    assert.match(response.headers.get('cache-control'), /no-store/)
    assert.match(response.headers.get('content-type'), /^application\/json/)
    assert.equal(response.headers.get('set-cookie'), null)
    const { downloadUrl, ...doc } = await response.json()
    assert.deepEqual(doc, releases[0])
    assertTicket(releases[0], downloadUrl)
    assert.equal((await get(previewPath, 'HEAD')).status, 200)
    for (const method of ['GET', 'HEAD']) {
      for (const [path, release] of [
        [previewPath + '.apk', releases[0]],
        ...releases.map((item) => ['/api/android/' + item.versionName + '.apk', item]),
      ]) {
        const r = await get(path + '?path=other&url=https://example.invalid', method)
        assert.equal(r.status, 302)
        assertTicket(release, r.headers.get('location'))
        assert.match(r.headers.get('cache-control'), /no-store/)
        assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
        assert.equal(r.headers.get('set-cookie'), null)
      }
    }
  }
  assert.equal(remote, 0)
  console.log(
    'PASS Android release routing, anonymous state isolation and fresh signed redirects',
    releases.length,
  )
} finally {
  await app.close()
}
