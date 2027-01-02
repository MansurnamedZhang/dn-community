// Built shared H5 on an isolated local Worker. No installed app or real credentials required.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { versionName } from '../scripts/android-version.mjs'
import { reviewSite } from '../scripts/review-local.mjs'

const shots = process.env.DN_LAUNCH_SHOTS
const chrome = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36'
let browser, site

async function capture(page, name) {
  if (!shots) return
  // Capture the compositor frame without waiting on intentionally blocked CSS,
  // document.fonts.ready or animations (which would reveal the retry link).
  const session = await page.context().newCDPSession(page)
  try {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(shots, name + '.png'), Buffer.from(data, 'base64'))
  } finally {
    await session.detach()
  }
}

async function checkLaunch(page) {
  const launch = page.locator('#dn-launch')
  await launch.waitFor()
  // A blocking stylesheet in <head> can leave the DOM measurable but the screen blank.
  await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0)
  for (const part of [launch.locator('svg').first(), launch.getByText(/营\s*里\s*见/).first()]) {
    await part.waitFor()
    assert.ok(
      await part.evaluate((node) => {
        const { left, top, right, bottom } = node.getBoundingClientRect()
        return (
          node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
          left >= -1 &&
          top >= -1 &&
          right <= innerWidth + 1 &&
          bottom <= innerHeight + 1
        )
      }),
      'launch artwork and name must be visible inside the viewport',
    )
  }
  assert.ok(
    await launch.evaluate((node) =>
      [document.documentElement, document.body, node].every(
        (el) => el.scrollWidth <= innerWidth + 1 && el.scrollHeight <= innerHeight + 1,
      ),
    ),
    'launch screen overflow',
  )
  assert.equal(await page.locator('.gate').count(), 0)
}

async function checkRetry(page) {
  const retry = page.locator('#dn-launch a[href]')
  const delay = await retry.evaluate((link) => {
    if (link.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return 0
    const animation = document
      .getAnimations()
      .find((item) => item.effect.target.contains(link) && item.effect.getTiming().delay === 12000)
    if (!animation) return null
    // Exercise the real CSS end state without sleeping for 12 seconds.
    animation.finish()
    return animation.effect.getTiming().delay
  })
  assert.equal(delay, 12000, 'recovery should be hidden for the first 12 seconds')
  await retry.waitFor()
  assert.ok(await retry.evaluate((link) => link.checkVisibility({ opacityProperty: true })))
  await capture(page, 'retry')
  return retry
}

async function exercise(mode, viewport) {
  const { origin } = site
  const desktop = mode === 'desktop'
  const standalone = mode === 'standalone'
  const apk = mode === 'apk'
  let failing = mode === 'retry'
  const page = await browser.newPage({
    viewport,
    isMobile: !desktop,
    hasTouch: !desktop,
    ...(!desktop && { userAgent: chrome + (apk ? ' DNCommunityAndroid/' + versionName : '') }),
    serviceWorkers: 'block',
  })
  const release = Promise.withResolvers()
  let scripts = 0
  let errors = 0
  page.setDefaultTimeout(10000)
  page.on('pageerror', () => errors++)
  try {
    if (standalone) {
      await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }))
    }
    await page.routeWebSocket(
      (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
      (socket) => socket.close(),
    )
    await page.route('**/*', async (route, request) => {
      const url = new URL(request.url())
      if (url.origin !== origin) return route.abort()
      const script = request.resourceType() === 'script' || /\.m?js$/.test(url.pathname)
      if (script) scripts++
      if (failing && script && !url.pathname.startsWith('/assets/dn-retry-'))
        return route.abort('connectionfailed')
      if (!failing && (script || request.resourceType() === 'stylesheet' || url.pathname.endsWith('.css'))) {
        await release.promise
      }
      return route.continue()
    })
    const target = origin + (failing ? '/?source=bookmark#/pages/index?from=retry' : '/')
    await page.goto(target, { waitUntil: failing ? 'load' : 'commit' })
    await checkLaunch(page)
    assert.ok(scripts > 0, 'expected an intercepted entry script')
    if (failing) {
      const retry = await checkRetry(page)
      assert.equal(await retry.innerText(), '重新加载')
      failing = false
      release.resolve()
      await Promise.all([page.waitForEvent('domcontentloaded'), retry.click()])
      assert.equal(page.url(), target)
    } else {
      await capture(page, mode)
      // Start observing before releasing the network so even a fast local load is covered.
      const handoff = await page.locator('#dn-launch').evaluateHandle((launch) => {
        const result = { ready: false }
        const observer = new MutationObserver(() => {
          if (launch.isConnected) return
          observer.disconnect()
          const gate = document.querySelector('.gate')
          result.ready = Boolean(
            gate?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
            gate.innerText.trim(),
          )
        })
        observer.observe(document.body, { subtree: true, childList: true })
        return result
      })
      release.resolve()
      await page.locator('#dn-launch').waitFor({ state: 'detached' })
      assert.ok((await handoff.jsonValue()).ready, 'launch screen removed before the gate rendered')
    }
    await page.locator('.gate .gate-submit').waitFor()
    await page.locator('#dn-launch').waitFor({ state: 'detached' })
    if (!apk && !standalone) await page.locator('.gate .login-mode').click()
    await page.locator('.gate .web-username').waitFor()
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    assert.equal(errors, 0)
  } finally {
    release.resolve()
    await page.close()
  }
  console.log('PASS launch', mode, viewport.width, viewport.height)
}

async function checkReturningMember(viewport) {
  const page = await browser.newPage({ viewport, isMobile: true, userAgent: chrome, serviceWorkers: 'block' })
  page.setDefaultTimeout(12000)
  const session = Promise.withResolvers()
  try {
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
    )
    await page.goto(site.origin)
    await page.locator('.web-code-mode').click()
    await page.locator('.gate-code input').fill(await site.issue())
    await page.locator('.gate-submit').click()
    await page.locator('.sync-state.live').waitFor()
    await page.route('**/api/state*', async (route) => {
      await session.promise
      await route.continue()
    })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.gate-sync').waitFor({ state: 'attached' })
    await page.locator('#dn-launch').waitFor()
    assert.equal(await page.locator('.gate-sync').isVisible(), false)
    session.resolve()
    await page.locator('.sync-state.live').waitFor()
    await page.locator('#dn-launch').waitFor({ state: 'detached' })
    assert.equal(await page.locator('#app[inert]').count(), 0)
    await page.route('**/api/state*', (route) => route.abort('connectionfailed'))
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.gate-offline').waitFor()
    await page.locator('#dn-launch').waitFor({ state: 'detached' })
  } finally {
    session.resolve()
    await page.close()
  }
  console.log('PASS launch pending, signed-in, offline')
}

try {
  if (shots) await mkdir(shots, { recursive: true })
  site = await reviewSite({ review: process.argv.includes('--review-local') })
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const phone = { width: 390, height: 844 }
  await exercise('mobile', phone)
  await exercise('standalone', { width: 320, height: 568 })
  await exercise('apk', { width: 360, height: 649 })
  await exercise('desktop', { width: 1366, height: 860 })
  await exercise('retry', phone)
  await checkReturningMember(phone)
} finally {
  await browser?.close()
  await site?.close()
}
