// Run against the built shared H5 with a disposable local Worker and browser profile.
import assert from 'node:assert/strict'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const title = '本地测试 · 湖边读书会'
const js = /^\/assets\/pages-detail\.[^/]+\.js$/
const css = /^\/assets\/detail-[^/]+\.css$/
let site, browser, context
let stage = 'local setup'

function setApkAgent(page, online) {
  return page.addInitScript((online) => {
    Object.defineProperty(navigator, 'userAgent', {
      value: navigator.userAgent + ' DNCommunityAndroid/1.0.0-preview.9' + (online ? ' DNOnline/1' : ''),
    })
  }, online)
}

async function createTopic() {
  const page = await context.newPage()
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  const version = await page.locator('meta[name="dn-build"]').getAttribute('content')
  assert.match(version, /^[a-f0-9]{16}$/)
  const response = await context.request.get(site.origin + '/version.json', { maxRedirects: 0 })
  assert.equal(response.status(), 200)
  assert.equal((await response.json()).version, version)

  await page.locator('.gate-code input').fill(site.code)
  await page.locator('.gate-name input').fill('本地读书小组')
  await page.locator('.policy-consent').click()
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  await page.locator('.feed .compose').click()
  await page.locator('.headline input').fill(title)
  await page.locator('.body textarea').fill('周六下午一起读书。')
  await page.locator('.composer .publish').click()
  await page.locator('.detail .headline').filter({ hasText: title }).waitFor()
  const hash = new URL(page.url()).hash
  assert.match(hash, /^#\/pages\/detail\?id=.+/)
  await page.close()
  return { version, target: site.origin + '/?source=local' + hash + '&from=share' }
}

async function exercise({ version, target }, asset, state, stale = false, scenario = '') {
  stage = (asset === js ? 'JS' : 'CSS') + ' / ' + (scenario || state || 'automatic recovery')
  // A new tab isolates the per-tab reload guard while preserving the local login.
  const page = await context.newPage()
  if (scenario === 'online APK' || scenario === 'bundled APK') {
    await page.setViewportSize({ width: 320, height: 720 })
    await setApkAgent(page, scenario === 'online APK')
  }
  if (scenario === 'storage disabled') {
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage && key.startsWith('dn-recovered-build')) throw new Error('blocked')
        setItem.call(this, key, value)
      }
    })
  }
  if (scenario === 'alternating releases') {
    await page.addInitScript(() => {
      const count = Number(sessionStorage.getItem('test-visits')) + 1
      sessionStorage.setItem('test-visits', String(count))
      const now = Date.now
      Date.now = () => now() + 120_000 * count
    })
  }
  const autoReloads = scenario === 'alternating releases' ? 2 : state === 'update' && !scenario ? 1 : 0
  const oldVersion = (version[0] === '0' ? '1' : '0') + version.slice(1)
  let documents = 0
  let failures = 0
  let probes = 0
  let retrying = false
  await page.route(
    (url) => url.origin === site.origin,
    async (route, request) => {
      const { pathname } = new URL(request.url())
      if (scenario === 'bundled APK' && pathname === '/version.json') {
        probes++
        return route.abort()
      }
      if (request.resourceType() === 'document' && pathname === '/') {
        documents++
        if (documents > 2 + autoReloads) return route.abort()
        if (stale && !retrying && (documents === 1 || state === 'update')) {
          const response = await route.fetch({ maxRedirects: 0 })
          const body = (await response.text()).replace(/<meta\b[^>]*name=["']dn-build["'][^>]*>/i, (tag) =>
            tag.replace(version, oldVersion),
          )
          return route.fulfill({ response, body })
        }
      }
      if (!retrying && (documents === 1 || state === 'update') && asset.test(pathname)) {
        failures++
        if (state === 'offline') {
          await context.setOffline(true)
          return route.abort('internetdisconnected')
        }
        return route.fulfill({ status: 404, body: '' })
      }
      if (pathname === '/version.json' && failures && !retrying) {
        probes++
        assert.equal(request.headers().authorization, undefined)
        assert.equal(request.headers().referer, undefined)
        if (scenario === 'alternating releases' && documents === 2)
          return route.fulfill({ json: { version: '7777777777777777' } })
        if (scenario === 'malformed') return route.fulfill({ json: { version: 'invalid' } })
        if (scenario === 'timeout') {
          await new Promise((resolve) => setTimeout(resolve, 5400))
          return route.abort('timedout')
        }
        if (state === 'network') return route.abort('connectionfailed')
      }
      return route.continue()
    },
  )

  await page.goto(target, { waitUntil: 'commit' })
  if (state) {
    const error = page.locator('.page-load-error[data-state="' + state + '"]')
    await error.waitFor()
    await error.locator('.page-back').waitFor()
    await error.locator('.page-retry').waitFor()
    // Leave a window for an unintended second automatic reload before allowing the retry.
    await page.waitForTimeout(1000)
    assert.equal(documents, 1 + autoReloads)
    assert.equal(page.url(), target)
    assert.ok(await error.isVisible())
    if (scenario === 'online APK') {
      assert.equal(await error.locator('.page-retry').innerText(), '刷新页面')
      assert.equal(await page.locator('.web-update-notice').count(), 0)
    }
    if (state === 'update') assert.ok(failures >= 1 + autoReloads)
    retrying = true
    if (state === 'offline') await context.setOffline(false)
    await error.locator('.page-retry').click()
  }
  await page.locator('.detail .headline').filter({ hasText: title }).waitFor()
  // The desktop layout hides the share shortcut but still renders it for from=share.
  await page.locator('.detail .share-home').waitFor({ state: 'attached' })
  assert.equal(page.url(), target)
  assert.equal(documents, 2 + autoReloads)
  assert.ok(failures > 0)
  if (scenario === 'bundled APK') assert.equal(probes, 0)
  else if (state !== 'offline') assert.ok(probes > 0)
  assert.equal(await page.locator('.page-load-error, .uni-async-error, uni-async-error').count(), 0)
  await page.close()
  console.log('PASS', stage, { documents, failures, probes })
}

