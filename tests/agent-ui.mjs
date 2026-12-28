// Exercise the built H5 + Worker against an isolated local database and fresh Chrome contexts.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite()
const keysUrl = site.origin + '/api/agent/keys'
const defaults = ['events:read', 'events:create']
let browser
let stage = 'launch'
let errors = 0

async function register(mobile, code, name) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', () => errors++)
  page.on('console', (message) => {
    if (/dn_agent_|Content Security Policy/.test(message.text())) errors++
  })
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(code)
  await page.locator('.gate-name input').fill(name)
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  return page
}

async function checkWidth(page) {
  const width = page.viewportSize().width
  assert.ok(
    await page.evaluate((width) => {
      const elements = document.querySelectorAll(
        '.agent-access, .agent-access uni-button, .agent-access code, .agent-days',
      )
      return (
        elements.length > 0 &&
        document.documentElement.scrollWidth <= width &&
        [...elements].every((el) => {
          const rect = el.getBoundingClientRect()
          return rect.left >= -1 && rect.right <= width + 1 && el.scrollWidth <= el.clientWidth + 1
        })
      )
    }, width),
  )
}

async function action(page, selector, action) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === keysUrl && r.request().postDataJSON().action === action),
    page.locator(selector).click(),
  ])
  assert.equal(response.status(), 200)
  const data = await response.json()
  if (action !== 'create') assert.ok(!('token' in data) && !JSON.stringify(data).includes('dn_agent_'))
  return data
}

const account = (page) => page.locator('.nav-item').filter({ hasText: '我的' }).click()
const me = (token) =>
  fetch(site.origin + '/api/agent/v1/me', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
  })

async function checkSecret(page, visible = false) {
  assert.equal(await page.locator('.agent-token').count(), visible ? 1 : 0)
  assert.ok(
    await page.evaluate((visible) => {
      const surfaces = [location.href, JSON.stringify(localStorage), JSON.stringify(sessionStorage)]
      if (!visible) surfaces.push(document.body.innerHTML)
      return surfaces.every((value) => !value.includes('dn_agent_'))
    }, visible),
  )
}

