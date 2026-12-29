// Exercise the built H5 + Worker against an isolated local database and fresh Chrome contexts.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite()
const keysUrl = site.origin + '/api/agent/keys'
const defaults = ['events:read', 'events:create']
let browser
let stage = 'launch'
let errors = 0

async function register(mobile, code, name, fault = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  // Keep a single handler through reloads, including the simulated lost response.
  await context.route('**/*', async (route) => {
    const request = route.request()
    if (new URL(request.url()).origin !== site.origin) return route.abort()
    if (fault.dropGrant && request.url() === keysUrl && request.postDataJSON()?.action === 'create') {
      fault.dropGrant = false
      const response = await route.fetch({ maxRedirects: 0 })
      fault.issued = response.status() === 200
      await response.dispose()
      return route.abort('failed')
    }
    return route.continue()
  })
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
  await page.locator('.policy-consent').click()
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

async function publishSamples(token) {
  stage = 'publish Agent gallery and two-photo event'
  const image = (name) =>
    'data:image/png;base64,' + readFileSync('src/static/art/' + name + '.png').toString('base64')
  const post = async (path, body) => {
    const response = await fetch(site.origin + '/api/agent/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const event = await post('v1/events', {
    title: '手冲咖啡体验',
    location: '创营咖啡角',
    startsAt: new Date(Date.now() + 86400000).toISOString(),
    images: [image('coffee'), image('lake')],
  })
  assert.equal(event.imageCount, 2)
  const note = await post('mcp', {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'create_post',
      arguments: { kind: 'note', body: '今天的工作台', images: [image('studio')] },
    },
  })
  assert.equal(note.result.structuredContent.imageCount, 1)
}

async function checkSamples(page) {
  stage = 'member sees first photo as event cover and MCP note image'
  const visibleImage = async (selector, title, art) => {
    const img = page
      .locator(selector)
      .filter({ hasText: title })
      .locator('img[src$="/static/art/' + art + '.png"]')
    await img.waitFor({ state: 'attached' })
    assert.ok(
      await img.evaluate(async (el) => {
        await el.decode()
        const display = getComputedStyle(el.parentElement.firstElementChild)
        return el.naturalWidth > 0 && display.backgroundImage.includes(el.src)
      }),
    )
  }
  await visibleImage('.poster', '手冲咖啡体验', 'coffee')
  await page.getByText('新鲜动态', { exact: true }).click()
  await visibleImage('.post', '今天的工作台', 'studio')
  console.log('PASS member page renders first Agent cover and MCP note image after grant revocation')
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
  assert.equal(await page.locator('.agent-scope').count(), 7)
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
  stage = layout + ' image permission and publishing destinations'
  const scope = (id) => page.locator(`.agent-scope[data-scope="${id}"]`)
  const images = scope('images:upload')
  const hint = page.locator('#agent-image-hint')
  assert.match(await hint.innerText(), /活动配图/)
  if (layout === 'desktop') await images.press('Space')
  else await images.click()
  assert.deepEqual(await selected(), [...defaults, 'images:upload'])
  await scope('posts:create').click()
  assert.match(await hint.innerText(), /活动、话题和动态配图/)
  await scope('events:create').click()
  assert.deepEqual(await selected(), ['events:read', 'posts:create', 'images:upload'])
  assert.match(await hint.innerText(), /话题和动态配图/)
  assert.doesNotMatch(await hint.innerText(), /活动封面/)
  await scope('comments:create').click()
  await scope('posts:create').click()
  assert.ok(await images.evaluate((node) => node.hasAttribute('disabled')))
  assert.match(await hint.innerText(), /先选择/)
  await images.press('Enter')
  assert.deepEqual(await selected(), ['events:read', 'comments:create'])
  await scope('comments:create').click()
  await scope('events:create').click()
  assert.deepEqual(await selected(), defaults)
  await page.locator('.agent-scope[data-scope="events:rsvp"]').click()
  const expected = [...defaults, 'events:rsvp']
  if (layout === 'desktop') {
    await scope('posts:create').click()
    await images.press('Enter')
    expected.push('posts:create', 'images:upload')
  }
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
  const guide = await page.locator('.image-guide').innerText()
  for (const part of ['create_event', 'create_post', 'images', '3 张', '1.5 MiB', 'data:image/png;base64,'])
    assert.ok(guide.includes(part))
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
  if (layout === 'desktop') await publishSamples(token)
  assert.deepEqual(await selected(), defaults)
  const refreshed = await action(page, '.agent-refresh', 'list')
  assert.ok(refreshed.keys[0].lastUsedAt)
  assert.deepEqual(refreshed.keys[0].scopes, expected)
  await page.locator('.agent-refresh:not([disabled])').waitFor()
  assert.ok(!(await page.locator('.agent-key').innerText()).includes('暂无记录'))
  await checkSecret(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await account(page)
  await action(page, '.agent-open', 'list')
  await page.locator('.agent-key').filter({ hasText: name }).waitFor()
  assert.equal(
    (await page.locator('.agent-key .granted-scopes').innerText()).includes('上传图片'),
    expected.includes('images:upload'),
  )
  assert.match(await page.locator('.agent-renew').innerText(), /换用新令牌.*撤销旧授权/)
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

async function lostResponse(page, fault) {
  stage = 'interrupted grant and reload'
  const name = '临时活动助手'
  await page.locator('.agent-name input').fill(name)
  fault.dropGrant = true
  await page.locator('.agent-create').click()
  await page.locator('.agent-key .error').waitFor()
  assert.ok(fault.issued)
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
  const fault = {}
  const mobile = await register(true, invite, '在地伙伴', fault)
  await checkSamples(mobile)
  await exercise(mobile, 'mobile', 90)
  await lostResponse(mobile, fault)
} catch (error) {
  // Playwright exceptions can include rendered DOM or filled values. Print only the test location.
  console.error('FAIL', stage, String(error.stack).match(/agent-ui\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