async function protectDraft({ target }, kind, onlineApp = false) {
  stage = 'unsent draft / ' + kind + (onlineApp ? ' / online APK' : '')
  const page = await context.newPage()
  if (onlineApp) await setApkAgent(page, true)
  if (kind === 'comment') await page.setViewportSize({ width: 360, height: 750 })
  let documents = 0
  await page.route(
    (url) => url.origin === site.origin,
    (route, request) => {
      const path = new URL(request.url()).pathname
      if (request.resourceType() === 'document') documents++
      if (path.includes('/pages-person.')) return route.fulfill({ status: 404, body: '' })
      if (path === '/version.json') return route.fulfill({ json: { version: '1234567890abcdef' } })
      return route.continue()
    },
  )
  const draft = '还没发送的内容'
  const adminTab = (hasText) => page.locator('.admin .tab').filter({ hasText }).click()
  const post = page.locator('.feed .post').filter({ hasText: title })
  const field = page.locator('.comment textarea, .post .inline input, .admin .editor textarea')
  if (kind === 'comment') {
    await page.goto(target)
    await field.fill(draft)
    await page.locator('.story .author').click()
  } else if (kind === 'collapsed') {
    await page.goto(site.origin)
    await post.locator('[aria-label="展开评论"]').click()
    await field.fill(draft)
    await post.locator('[aria-label="收起评论"]').click()
    await field.waitFor({ state: 'detached' })
    await post.locator('.author').click()
  } else {
    await page.goto(site.origin + '/#/pages/admin')
    await adminTab('社区公告')
    await field.fill(draft)
    await adminTab('成员管理')
    await field.waitFor({ state: 'detached' })
    await page.locator('.directory .member .profile').first().click()
  }
  await page.locator('.page-load-error[data-state="draft"]').waitFor()
  if (onlineApp) {
    await page.locator('.page-retry').filter({ hasText: '重新检查' }).click()
    assert.ok(await page.locator('.page-load-error[data-state="draft"]').isVisible())
    assert.equal(await page.locator('.web-update-notice').count(), 0)
  } else {
    page.once('dialog', (dialog) => dialog.dismiss())
    await page.locator('.page-retry').click()
  }
  await page.locator('.page-back').click()
  if (kind === 'announcement') await adminTab('社区公告')
  if (kind === 'collapsed') {
    await post.waitFor()
    if (!(await field.count())) await post.locator('[aria-label="展开评论"]').click()
  }
  await field.waitFor()
  assert.equal(await field.inputValue(), draft)
  assert.equal(documents, 1)
  await page.close()
  console.log('PASS', stage)
}

