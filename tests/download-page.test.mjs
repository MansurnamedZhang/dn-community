import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import jsQR from 'jsqr'
import { writeDownloadPage } from '../scripts/download-page.mjs'

const config = {
  DN_ENABLE_IMAGE_COS: '1',
  DN_WEB_ORIGIN: 'https://web.example.invalid',
  DN_IMAGE_CDN_ORIGIN: 'https://media.example.invalid',
}
const release = {
  packageName: 'org.example.test',
  versionCode: 101,
  versionName: '1.1.0-preview.6',
  size: 5323021,
  sha256: randomBytes(32).toString('hex'),
  notes: 'Synthetic release note, must stay out of page HTML',
  signature: randomBytes(384).toString('base64'),
}
async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'dn-download-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}

test('Download page requires a release and enabled storage, rejects untrusted link inputs', async (t) => {
  const root = await directory(t)
  await writeDownloadPage(root, undefined, config)
  await writeDownloadPage(root, release, { ...config, DN_ENABLE_IMAGE_COS: '0' })
  for (const value of ['', 'https://web.example.invalid/path', 'https://web.example.invalid?other']) {
    await assert.rejects(writeDownloadPage(root, release, { ...config, DN_WEB_ORIGIN: value }))
  }
  for (const field of ['versionName', 'packageName', 'sha256']) {
    await assert.rejects(writeDownloadPage(root, { ...release, [field]: '<script>' }, config))
  }
  assert.deepEqual(await readdir(root), [])
})

test('Download page includes APK verification fields and shares only the configured public URL', async (t) => {
  const root = await directory(t)
  for (const [alias, size, label] of [
    ['', release.size, '5.32 MB'],
    ['https://alt.example.invalid', 532001, '533 KB'],
    ['', 1000000, '1.00 MB'],
  ]) {
    await writeDownloadPage(root, { ...release, size }, { ...config, DN_WEB_ALIAS_ORIGIN: alias })
    const html = await readFile(join(root, 'download.html'), 'utf8')
    const origin = alias || config.DN_WEB_ORIGIN
    const url = origin + '/download'
    assert.ok(html.includes('rel="canonical" href="' + url + '"'))
    assert.ok(html.includes('property="og:url" content="' + url + '"'))
    assert.ok(html.includes('property="og:image" content="' + origin + '/assets/download-lake-960-'))
    // An open tab must keep downloading the APK described by its displayed checksum.
    assert.ok(html.includes('href="/api/android/' + release.versionName + '.apk"'))
    assert.ok(!html.includes('/api/android/preview.apk'))
    assert.ok(html.includes('<span>' + label + '</span>'))
    assert.ok(html.includes('<code id="apk-version">' + release.versionName + '</code>'))
    assert.ok(html.includes('<code id="apk-package">' + release.packageName + '</code>'))
    assert.ok(html.includes('<code id="apk-sha256">' + release.sha256 + '</code>'))
    for (const value of [release.notes, release.signature, config.DN_IMAGE_CDN_ORIGIN, '?sign=', '{{']) {
      assert.ok(!html.includes(value))
    }
    const qr = html.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)[1]
    const { data, info } = await sharp(Buffer.from(qr, 'base64'))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    assert.equal(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data, url)
    const images = await readdir(join(root, 'assets'))
    assert.equal(images.length, 2)
    for (const name of images) {
      const width = Number(name.split('-')[2])
      assert.ok(html.includes('/assets/' + name))
      // Avoid holding an input file open across the second build on Windows.
      const bytes = await readFile(join(root, 'assets', name))
      assert.equal((await sharp(bytes).metadata()).width, width)
    }
  }
})
