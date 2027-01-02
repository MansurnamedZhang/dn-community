// Shared H5, a disposable Worker and fictional members. No OS installation or live site.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

let browser, site, current, previous
let stage = 'local setup'

function resume(page) {
  return page.evaluate(() => {
    for (const state of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
      Object.defineProperty(document, 'hidden', { configurable: true, value: state === 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    }
    delete document.visibilityState
    delete document.hidden
  })
}

function online(page) {
  return page.evaluate(() => window.dispatchEvent(new Event('online')))
}

async function fits(page, selector) {
  const clipped = await page.locator(selector).evaluateAll((nodes) =>
    [document.documentElement, ...nodes].some((node) => {
      const { left, right } = node.getBoundingClientRect()
      return left < -1 || right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 1
    }),
  )
  assert.equal(clipped, false, selector)
}

async function exercise(mode) {
  stage = mode + ' / sign in'
  const desktop = mode === 'desktop'
  const standalone = mode === 'standalone'
  const onlineApp = mode === 'online APK'
  const apk = onlineApp || mode === 'apk' || mode === 'bundled APK'
  const versionName = mode === 'apk' ? '1.0' : '1.0.0-preview.9'
  const stale = desktop || onlineApp
  const { origin } = site
  const probe = origin + '/version.json'
  const context = await browser.newContext({
    viewport: desktop ? { width: 1366, height: 860 } : { width: 320, height: 720 },
    isMobile: !desktop,
    hasTouch: !desktop,
    serviceWorkers: 'allow',
    ...(apk && {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14) Chrome/129 Mobile DNCommunityAndroid/' +
        versionName +
        (onlineApp ? ' DNOnline/1' : ''),
    }),
  })
  context.setDefaultTimeout(10000)
  await context.addCookies([{ name: 'probe_test', value: 'local', url: origin }])
  const page = await context.newPage()
  const version = page.locator('.web-version')
  const notice = page.locator('.web-update-notice')
  const apply = notice.locator('.web-update-apply')
  const later = notice.locator('.web-update-later')
  const check = () => page.locator('.web-update-check').click()
  const account = () => page.locator('.navigation .nav-item').filter({ hasText: '我的' }).click()
  const nextProbe = (action) => Promise.all([page.waitForResponse(probe), action()])
  let documents = 0
  let errors = 0
  let probes = 0
  let reply = stale ? 'previous' : 'current'
  const stalled = Promise.withResolvers()
  page.on('pageerror', () => errors++)
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents++
    if (new URL(request.url()).pathname === '/version.json') probes++
  })
  await context.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (socket) => socket.close(),
  )
  await context.route('**/*', async (route, request) => {
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/version.json') {
      const headers = await request.allHeaders()
      if (url.href !== probe || headers.authorization || headers.cookie || headers.referer) errors++
      if (reply === 'previous') return route.fulfill({ json: { version: previous } })
      if (reply === 'invalid') return route.fulfill({ json: { version: 'invalid' } })
      if (reply === 'server') return route.fulfill({ status: 503, json: { version: previous } })
      if (reply === 'delayed') await stalled.promise
      if (reply === 'timeout') {
        await stalled.promise
        return route.abort('timedout')
      }
    }
    return route.continue()
  })
  await page.addInitScript(
    ({ standalone, stale, previous }) => {
      // Keep the document, WebSocket and service worker on the real loopback origin.
      // Change only the first shell's marker, before the deferred entry module runs.
      if (stale && window === top && location.protocol === 'http:' && !sessionStorage.getItem('test-shell')) {
        const observer = new MutationObserver(markPrevious)
        function markPrevious() {
          const marker = document.querySelector('meta[name="dn-build"]')
          if (!marker) return
          marker.content = previous
          sessionStorage.setItem('test-shell', '1')
          observer.disconnect()
        }
        observer.observe(document, { childList: true, subtree: true })
        markPrevious()
      }
      if (standalone) Object.defineProperty(navigator, 'standalone', { value: true })
      // Playwright routing disables the HTTP cache. Inspect the application's own request options too.
      const send = window.fetch
      window.probeOptions = []
      window.fetch = (input, init) => {
        if (
          new URL(input instanceof Request ? input.url : input, location.href).pathname === '/version.json'
        ) {
          const { cache, credentials, redirect, referrerPolicy } = new Request(input, init)
          window.probeOptions.push([cache, credentials, redirect, referrerPolicy])
        }
        return send(input, init)
      }
    },
    { standalone, stale, previous },
  )
  const verifyOptions = async () => {
    const options = await page.evaluate(() => window.probeOptions)
    assert.ok(options.length)
    for (const values of options) assert.deepEqual(values, ['no-store', 'omit', 'error', 'no-referrer'])
  }
  try {
    const open = () => page.goto(origin + '/?source=local#/pages/index?from=desktop')
    if (apk && !onlineApp) await open()
    else await nextProbe(open)
    if (standalone) await page.locator('.added-label').filter({ hasText: '已从桌面打开' }).waitFor()
    await page.locator('.web-code-mode').click()
    await page.locator('.gate-code input').fill(await site.issue())
    await page.locator('.gate-submit').click()
    await page.locator('.sync-state.live').waitFor()
    await account()
    await page.locator('.account .my-showcase').waitFor()
    if (apk) {
      stage = mode + ' / native update isolation'
      assert.equal(await page.locator('.install-guide').count(), 0)
      assert.equal(
        await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
        0,
      )
      if (mode !== 'apk') {
        const card = page.locator('.account .apk-version')
        assert.equal(await card.locator('.version-id').innerText(), versionName)
        await page.evaluate(() => {
          const { port1, port2 } = new MessageChannel()
          window.updateMessages = []
          port1.onmessage = (event) => window.updateMessages.push(event.data)
          window.dispatchEvent(new MessageEvent('message', { data: 'dn-update-port', ports: [port2] }))
        })
        const before = probes
        const native = card.locator('.apk-update-check')
        assert.equal((await native.innerText()).trim(), onlineApp ? '检查应用更新' : '检查更新')
        await native.tap()
        await page.waitForFunction(() => window.updateMessages.length)
        assert.deepEqual(await page.evaluate(() => window.updateMessages), ['check'])
        assert.equal(probes, before)
        await fits(page, '.apk-version,.apk-update-check')
      }
    }
    if (apk && !onlineApp) {
      stage = mode + ' / APK exclusion'
      await resume(page)
      await online(page)
      await page.waitForTimeout(500)
      assert.equal(probes, 0)
      assert.equal(await page.locator('.web-version,.web-update-check,.web-update-notice').count(), 0)
      assert.equal(errors, 0)
      return
    }

    stage = mode + ' / current build'
    const build = stale ? previous : current
    await version.filter({ hasText: build.slice(0, 8) }).waitFor()
    await nextProbe(check)
    await version.filter({ hasText: '最新' }).waitFor()
    assert.equal(
      (await page.locator('.web-update-check').innerText()).trim(),
      onlineApp ? '检查网页更新' : '检查更新',
    )
    await fits(page, '.web-version,.web-update-check')
    assert.equal(await notice.isVisible(), false)
    assert.equal(documents, 1)

    if (!apk) {
      stage = mode + ' / active service worker'
      await page.waitForFunction(
        async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated',
      )
    }
    if (stale) {
      stage = mode + ' / foreground check'
      reply = 'current'
      await nextProbe(() => resume(page))
      await apply.waitFor()
      await later.waitFor()
      if (onlineApp) {
        assert.match(await notice.innerText(), /无需重装应用/)
        assert.equal(await apply.innerText(), '刷新页面')
        assert.deepEqual(await page.evaluate(() => window.updateMessages), ['check'])
      }
      await fits(page, '.web-update-notice,.web-update-apply,.web-update-later')
      await later.click()
      await notice.waitFor({ state: 'hidden' })
      await nextProbe(() => online(page))
      await page.waitForTimeout(250)
      assert.equal(await notice.isVisible(), false)
      stage = mode + ' / manual rediscovery and withdrawn release'
      await nextProbe(check)
      await apply.waitFor()
      reply = 'previous'
      await nextProbe(() => apply.click())
      await notice.waitFor({ state: 'hidden' })
      await version.filter({ hasText: '最新' }).waitFor()
      assert.equal(documents, 1)

      stage = mode + ' / background and resume during recheck'
      reply = 'current'
      await nextProbe(check)
      await apply.waitFor()
      reply = 'delayed'
      await Promise.all([page.waitForRequest(probe), apply.click()])
      await apply.filter({ hasText: '检查中' }).waitFor()
      await resume(page)
      await nextProbe(() => stalled.resolve())
      await apply.filter({ hasText: onlineApp ? '刷新页面' : '立即更新' }).waitFor()
      assert.equal(await notice.isVisible(), true)
      await verifyOptions()
      assert.equal(documents, 1)

      stage = mode + ' / confirmed single reload'
      reply = 'current'
      const target = page.url()
      assert.match(target, /\?source=local#\/pages\/index\?from=desktop$/)
      const probesBeforeApply = probes
      await Promise.all([page.waitForEvent('domcontentloaded'), nextProbe(() => apply.click())])
      await page.locator('.sync-state.live').waitFor()
      await account()
      await version.filter({ hasText: current.slice(0, 8) }).waitFor()
      await page.waitForTimeout(1000)
      assert.equal(documents, 2)
      assert.ok(probes >= probesBeforeApply + 2, 'recheck before reload and probe on startup')
      assert.equal(page.url(), target)
      assert.equal(await notice.isVisible(), false)
      assert.equal(
        await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL),
        onlineApp ? undefined : origin + '/sw.js',
      )
      await verifyOptions()
    } else {
      for (const failure of ['invalid', 'server', 'timeout']) {
        stage = 'standalone / ' + failure
        reply = failure
        if (failure === 'timeout') {
          const start = Date.now()
          await check()
          await version.filter({ hasText: /重试/ }).waitFor({ timeout: 7500 })
          assert.ok(Date.now() - start >= 4500)
          stalled.resolve()
        } else await nextProbe(check)
        await version.filter({ hasText: /重试/ }).waitFor()
        assert.equal(await notice.isVisible(), false)
        reply = 'current'
        await nextProbe(check)
        await version.filter({ hasText: '最新' }).waitFor()
      }
      await verifyOptions()
      assert.equal(documents, 1)
    }
    if (standalone || onlineApp) {
      stage = mode + ' / online recovery with unsent comment'
      const before = documents
      await nextProbe(() => page.goto(origin + '/?source=detail#/pages/detail?id=' + site.freeId))
      const draft = '尚未发送的活动提问'
      const field = page.locator('.comment textarea')
      await field.fill(draft)
      reply = 'previous'
      await nextProbe(() => online(page))
      await apply.waitFor()
      await later.waitFor()
      await fits(page, '.web-update-notice,.web-update-apply,.web-update-later')
      await apply.tap()
      await page.waitForTimeout(1000)
      await notice.locator('.update-warning').filter({ hasText: '未保存' }).waitFor()
      assert.equal(documents, before + 1)
      assert.equal(await field.inputValue(), draft)
      await verifyOptions()
    }
    assert.equal(errors, 0)
  } finally {
    stalled.resolve()
    await context.close()
  }
}

try {
  site = await reviewSite({ review: process.argv.includes('--review-local') })
  assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const response = await fetch(site.origin + '/version.json', { redirect: 'error' })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  current = (await response.json()).version
  assert.match(current, /^[a-f0-9]{16}$/)
  previous = (current[0] === '0' ? '1' : '0') + current.slice(1)
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  for (const mode of ['desktop', 'standalone', 'apk', 'bundled APK', 'online APK']) {
    await exercise(mode)
    console.log('PASS web update', mode)
  }
} catch (error) {
  // Keep temporary codes, request data and Playwright call logs out of diagnostics.
  console.error('FAIL', stage, error.name, String(error.stack).match(/web-update-ui\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  await browser?.close()
  await site?.close()
}
