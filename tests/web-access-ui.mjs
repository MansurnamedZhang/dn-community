// Browser regressions for keyboard access and the two H5 layout breakpoints.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

async function namedField(page, selector, name) {
  const options = { name, exact: true }
  const accessible = page.getByRole('textbox', options).or(page.getByRole('searchbox', options))
  const field = page.locator(selector).and(accessible)
  await field.waitFor()
  return field
}

async function resize(page, width) {
  await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 })
  await page.locator(width < 960 ? '.root .navigation' : '.web-desk .navigation').waitFor()
  await page.evaluate(() => document.fonts.ready)
}

async function checkSearch(page) {
  const input = await namedField(page, '.finder input', '搜索活动、话题、评论、橱窗或成员')
  assert.ok(
    await input.evaluate(
      (el) =>
        getComputedStyle(el).borderTopWidth === '0px' && el.clientWidth === el.parentElement.clientWidth,
    ),
    'The native search field should fill the styled search box without a second border',
  )
  const home = page.locator('.navigation .nav-item').first()
  await home.focus()
  await page.keyboard.press('Control+k')
  await page.locator('.finder .results').waitFor()
  assert.ok(await input.evaluate((node) => node === document.activeElement))
  await page.keyboard.type('OPC')
  await page.locator('.finder .hint').filter({ hasText: '没有匹配结果' }).waitFor()
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press(key)
      assert.ok(await page.locator('.finder :focus').count(), key + ' escaped search')
    }
    await page.keyboard.press('Enter')
    assert.ok(await page.locator('.finder .results').isVisible())
    assert.equal(await home.getAttribute('aria-current'), 'page')
  }
  await page.keyboard.press('Escape')
  await page.locator('.finder .results').waitFor({ state: 'hidden' })
  assert.ok(await home.evaluate((node) => node === document.activeElement))
  await input.click()
  await page.locator('.finder .results').waitFor()
  assert.equal(await input.inputValue(), '')
  await input.fill('手冲')
  await page.locator('.finder .hit').first().waitFor()
  await page.locator('.finder [aria-label="关闭搜索"]').click()
  await page.locator('.finder .results').waitFor({ state: 'hidden' })
  await page.keyboard.press('Tab')
  assert.ok(await input.evaluate((node) => node === document.activeElement))
  await page.keyboard.press('Tab')
  assert.equal(await page.locator('.finder :focus').count(), 0, 'closed search trapped Tab')
}

async function checkBadge(page, width) {
  await resize(page, width)
  const badge = page.locator('.navigation .red-dot')
  await badge.waitFor()
  const measurements = await badge.evaluate((node) => {
    const label = node.closest('.nav-item').querySelector('.nav-label')
    const range = document.createRange()
    range.selectNodeContents(label)
    // Keep the fixture unread count intact. Only vary the rendered text for geometry checks.
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    let text = walker.nextNode()
    while (text && !text.nodeValue.trim()) text = walker.nextNode()
    if (!text) throw Error('Missing unread count')
    const original = text.nodeValue
    try {
      return [original, '88', '99+'].map((value) => {
        text.nodeValue = value
        const a = node.getBoundingClientRect()
        const b = range.getBoundingClientRect()
        return {
          value,
          overlapX: Math.min(a.right, b.right) - Math.max(a.left, b.left),
          overlapY: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
          visible:
            a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight && b.width > 0,
          overflow: document.documentElement.scrollWidth - innerWidth,
        }
      })
    } finally {
      text.nodeValue = original
    }
  })
  assert.match(measurements[0].value.trim(), /^\d$/)
  for (const bounds of measurements) {
    assert.ok(
      bounds.visible && bounds.overflow <= 0 && (bounds.overlapX <= 0 || bounds.overlapY <= 0),
      width + ' badge ' + JSON.stringify(bounds),
    )
  }
}

async function checkAccountTabs(page, narrow) {
  const selector = '.profile .edit, .my-showcase, .web-links uni-button, .history-tabs .tab, .sign-out'
  const targets = page.locator('.account').locator(selector)
  const count = await targets.count()
  assert.equal(count, narrow ? 8 : 6)
  assert.ok(
    await targets.evaluateAll((nodes) =>
      nodes.every((n) => n.tabIndex === 0 && n.getAttribute('role') === 'button'),
    ),
  )
  await page.locator('.account .device-pair').focus()
  let reached = 0
  for (let i = 0; i < 35 && reached < count; i++) {
    await page.keyboard.press('Tab')
    if (await targets.nth(reached).evaluate((n) => n === document.activeElement)) reached++
  }
  assert.equal(reached, count, 'Tab skipped an account control')
  let previous = count - 2
  for (let i = 0; i < 35 && previous >= 0; i++) {
    await page.keyboard.press('Shift+Tab')
    if (await targets.nth(previous).evaluate((n) => n === document.activeElement)) previous--
  }
  assert.equal(previous, -1, 'Shift+Tab skipped an account control')
  await page.locator('.account .sign-out').press('Enter')
  await page.locator('.uni-modal__title').filter({ hasText: '退出当前账号' }).waitFor()
  await page.locator('.uni-modal__btn_default').click()
  await page.locator('.uni-modal').waitFor({ state: 'hidden' })
  await page.locator('.account .sign-out').waitFor()
}

