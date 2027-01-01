// Run after build:shared. The browser and temporary Worker use fictional local data only.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

const site = await reviewSite({ review: process.argv.includes('--review-local') })
const { origin, reviewer, host } = site
const errors = []
let browser

async function openPhone() {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('External request blocked')
    return route.abort()
  })
  await page.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (socket) => socket.close(),
  )
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  return page
}

async function login(page, user) {
  await page.locator('.gate .login-mode').click()
  await page.locator('.gate .web-code-mode').click()
  await page.locator('.gate-code input').fill(await site.issue(user))
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  await page.locator('.main-stream').waitFor()
}

const nav = (page, name) => page.locator('.nav-item').filter({ hasText: name }).tap()
const scrollAt = (page, y) => page.waitForFunction((top) => Math.abs(window.scrollY - top) <= 2, y)
async function capture(page, label) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => {})))
    await new Promise(requestAnimationFrame)
  })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label)
  await page.screenshot({ path: '.qa/mobile-navigation-' + label + '.png', animations: 'disabled' })
}

async function checkHome(page) {
  await page.locator('.home-install .guide-toggle').waitFor()
  await page.locator('.feature .poster[tabindex="0"] .event-title').first().waitFor()
  assert.equal(await page.locator('.feature .cover-picture').count(), 0)
  assert.deepEqual(await page.locator('.nav-label').allInnerTexts(), ['社区', '活动', '发布', '消息', '我的'])
  for (const width of [320, 390, 768, 860, 959]) {
    await page.setViewportSize({ width, height: 844 })
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    const clipped = await page.evaluate(() => {
      const controls = '.nav-item,.showcase-link,.tools .icon-button,.desktop-publish,.mode,.quick,.chip'
      return [document.documentElement, ...document.querySelectorAll(controls)]
        .filter(
          (el) =>
            el.clientWidth &&
            (el.scrollWidth > el.clientWidth + 1 ||
              (el !== document.documentElement &&
                innerWidth < 860 &&
                el.getBoundingClientRect().height < 44)),
        )
        .map((el) => el.className || el.tagName)
    })
    assert.deepEqual(clipped, [], width + 'px navigation and touch targets')
    if (width === 390) await capture(page, 'home')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.home-install .guide-close').tap()
  await page.locator('.home-install').waitFor({ state: 'detached' })
  await nav(page, '活动')
  await page.locator('.board .filter').filter({ hasText: '往期' }).tap()
  await page.locator('.showcase-link').tap()
  await page.locator('.listing-query input').fill('手冲壶')
  await page.locator('.listing-card').waitFor()
  await nav(page, '活动')
  assert.equal(await page.locator('.board .filter.current').innerText(), '往期')
  await page.locator('.showcase-link').tap()
  assert.equal(await page.locator('.listing-query input').inputValue(), '手冲壶')
  await nav(page, '社区')
  console.log('PASS mobile navigation at 320–959px, install hint dismissal, event and listing filters')
}

async function checkReading(page) {
  await page.locator('.main-stream .mode').filter({ hasText: '新鲜动态' }).tap()
  await page.locator('.stream .more').tap()
  const notes = page.locator('.stream .post.moment')
  await notes.nth(16).waitFor()
  const y = 980
  await page.evaluate((top) => window.scrollTo(0, top), y)
  await scrollAt(page, y)
  await nav(page, '消息')
  await page.locator('.inbox').waitFor()
  await scrollAt(page, 0)
  await nav(page, '社区')
  await notes.nth(16).waitFor()
  await scrollAt(page, y)
  assert.equal(await page.locator('.mode.active').innerText(), '新鲜动态')
  const toggle = page.locator('.tools .icon-button')
  const input = page.locator('.query input')
  await toggle.tap()
  await input.fill('本机搜索无匹配项')
  await page.locator('.search-results .empty').waitFor()
  await scrollAt(page, 0)
  await input.press('Escape')
  await scrollAt(page, y)
  await toggle.tap()
  await input.fill('客厅的灯光')
  await page.locator('.search-results .hit').tap()
  await page.locator('.detail').waitFor()
  await page.goBack()
  assert.equal(await input.inputValue(), '客厅的灯光')
  await toggle.tap()
  await notes.nth(16).waitFor()
  await scrollAt(page, y)
  await nav(page, '社区')
  await scrollAt(page, 0)
  console.log('PASS feed pagination and scroll, search cancel, result details and return, reselect to top')
}

async function checkChat(page) {
  await nav(page, '消息')
  const row = page.locator('.inbox .chat-row').filter({ hasText: host.state.me.name })
  await row.locator('.chat-unread').waitFor()
  await page.locator('.nav-item .red-dot').waitFor()
  await capture(page, 'inbox')
  await row.tap()
  const text = '收到，明天在共享客厅见。'
  await page.locator('.chat-compose textarea:visible').fill(text)
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url() === origin + '/api/action' &&
        ['send', 'sendContext'].includes(r.request().postDataJSON()?.op),
    ),
    page.locator('.chat-compose .chat-send:visible:not([disabled])').tap(),
  ])
  assert.equal(response.status(), 200)
  const sent = page.locator('.message.mine:not(.pending):not(.failed) .chat-bubble').filter({ hasText: text })
  await sent.waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await sent.waitFor()
  assert.equal(await sent.count(), 1)
  const { chat } = await site.action(host, 'chat', {
    op: 'list',
    kind: 'direct',
    targetId: reviewer.state.me.id,
  })
  assert.equal(chat.messages.filter((message) => message.body === text).length, 1)
  await capture(page, 'chat')
  await page.goto(origin)
  await page.locator('.main-stream').waitFor()
  assert.equal(await page.locator('.home-install').count(), 0)
  console.log('PASS inbox, direct message accepted once, persisted on reload and received by peer')
}

async function checkAccountSwitch(page) {
  await page.locator('.mode').filter({ hasText: '新鲜动态' }).tap()
  await page.evaluate(() => window.scrollTo(0, 640))
  await scrollAt(page, 640)
  await nav(page, '我的')
  await page.locator('.profile .identity').filter({ hasText: reviewer.state.me.name }).waitFor()
  await page.locator('.account .sign-out').tap()
  await page.locator('.uni-modal__btn_primary').tap()
  await page.locator('.gate').waitFor()
  assert.equal(await page.locator('.navigation').count(), 0)
  await login(page, host)
  await scrollAt(page, 0)
  assert.equal(await page.locator('.mode.active').innerText(), '新鲜动态')
  await nav(page, '我的')
  await page.locator('.profile .identity').filter({ hasText: host.state.me.name }).waitFor()
  await nav(page, '社区')
  await scrollAt(page, 0)
  console.log('PASS logout and a second account start with fresh feed state')
}

try {
  mkdirSync('.qa', { recursive: true })
  // One more than the first page so a remounted feed cannot pass by restoring only scrollY.
  for (let i = 1; i <= 17; i++)
    await site.action(host, 'create', { kind: 'note', category: '兴趣生活', body: '本机演练动态 ' + i })
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const page = await openPhone()
  await login(page, reviewer)
  await checkHome(page)
  await checkReading(page)
  await checkChat(page)
  await checkAccountSwitch(page)
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await site.close()
}