async function exercise(page, layout, days) {
  stage = layout + ' defaults'
  const name = '社区活动助手'
  await account(page)
  assert.equal((await action(page, '.agent-open', 'list')).keys.length, 0)
  await page.locator('.agent-refresh:not([disabled])').waitFor()
  const selected = () =>
    page
      .locator('.agent-scope[aria-pressed="true"]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.scope))
  assert.equal(await page.locator('.agent-scope').count(), 6)
  assert.deepEqual(await selected(), defaults)
  assert.equal(await page.locator('.agent-days').inputValue(), '30')
  assert.equal(await page.locator('.agent-create[disabled]').count(), 1)
  await page.locator('.agent-name input').fill('🍀'.repeat(32))
  await page.locator('.agent-create:not([disabled])').waitFor()
  assert.equal(await page.locator('.agent-name input').inputValue(), '🍀'.repeat(32))
  await page.locator('.agent-name input').fill('A'.repeat(33))
  await page.locator('.agent-create[disabled]').waitFor()
  await page.locator('.agent-name input').fill(name)
  await page.locator('.agent-days').selectOption(String(days))
  await page.locator('.agent-scope[data-scope="events:rsvp"]').click()
  const expected = [...defaults, 'events:rsvp']
  assert.deepEqual(await selected(), expected)
  stage = layout + ' connection guide and layout'
  await page.locator('.agent-guide').click()
  const endpoints = await page.locator('.agent-endpoint code').allTextContents()
  assert.deepEqual(
    endpoints,
    ['/mcp', '/v1', '/v1/openapi.json'].map((path) => site.origin + '/api/agent' + path),
  )
  assert.ok(
    (await page.locator('.instructions').innerText()).includes('bearer_token_env_var = "DN_COMMUNITY_TOKEN"'),
  )
  await checkWidth(page)
  // Capture only the form, before any Agent credential exists.
  await page.locator('.agent-guide').click()
  await page.locator('.agent-access .button-hover').first().waitFor({ state: 'detached' })
  await checkSecret(page)
  await page.locator('.agent-access').screenshot({ path: '.qa/agent-ui-' + layout + '.png' })
  stage = layout + ' grant'
  const { keys, token } = await action(page, '.agent-create', 'create')
  assert.equal(keys.length, 1)
  assert.equal(keys[0].name, name)
  assert.deepEqual(keys[0].scopes, expected)
  assert.equal(keys[0].expiresAt - keys[0].createdAt, days * 86400000)
  assert.ok(token && (await page.locator('.agent-token').innerText()).trim() === token)
  await checkSecret(page, true)
  await checkWidth(page)
  assert.equal((await me(token)).status, 200)
  stage = layout + ' hide and refresh'
  await page.locator('.agent-hide').click()
  await checkSecret(page)
  const refreshed = await action(page, '.agent-refresh', 'list')
  assert.ok(refreshed.keys[0].lastUsedAt)
  await page.locator('.agent-refresh:not([disabled])').waitFor()
  assert.ok(!(await page.locator('.agent-key').innerText()).includes('暂无记录'))
  await checkSecret(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await account(page)
  await action(page, '.agent-open', 'list')
  await page.locator('.agent-key').filter({ hasText: name }).waitFor()
  await checkSecret(page)
  await checkWidth(page)
  stage = layout + ' revoke'
  await page.locator('.agent-revoke').click()
  const revoked = await action(page, '.uni-modal__btn_primary', 'revoke')
  assert.equal(revoked.keys.length, 0)
  await page.locator('.agent-key').waitFor({ state: 'detached' })
  assert.equal((await me(token)).status, 401)
  assert.equal(errors, 0)
  console.log(
    'PASS',
    layout,
    page.viewportSize().width,
    'px, grant, hide, refresh, revoke, GET /me 200 → 401',
  )
}

async function lostResponse(page) {
  stage = 'interrupted grant and reload'
  const name = '临时活动助手'
  await page.locator('.agent-name input').fill(name)
  let issued = false
  await page.route(
    keysUrl,
    async (route) => {
      if (route.request().postDataJSON()?.action !== 'create') return route.continue()
      const response = await route.fetch({ maxRedirects: 0 })
      issued = response.status() === 200
      await response.dispose()
      await route.abort('failed')
    },
    { times: 1 },
  )
  await page.locator('.agent-create').click()
  await page.locator('.agent-key .error').waitFor()
  assert.ok(issued)
  await checkSecret(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await account(page)
  const listing = await action(page, '.agent-open', 'list')
  assert.equal(listing.keys.length, 1)
  assert.equal(listing.issuedId, listing.keys[0].id)
  await page.locator('.agent-key .error').waitFor()
  await page.locator('.agent-name input').fill(name)
  await page.locator('.agent-create[disabled]').waitFor()
  await page.locator('.agent-revoke').click()
  await action(page, '.uni-modal__btn_primary', 'revoke')
  await page.locator('.agent-create:not([disabled])').waitFor()
  await checkSecret(page)
  assert.equal(errors, 0)
  console.log('PASS lost grant response, reload, duplicate prevention and scoped revocation')
}

try {
  assert.equal(new URL(site.origin).hostname, '127.0.0.1')
  mkdirSync('.qa', { recursive: true })
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  stage = 'desktop registration'
  const desktop = await register(false, site.code, '社区测试员')
  await exercise(desktop, 'desktop', 7)
  stage = 'mobile registration'
  await desktop.locator('.management').click()
  await desktop.getByText('生成邀请码', { exact: true }).click()
  const invite = (await desktop.locator('.invitation .code').innerText()).trim()
  const mobile = await register(true, invite, '在地伙伴')
  await exercise(mobile, 'mobile', 90)
  await lostResponse(mobile)
} catch (error) {
  // Playwright exceptions can include rendered DOM or filled values. Print only the test location.
  console.error('FAIL', stage, String(error.stack).match(/agent-ui\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
