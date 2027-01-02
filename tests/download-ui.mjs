// Built Worker only. Inspect the local APK redirect without following it to the CDN.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import jsQR from 'jsqr'
import { chromium } from 'playwright-core'
import sharp from 'sharp'
import { apkUrl } from '../cloud/android-distribution.mjs'
import { readAndroidReleases } from '../scripts/android-catalog.mjs'
import { imageOriginForBuild } from '../src/lib/imageOrigin.ts'
import { runtimeSite } from './runtime.mjs'

const shots = process.env.DN_DOWNLOAD_SHOTS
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

async function checkGuide(page, brand) {
  assert.equal(await page.locator('#guide li').count(), 3)
  const guide = await page.locator('#guide').innerText()
  assert.match(guide, /可信浏览器或文件管理器/)
  assert.match(guide, /风险提示，请停止安装/)
  assert.match(guide, /撤销安装权限/)
  const select = page.locator('#brand')
  if (brand) {
    assert.equal(await select.inputValue(), brand)
    await select.selectOption('oppo')
    assert.match(await page.locator('#brand-hint').innerText(), /仅允许本次/)
    await select.selectOption('xiaomi')
    assert.match(await page.locator('#brand-hint').innerText(), /下载管理/)
    await page.locator('a[href="#update"]').click()
  } else {
    assert.ok(await select.isHidden())
    await page.locator('#update summary').click()
  }
  const update = await page.locator('#update[open]').innerText()
  assert.match(update, /检查更新.*无需先卸载/)
  assert.match(update, /网页版本.*刷新页面.*无需重新安装/)
  await page.locator('#verify summary').click()
  for (const [id, value] of Object.entries({
    'apk-version': release.versionName,
    'apk-package': release.packageName,
    'apk-sha256': release.sha256,
  })) {
    const field = page.locator('#' + id)
    const copy = page.locator(`[data-copy="${id}"]`)
    assert.ok(await field.isVisible())
    assert.equal(await field.innerText(), value)
    if (brand) {
      await copy.click()
      assert.equal(await page.evaluate(() => window.copied), value)
    } else assert.ok(await copy.isHidden())
  }
  if (brand) {
    await page.evaluate(() => (window.denyCopy = true))
    await page.locator('[data-copy="apk-sha256"]').click()
    assert.equal(await page.evaluate(() => window.getSelection().toString()), release.sha256)
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
}

async function exercise(name, path, width, height, suffix = '', brand = 'android') {
  const desktop = name === 'desktop'
  const ios = name === 'ios'
  const wechat = name === 'wechat'
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: !desktop,
    hasTouch: !desktop,
    javaScriptEnabled: Boolean(brand),
    serviceWorkers: 'block',
    ...(!desktop && {
      userAgent:
        ios || name === 'legacy-ios'
          ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 MicroMessenger/8.0'
          : 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36 ' + suffix,
    }),
  })
  page.setDefaultTimeout(10000)
  const unexpected = []
  const redirects = []
  const apk = '/api/android/' + release.versionName + '.apk'
  const target = site.origin + apk
  page.on('download', () => unexpected.push('automatic download'))
  page.on('pageerror', (error) => unexpected.push(error.message))
  try {
    // Do not touch the host clipboard, even when testing the success path.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async writeText(value) {
            if (window.denyCopy) throw new Error('Clipboard blocked')
            window.copied = value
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
    if (!brand) {
      assert.equal(await page.locator('[data-copy]:visible').count(), 0)
      const hint = page.locator('#browser-hint')
      assert.ok(await hint.isVisible())
      assert.match(await hint.innerText(), /微信.*浏览器.*iPhone.*网页版/)
      assert.equal(await hint.locator('a').getAttribute('href'), '/')
      if (name === 'legacy-ios' || name === 'legacy-wechat') {
        assert.equal(redirects.length, 0)
        assert.deepEqual(unexpected, [])
        console.log('PASS no-JS guidance', name)
        return
      }
    }
    const button = page.locator(`a[href="${apk}"]`)
    assert.equal(await button.count(), 1)
    assert.equal(await button.isVisible(), !ios && !wechat)
    const primary = page.locator('.intro .install:visible')
    assert.equal(await primary.count(), 1)
    assert.ok(
      await primary.evaluate((el, width) => {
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
      name + ' page overflow or primary action outside viewport',
    )
    if (desktop) await checkQr(page)
    if (shots) await page.screenshot({ path: join(shots, name + '.png') })
    assert.deepEqual(unexpected, [])
    assert.equal(redirects.length, 0, 'APK requested before clicking')
    if (ios) {
      assert.equal(await primary.getAttribute('href'), '/')
      assert.ok(await page.locator('#ios[open] p').isVisible())
      assert.ok(await page.locator('#guide').isHidden())
      assert.match(await page.locator('.browser-hint').innerText(), /iPhone.*网页版/)
      console.log('PASS iOS in WeChat', width, height)
      return
    }
    const version = await page.locator('.version').innerText()
    assert.ok(version.includes(release.versionName), version)
    const size =
      release.size < 1e6 ? Math.ceil(release.size / 1000) + 'KB' : (release.size / 1e6).toFixed(2) + 'MB'
    assert.ok(version.replace(/\s+/g, '').includes(size), version)
    if (brand) {
      const share = page.locator('[data-copy="address"]:visible')
      await share.click()
      assert.equal(await page.evaluate(() => window.copied), canonical)
      await page.evaluate(() => (window.denyCopy = true))
      await share.click()
      assert.equal(await page.locator('.fallback:visible').innerText(), canonical)
      await page.evaluate(() => (window.denyCopy = false))
    }
    await checkGuide(page, brand)
    assert.equal(redirects.length, 0, 'APK requested by installation guide')
    assert.deepEqual(unexpected, [])
    if (wechat) {
      assert.match(await page.locator('.browser-hint').innerText(), /在浏览器打开/)
      assert.match(await primary.innerText(), /手动复制/)
      console.log('PASS Android in WeChat', width, height)
      return
    }
    assert.match(await button.innerText(), /下载安卓版/)
    await Promise.all([page.waitForResponse(target), button.click()])
    assert.equal(await page.locator('.progress').isVisible(), Boolean(brand))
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
    await exercise('small', '/download', 320, 568, '', null)
    await exercise('legacy-ios', '/download', 375, 667, '', null)
    await exercise('legacy-wechat', '/download', 360, 640, 'MicroMessenger/8.0', null)
    await exercise('narrow', '/download', 320, 568, 'HeyTapBrowser/40.1', 'oppo')
    await exercise('phone', '/download/', 390, 844, 'Redmi Note 13', 'xiaomi')
    await exercise('wechat', '/download?source=chat#info', 360, 640, 'MicroMessenger/8.0')
    await exercise('ios', '/download', 375, 667)
    await exercise('desktop', '/download?from=fixture#share', 1366, 860)
  }
  assert.equal(remote, 0)
} finally {
  await browser?.close()
  await site.close()
}