async function recoverAfterWrite({ target, version }) {
  stage = 'online APK / recheck after queued write'
  const page = await context.newPage()
  await setApkAgent(page, true)
  await page.setViewportSize({ width: 360, height: 750 })
  const pending = Promise.withResolvers()
  const isLike = (req) => req.url() === site.origin + '/api/action' && req.postDataJSON()?.type === 'like'
  const latest = (version[0] === '0' ? '1' : '0') + version.slice(1)
  let documents = 0
  let writes = 0
  let missing = false
  await page.route(
    (url) => url.origin === site.origin,
    async (route, req) => {
      const path = new URL(req.url()).pathname
      if (req.resourceType() === 'document') documents++
      if (isLike(req)) {
        writes++
        await pending.promise
      }
      if (documents === 1 && path.includes('/pages-person.')) {
        missing = true
        return route.fulfill({ status: 404, body: '' })
      }
      if (documents === 1 && missing && path === '/version.json')
        return route.fulfill({ json: { version: latest } })
      return route.continue()
    },
  )
  try {
    await page.goto(target)
    await Promise.all([
      page.waitForRequest(isLike),
      page.locator('.story .action').filter({ hasText: '点赞' }).click(),
    ])
    await page.locator('.story .author').click()
    const blocked = page.locator('.page-load-error[data-state="draft"] .page-retry')
    await blocked.filter({ hasText: '重新检查' }).click()
    assert.ok(await blocked.isVisible())
    const destination = page.url()
    const finished = page.waitForEvent('requestfinished', isLike)
    pending.resolve()
    await finished
    await blocked.click()
    const refresh = page.locator('.page-load-error[data-state="update"] .page-retry')
    await refresh.filter({ hasText: '刷新页面' }).waitFor()
    assert.equal(documents, 1)
    await refresh.click()
    await page.locator('.person .profile').waitFor()
    assert.equal(page.url(), destination)
    assert.equal(documents, 2)
    assert.equal(writes, 1)
  } finally {
    pending.resolve()
    await page.close()
  }
  console.log('PASS', stage)
}

async function backFromEntry({ target }) {
  stage = 'online APK / direct entry with no previous app page'
  const page = await context.newPage()
  await setApkAgent(page, true)
  // Give the tab a real preceding document outside the router.
  await page.goto(site.origin + '/version.json')
  let documents = 0
  await page.route(
    (url) => url.origin === site.origin,
    (route, req) => {
      if (req.resourceType() === 'document') documents++
      if (js.test(new URL(req.url()).pathname)) return route.fulfill({ status: 404, body: '' })
      return route.continue()
    },
  )
  await page.goto(target)
  await page.locator('.page-load-error[data-state="unavailable"]').waitFor()
  assert.ok(await page.evaluate(() => history.length > 1 && !history.state?.back))
  // An unsaved field outside the failed component must survive the fallback.
  await page.evaluate(() => {
    const draft = document.createElement('textarea')
    draft.id = 'entry-draft'
    draft.value = '保留草稿'
    document.body.appendChild(draft)
  })
  await page.locator('.page-retry').click()
  await page.locator('.page-load-error[data-state="draft"] .page-back').click()
  await page.locator('.feed .compose').waitFor()
  assert.equal(page.url(), target.split('#')[0] + '#/pages/index')
  assert.equal(documents, 1)
  assert.equal(await page.locator('#entry-draft').inputValue(), '保留草稿')
  await page.close()
  console.log('PASS', stage)
}

try {
  site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
  assert.equal(new URL(site.origin).hostname, '127.0.0.1')
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  context = await browser.newContext({ serviceWorkers: 'block' })
  context.setDefaultTimeout(10000)
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const fixture = await createTopic()
  await exercise(fixture, js, null, true)
  await exercise(fixture, css, null, true)
  await exercise(fixture, js, 'unavailable')
  await exercise(fixture, css, 'network')
  await exercise(fixture, js, 'offline')
  await exercise(fixture, js, 'update', true)
  await exercise(fixture, js, 'update', true, 'online APK')
  await exercise(fixture, js, 'unavailable', true, 'bundled APK')
  for (const kind of ['comment', 'collapsed', 'announcement']) await protectDraft(fixture, kind)
  await protectDraft(fixture, 'comment', true)
  await recoverAfterWrite(fixture)
  await backFromEntry(fixture)
  await exercise(fixture, js, 'update', true, 'storage disabled')
  await exercise(fixture, js, 'update', true, 'alternating releases')
  await exercise(fixture, js, 'unavailable', true, 'malformed')
  await exercise(fixture, css, 'network', true, 'timeout')
} catch (error) {
  // Playwright call logs may include temporary credentials or page contents.
  console.error(
    'FAIL',
    stage,
    error.name,
    String(error.stack).match(/page-recovery-ui\.mjs:\d+:\d+/)?.[0] || '',
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  await site?.close()
}
