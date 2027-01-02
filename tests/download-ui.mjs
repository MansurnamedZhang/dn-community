// Built Worker only. Inspect the local APK redirect without following it to the CDN.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import jsQR from 'jsqr'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { apkUrl, previewPath } from '../cloud/android-distribution.mjs'
import { readAndroidReleases } from '../scripts/android-catalog.mjs'
import { imageOriginForBuild } from '../src/lib/imageOrigin.ts'
import { runtimeSite } from './runtime.mjs'

const shots = process.env.DN_DOWNLOAD_SHOTS
const apk = previewPath + '.apk'
const images = imageOriginForBuild(process.env.DN_IMAGE_CDN_ORIGIN)
const origin = process.env.DN_WEB_ALIAS_ORIGIN || process.env.DN_WEB_ORIGIN
const canonical = origin + '/download'
const release =
  process.env.DN_ENABLE_IMAGE_COS === '1'
    ? readAndroidReleases(resolve(import.meta.dirname, '..'), process.env)[0]
    : undefined
const imageCos = {
  mode: 'live',
  cdnKey: randomBytes(16).toString('hex'),
  secretId: randomBytes(12).toString('hex'),
  secretKey: randomBytes(20).toString('hex'),
  bucket: 'synthetic-1000000000',
}
let remote = 0
let browser
const site = await runtimeSite({
  imageCos,
  outboundService() {
    remote++
    return new Response(null, { status: 500 })
  },
})

async function checkQr(page) {
  const qr = page.locator('img.qr')
  assert.ok(await qr.isVisible())
  assert.ok(await qr.evaluate((img) => img.complete && img.naturalWidth > 0))
  const src = await qr.getAttribute('src')
  assert.match(src, /^data:image\/png;base64,/)
  const png = Buffer.from(src.split(',')[1], 'base64')
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const code = jsQR(new Uint8ClampedArray(data), info.width, info.height)
  assert.equal(code?.data, canonical)
}

async function exercise(name, path, width, height) {
  const desktop = name === 'desktop'
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: !desktop,
    hasTouch: !desktop,
    javaScriptEnabled: name !== 'small',
    serviceWorkers: 'block',
    ...(!desktop && {
      userAgent: 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36',
    }),
  })
  page.setDefaultTimeout(10000)
  const unexpected = []
  const redirects = []
  const target = site.origin + apk
  page.on('download', () => unexpected.push('automatic download'))
  page.on('pageerror', (error) => unexpected.push(error.message))
  try {
    await page.addInitScript(() => {
      window.copiedLinks = []
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(text) {
            window.copiedLinks.push(text)
          },
        },
      })
    })
    await page.context().route('**/*', async (route, request) => {
      const url = new URL(request.url())
      if (url.href === target && request.method() === 'GET') {
        // Playwright can follow redirects without re-entering the route handler.
        const response = await route.fetch({ maxRedirects: 0 })
        redirects.push(response)
        return route.fulfill({ status: 204 })
      }
      if (url.origin !== site.origin || /^\/(?:api\/|login|$)|\.apk$/i.test(url.pathname)) {
        unexpected.push(url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    const response = await page.goto(site.origin + path, { waitUntil: 'networkidle' })
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-type'], /^text\/html/)
    assert.equal(page.url(), site.origin + path)
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), canonical)
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), canonical)
    assert.equal(await page.locator('.gate, #dn-launch').count(), 0)
    assert.ok(await page.locator('a[href="/"]').first().isVisible())
    const version = await page.locator('.version').innerText()
    assert.ok(version.includes(release.versionName), version)
    assert.ok(version.replace(/\s+/g, '').includes((release.size / 1e6).toFixed(2) + 'MB'), version)
    const button = page.locator(`a[href="${apk}"]`)
    assert.equal(await button.count(), 1)
    assert.match(await button.innerText(), /下载安卓版/)
    assert.ok(
      await button.evaluate((el, width) => {
        const { left, top, right, bottom } = el.getBoundingClientRect()
        return (
          innerWidth === width &&
          document.documentElement.scrollWidth <= width + 1 &&
          document.body.scrollWidth <= width + 1 &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          left >= 0 &&
          top >= 0 &&
          right <= width &&
          bottom <= innerHeight
        )
      }, width),
      name + ' page overflow or download button outside viewport',
    )
    if (desktop) await checkQr(page)
    if (shots) await page.screenshot({ path: join(shots, name + '.png') })
    if (name === 'small') {
      assert.ok(await page.locator('.copy').isHidden())
    } else {
      await page.locator('.copy').click()
      assert.deepEqual(await page.evaluate(() => window.copiedLinks), [canonical])
    }
    assert.deepEqual(unexpected, [])
    assert.equal(redirects.length, 0, 'APK requested before clicking')
    await Promise.all([page.waitForResponse(target), button.click()])
    assert.equal(redirects.length, 1)
    const redirect = redirects[0]
    assert.equal(redirect.status(), 302)
    assert.equal(redirect.headers()['set-cookie'], undefined)
    const location = redirect.headers().location
    const time = Number(new URL(location).searchParams.get('t')) * 1000
    assert.ok(Math.abs(Date.now() - time) < 60000)
    assert.ok(location === apkUrl(release, imageCos.cdnKey, time, images))
    assert.equal((await page.request.get(site.origin + '/api/state', { maxRedirects: 0 })).status(), 401)
    assert.deepEqual(unexpected, [])
    console.log('PASS anonymous download', path, width, height)
  } finally {
    await page.close()
  }
}

try {
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  if (!release) {
    for (const path of ['/download', '/download/']) {
      const response = await fetch(site.origin + path, { redirect: 'manual' })
      assert.equal(response.status, 404, path)
    }
    assert.equal((await fetch(site.origin + '/api/state', { redirect: 'manual' })).status, 401)
    console.log('PASS download routes unavailable without COS and a signed release')
  } else {
    assert.ok(origin, 'A download page requires a configured web origin')
    if (shots) await mkdir(shots, { recursive: true })
    browser = await chromium.launch({
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
      args: [
        '--no-proxy-server',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      ],
    })
    await exercise('small', '/download', 320, 568)
    await exercise('phone', '/download/', 390, 844)
    await exercise('desktop', '/download?from=fixture#share', 1366, 860)
  }
  assert.equal(remote, 0)
} finally {
  await browser?.close()
  await site.close()
}
