import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readAndroidReleases, validateReleases } from '../scripts/android-catalog.mjs'
import { previewSigner } from '../scripts/android-version.mjs'
import { androidResponse, apkPath, apkUrl, releasePayload } from '../cloud/android-distribution.mjs'

const sample = {
  packageName: 'org.example.yinglijian',
  versionCode: 10004,
  versionName: '1.0.0-preview.4',
  size: 8192,
  sha256: 'a'.repeat(64),
  notes: '测试\n更新',
  signature: randomBytes(384).toString('base64'),
}
const previous = { ...sample, versionCode: 10003, versionName: '1.0.0-preview.3', sha256: 'b'.repeat(64) }
const cdnKey = randomBytes(16).toString('hex')
const secret = JSON.stringify({ mode: 'live', cdnKey })
const cache = { 'Cache-Control': 'private, no-store' }
function get(tail, method = 'GET', config = secret, releases = [sample, previous]) {
  const url = new URL('/api/android/' + tail, 'https://example.invalid')
  return androidResponse(new Request(url, { method }), url.pathname, config, releases, cache)
}

test('Android release canonical bytes and fixed Tencent CDN path', () => {
  assert.equal(
    releasePayload(sample),
    'org.example.yinglijian\n10004\n1.0.0-preview.4\n8192\n' + sample.sha256 + '\n测试\n更新',
  )
  const path = '/dn-v1/android/preview/' + sample.sha256 + '/DN-Yinglijian-1.0.0-preview.4.apk'
  assert.equal(apkPath(sample), path)
  const sign = createHash('md5')
    .update(cdnKey + path + '1800000000')
    .digest('hex')
  assert.equal(
    apkUrl(sample, cdnKey, 1800000000000),
    'https://images.example.invalid' + path + '?sign=' + sign + '&t=1800000000',
  )
  for (const delta of [
    { versionName: '../other.apk' },
    { packageName: 'other' },
    { size: -1 },
    { size: 96 * 1024 ** 2 + 1 },
    { sha256: 'a/b' },
    { notes: '\r' },
    { versionCode: 0.1 },
  ])
    assert.throws(() => apkPath({ ...sample, ...delta }))
})

test('Public Android downloads never sign user input, expose configuration or accept writes', async () => {
  const result = get('preview?path=/dn-v1/private.bin&url=https://example.org', 'GET', secret, [
    { ...sample, extra: cdnKey },
  ])
  assert.equal(result.status, 200)
  assert.equal(result.headers.get('cache-control'), cache['Cache-Control'])
  const { downloadUrl, ...publicFields } = await result.json()
  assert.deepEqual(publicFields, sample)
  assert.equal(new URL(downloadUrl).pathname, apkPath(sample))
  assert.equal(new URL(downloadUrl).origin, 'https://images.example.invalid')
  for (const [suffix, item] of [
    ['preview.apk', sample],
    ['1.0.0-preview.3.apk', previous],
  ]) {
    const redirect = get(suffix + '?url=https://example.org', 'HEAD')
    assert.equal(redirect.status, 302)
    assert.equal(new URL(redirect.headers.get('location')).pathname, apkPath(item))
    assert.equal(redirect.headers.get('cache-control'), cache['Cache-Control'])
    assert.equal(redirect.body, null)
  }
  assert.equal(get('preview', 'HEAD').body, null)
  assert.equal(get('preview', 'POST').status, 405)
  assert.equal(get('other.apk').status, 404)
  assert.equal(get('preview', 'GET', secret, []).status, 404)
  assert.equal(get('preview.apk', 'GET', '{}').status, 503)
  assert.equal(get('preview', 'GET', secret, [{ ...sample, signature: '' }]).status, 503)
})

test('Android builds are inert without a catalog and explicitly select one app and CDN', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dn-test-catalog-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.deepEqual(readAndroidReleases(root, {}), [])
  const env = {
    DN_ANDROID_APPLICATION_ID: sample.packageName,
    DN_IMAGE_CDN_ORIGIN: 'https://cdn.example.invalid',
  }
  const dir = join(root, '.private/android')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'releases.json'), '{}')
  assert.throws(() => readAndroidReleases(root, {}))
  assert.throws(() => readAndroidReleases(root, env))
  writeFileSync(join(dir, 'releases.json'), JSON.stringify({ cdnOrigin: 'https://another.example.invalid' }))
  assert.throws(() => readAndroidReleases(root, env), /CDN mismatch/)
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const releases = [sample, previous].map((release) => ({
    ...release,
    signature: sign('sha256', Buffer.from(releasePayload(release)), privateKey).toString('base64'),
  }))
  assert.deepEqual(validateReleases(releases, sample.packageName, publicKey), releases)
  assert.throws(() => validateReleases(releases, 'org.example.other', publicKey))
  assert.equal(
    new URL(apkUrl(sample, cdnKey, Date.now(), env.DN_IMAGE_CDN_ORIGIN)).origin,
    env.DN_IMAGE_CDN_ORIGIN,
  )
  assert.throws(() => apkUrl(sample, cdnKey, Date.now(), 'http://cdn.example.invalid'))
  const [latest, old] = releases
  for (const list of [
    [old, latest],
    [latest, latest],
    [{ ...latest, unknown: true }],
    [{ ...latest, notes: 'changed' }],
    [{ ...latest, signature: latest.signature.replace(/=+$/, '') }],
    [{ ...latest, signature: 'bad' }],
  ]) {
    assert.throws(() => validateReleases(list, sample.packageName, publicKey))
  }
  assert.equal(previewSigner({}), '')
  assert.equal(previewSigner({ DN_ANDROID_CERT_SHA256: 'AB'.repeat(32) }), 'ab'.repeat(32))
  assert.throws(() => previewSigner({ DN_ANDROID_CERT_SHA256: '' }))
  assert.throws(() => previewSigner({ DN_ANDROID_CERT_SHA256: 'invalid' }))
})