async function checkResize(page) {
  const nav = (text) => page.locator('.navigation .nav-item').filter({ hasText: text }).click()
  for (const [tab, selector, label, query] of [
    ['小橱窗', '.listing-query input', '搜索橱窗', '手冲'],
    ['成员广场', '.member-desk .find input', '查找社区伙伴', '小栗'],
  ]) {
    await nav(tab)
    const field = await namedField(page, selector, label)
    await field.fill(query)
    for (const width of [959, 960]) {
      await resize(page, width)
      await field.waitFor()
      assert.equal(await field.inputValue(), query)
    }
    await nav('社区首页')
    await nav(tab)
    assert.equal(
      await field.inputValue(),
      tab === '小橱窗' ? query : '',
      'unexpected query after leaving ' + tab,
    )
  }

  await nav('我的空间')
  await page.locator('.account-setup').waitFor()
  await checkAccountTabs(page, false)
  const tabs = page.locator('.history-tabs .tab')
  for (const i of [1, 0, 2]) {
    await tabs.nth(i).press(i === 1 ? 'Space' : 'Enter')
    await page
      .locator('.history-tabs .tab.active[aria-pressed="true"]')
      .filter({
        hasText: ['我的报名', '我发起的', '我的帖子'][i],
      })
      .waitFor()
  }
  await page.locator('.account-setup').press('Space')
  const dialog = page.locator('.account-security-dialog[open]')
  const field = dialog.locator('input[name=username]')
  await field.fill('fixture_only')
  const original = await field.elementHandle()
  for (const width of [959, 960]) {
    await resize(page, width)
    assert.ok(await dialog.isVisible(), 'account dialog closed on resize')
    assert.ok(await original.evaluate((node) => node.isConnected && node === document.activeElement))
    assert.equal(await field.inputValue(), 'fixture_only')
    assert.equal(await tabs.last().getAttribute('aria-pressed'), 'true')
  }
  await original.dispose()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await resize(page, 959)
  await checkAccountTabs(page, true)
  for (const [text, target] of [
    ['成员广场', '.member-desk'],
    ['收藏夹', '.saved-desk'],
  ]) {
    await page.locator('.account .web-links uni-button').filter({ hasText: text }).press('Enter')
    await page.locator(target).waitFor()
    await page.locator('.return-account').press('Enter')
    await page.locator('.account').waitFor()
    assert.equal(await tabs.first().getAttribute('aria-pressed'), 'true')
  }
  await page.locator('.account .my-showcase').press('Space')
  await page.locator('.showcase-mine.current').waitFor()
  await nav('我的')
  await page.locator('.account .profile .edit').press('Enter')
  await page.locator('.editor .fields input').first().waitFor()
}

const site = await reviewSite()
let browser
try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const page = await browser.newPage({
    viewport: { width: 960, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block',
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(8000)
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket('**/*', (socket) =>
    new URL(socket.url()).host === new URL(site.origin).host ? socket.connectToServer() : socket.close(),
  )
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await namedField(page, '.gate-code input', '一次性邀请码')
  await namedField(page, '.gate-name input', '你的昵称')
  await page.locator('.login-mode').click()
  await page.locator('.web-code-mode').click()
  const code = await namedField(page, '.gate-code input', '12 位登录码')
  await code.fill(await site.issue())
  await page.locator('.gate-submit').click()
  await page.locator('.web-desk .navigation').waitFor()
  for (const width of [859, 860, 900, 959]) await checkBadge(page, width)
  console.log('PASS unread badge clears its label at 859, 860, 900 and 959px')
  for (const width of [1440, 1280, 1024, 960]) {
    await resize(page, width)
    await checkSearch(page)
  }
  console.log('PASS search focus containment, Escape and focus return at 960–1440px')
  await page.locator('.share-trigger:visible').first().click()
  await page.locator('.share-sheet').waitFor()
  await page.keyboard.press('Control+k')
  assert.equal(await page.locator('.finder .results').count(), 0)
  await page.keyboard.press('Escape')
  await page.locator('.share-sheet').waitFor({ state: 'hidden' })
  await checkResize(page)
  assert.deepEqual(errors, [])
  console.log('PASS native field names, account keyboard actions and 960/959 resize continuity')
} finally {
  await browser?.close()
  await site.close()
}
