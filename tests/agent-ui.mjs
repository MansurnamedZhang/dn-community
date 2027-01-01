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
  // Use a private clipboard for this context. Never touch the developer's system clipboard.
  await context.addInitScript(() => {
    let content = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          content = text
        },
        readText: async () => content,
      },
    })
  })
  await context.route('**/*', async (route) => {
    const request = route.request()
    if (new URL(request.url()).origin !== site.origin) return route.abort()
    if (fault.limitRotation && request.url() === keysUrl && request.postDataJSON()?.action === 'rotate') {
      fault.limitRotation = false
      return route.fulfill({ status: 429, json: { error: '请稍后重试' } })
    }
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
  if (mobile) await page.locator('.gate .join-mode').click()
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
  if (action !== 'create' && action !== 'rotate')
    assert.ok(!('token' in data) && !JSON.stringify(data).includes('dn_agent_'))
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
      surfaces.push(document.body.innerHTML)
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
  await page
    .locator('.feature .poster[tabindex="0"] .event-title')
    .filter({ hasText: '手冲咖啡体验' })
    .waitFor()
  await page.locator('.nav-item').filter({ hasText: '活动' }).click()
  await visibleImage('.board .event', '手冲咖啡体验', 'coffee')
  await page.locator('.nav-item').filter({ hasText: '社区' }).click()
  await page.getByText('新鲜动态', { exact: true }).click()
  await visibleImage('.post', '今天的工作台', 'studio')
  console.log('PASS member page renders first Agent cover and MCP note image after grant revocation')
}

async function exercise(page, layout, days) {
  stage = layout + ' defaults'
  const name = '社区活动助手'
  await account(page)
  assert.equal((await action(page, '.agent-open', 'list')).keys.length, 0)
  await page.locator('.agent-new:not([disabled])').click()
  const selected = () =>
    page
      .locator('.agent-scope[aria-pressed="true"]')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.scope))
  assert.equal(await page.locator('.agent-scope').count(), 8)
  assert.deepEqual(await selected(), ['events:read', 'posts:read'])
  assert.equal(await page.locator('.agent-days[aria-pressed="true"]').getAttribute('data-days'), '30')
  await page.locator('.preset').nth(1).click()
  assert.deepEqual(await selected(), defaults)
  assert.equal(await page.locator('.agent-create[disabled]').count(), 1)
  await page.locator('.agent-name input').fill('🍀'.repeat(32))
  await page.locator('.agent-create:not([disabled])').waitFor()
  assert.equal(await page.locator('.agent-name input').inputValue(), '🍀'.repeat(32))
  await page.locator('.agent-name input').fill('A'.repeat(33))
  await page.locator('.agent-create[disabled]').waitFor()
  await page.locator('.agent-name input').fill(name)
  await page.locator(`.agent-days[data-days="${days}"]`).click()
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
  stage = layout + ' responsive grant form'
  await checkWidth(page)
  await page.locator('.agent-access .button-hover').first().waitFor({ state: 'detached' })
  await checkSecret(page)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: '.qa/agent-ui-' + layout + '.png', fullPage: true })
  stage = layout + ' grant'
  const { keys, token } = await action(page, '.agent-create', 'create')
  assert.equal(keys.length, 1)
  assert.equal(keys[0].name, name)
  assert.deepEqual(keys[0].scopes, expected)
  assert.equal(keys[0].expiresAt - keys[0].createdAt, days * 86400000)
  assert.ok(token && !(await page.locator('.agent-token').innerText()).includes(token))
  await page.locator('.agent-copy').click()
  await page.locator('.agent-copy').filter({ hasText: '已复制' }).waitFor()
  assert.ok(await page.evaluate(async (token) => (await navigator.clipboard.readText()) === token, token))
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await checkSecret(page, true)
  await checkWidth(page)
  assert.equal((await me(token)).status, 200)
  stage = layout + ' hide and refresh'
  await page.locator('.agent-hide').click()
  await checkSecret(page)
  if (layout === 'desktop') await publishSamples(token)
  const refreshed = await action(page, '.agent-refresh', 'list')
  assert.ok(refreshed.keys[0].lastUsedAt)
  assert.deepEqual(refreshed.keys[0].scopes, expected)
  await page.locator('.agent-refresh:not([disabled])').waitFor()
  assert.ok(!(await page.locator('.agent-key').innerText()).includes('暂无记录'))
  await checkSecret(page)
  stage = layout + ' reload and reconnect'
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.agent-key').filter({ hasText: name }).waitFor()
  assert.equal(
    (await page.locator('.agent-key .granted-scopes').innerText()).includes('上传图片'),
    expected.includes('images:upload'),
  )
  await checkSecret(page)
  await checkWidth(page)
  await page.screenshot({ path: '.qa/agent-list-' + layout + '.png', fullPage: true })
  stage = layout + ' guide'
  await page.locator('.agent-guide').click()
  const endpoints = await page.locator('.agent-endpoint .address').allTextContents()
  assert.deepEqual(
    endpoints,
    ['/mcp', '/v1', '/v1/openapi.json'].map((path) => site.origin + '/api/agent' + path),
  )
  const instructions = await page.locator('.instructions').innerText()
  for (const part of [
    'bearer_token_env_var = "DN_COMMUNITY_TOKEN"',
    'edit_post',
    'version',
    'create_event',
    'create_post',
    'images',
    '3 张',
    '1.5 MiB',
    'data:image/png;base64,',
  ])
    assert.ok(instructions.includes(part))
  await checkWidth(page)
  await page.locator('.agent-list').click()
  stage = layout + ' permission changes'
  await page.locator('.agent-edit').click()
  await scope('events:rsvp').click()
  await page.locator('.agent-preview').click()
  const reduced = await action(page, '.agent-create', 'update')
  assert.ok(reduced.keys[0].previewOnly && !reduced.keys[0].scopes.includes('events:rsvp'))
  // The live tool must honor a preview-only change immediately, even with the old token.
  const sample = {
    title: '预览限制验证',
    location: '测试场地',
    startsAt: new Date(Date.now() + 86400000).toISOString(),
  }
  const tryEvent = (body) =>
    fetch(site.origin + '/api/agent/v1/events', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    })
  const preview = await tryEvent({ ...sample, dryRun: true })
  assert.equal(preview.status, 200)
  assert.equal((await preview.json()).dryRun, true)
  assert.equal((await tryEvent(sample)).status, 403)

  assert.equal((await me(token)).status, 200)
  await action(page, '.agent-pause', 'pause')
  assert.equal((await me(token)).status, 401)
  await page.locator('.agent-resume').click()
  await action(page, '.uni-modal__btn_primary', 'resume')
  assert.equal((await me(token)).status, 200)
  await page.locator('.agent-edit').click()
  await scope('posts:edit').click()
  assert.ok((await selected()).includes('posts:read'))
  await scope('posts:read').click()
  assert.ok(!(await selected()).includes('posts:edit'))
  await scope('posts:edit').click()
  await page.locator('.agent-live').click()
  await page.locator('.agent-access .button-hover').first().waitFor({ state: 'detached' })
  await page.evaluate(() => window.scrollTo(0, 0))
  await checkSecret(page)
  await checkWidth(page)
  await page.getByText('已恢复', { exact: true }).waitFor({ state: 'hidden' })
  if (layout === 'mobile') {
    const prior = page.viewportSize()
    await page.setViewportSize({ width: 320, height: 675 })
    await checkWidth(page)
    await page.setViewportSize(prior)
  }
  await page.screenshot({ path: '.qa/agent-edit-' + layout + '.png', fullPage: true })
  await page.locator('.agent-create').click()
  await page.locator('.uni-modal__btn_default').click()
  assert.equal((await me(token)).status, 200)
  await page.locator('.agent-create').click()
  const replacement = await action(page, '.uni-modal__btn_primary', 'rotate')
  await checkSecret(page, true)
  assert.ok(replacement.keys[0].scopes.includes('posts:edit') && !replacement.keys[0].previewOnly)
  assert.equal((await me(token)).status, 401)
  assert.equal((await me(replacement.token)).status, 200)
  stage = layout + ' clipboard unavailable'
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error('blocked')
    }
  })
  await page.locator('.agent-copy').click()
  await page.locator('.agent-manual').waitFor()
  await checkSecret(page, true)
  let manual = false
  page.once('dialog', async (dialog) => {
    manual = dialog.type() === 'prompt' && dialog.defaultValue() === replacement.token
    await dialog.accept(dialog.defaultValue())
  })
  await page.locator('.agent-manual').click()
  await page.locator('.agent-manual').waitFor({ state: 'detached' })
  assert.ok(manual)
  await checkSecret(page, true)
  await page.locator('.agent-hide').click()
  await page.locator('.agent-history').click()
  await page.locator('.log-item').first().waitFor()
  const log = await page.locator('.log-action').allTextContents()
  assert.deepEqual(log.slice(0, 4), ['换发令牌', '恢复授权', '暂停授权', '调整授权'])
  await checkSecret(page)
  await page.locator('.agent-list').click()
  stage = layout + ' revoke'
  await page.locator('.agent-revoke').click()
  const revoked = await action(page, '.uni-modal__btn_primary', 'revoke')
  assert.equal(revoked.keys.length, 0)
  await page.locator('.agent-key').waitFor({ state: 'detached' })
  assert.equal((await me(token)).status, 401)
  assert.equal((await me(replacement.token)).status, 401)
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
  await page.locator('.agent-new').click()
  await page.locator('.agent-name input').fill(name)
  fault.dropGrant = true
  await page.locator('.agent-create').click()
  await page.locator('.agent-key .error').waitFor()
  assert.ok(fault.issued)
  await checkSecret(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.agent-key .error').waitFor()
  const listing = await action(page, '.agent-refresh', 'list')
  assert.equal(listing.keys.length, 1)
  assert.equal(listing.issuedId, listing.keys[0].id)
  await page.locator('.agent-key .error').waitFor()
  await page.locator('.agent-new[disabled]').waitFor()
  stage = 'lost grant plus rate-limited rotation'
  fault.limitRotation = true
  await page.locator('.agent-rotate').click()
  await page.locator('.agent-create').click()
  await page.locator('.uni-modal__btn_primary').click()
  await page.locator('.summary .error').waitFor()
  assert.ok(!fault.limitRotation)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('.agent-key .error').waitFor()
  await page.locator('.agent-new[disabled]').waitFor()
  await page.locator('.agent-revoke').click()
  await action(page, '.uni-modal__btn_primary', 'revoke')
  await page.locator('.agent-new:not([disabled])').waitFor()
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
  await desktop.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await desktop.locator('.sync-state.live').waitFor()
  await account(desktop)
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
