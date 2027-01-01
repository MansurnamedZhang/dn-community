// Run after build:shared. reviewSite creates disposable local accounts and two upcoming activities.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

const site = await reviewSite()
let browser
try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  const errors = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === site.origin || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue()
      : route.abort()
  })
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (socket) => socket.close(),
  )
  await page.goto(site.origin)
  await page.locator('.gate .web-code-mode').click()
  await page.locator('.gate-code input').fill(await site.issue())
  await page.locator('.gate-submit').click()
  await page.locator('.main-stream .post').first().waitFor()
  await page.locator('.nav-item').filter({ hasText: '活动' }).press('Enter')
  const board = page.locator('.board')
  const launch = board.locator('.launch')
  const toggle = board.locator('.calendar-toggle')
  const day = board.locator('.cell[tabindex="0"]')
  const press = (key) => page.keyboard.press(key)
  const tabTo = async (selector, key = 'Tab') => {
    await press(key)
    const focused = await page.evaluate(() => document.activeElement?.className)
    assert.equal(
      await board.locator(selector + ':focus').count(),
      1,
      key + ' → ' + selector + ', got ' + focused,
    )
  }

  await launch.focus()
  await press('Shift+Tab')
  await tabTo('.launch')
  await tabTo('.arrow.previous')
  await tabTo('.arrow.next')
  await tabTo('.day.today')
  const today = Number(await day.getAttribute('data-day'))
  assert.ok(today > 0)
  for (const [key, offset] of [
    ['ArrowDown', 7],
    ['ArrowLeft', 6],
    ['ArrowUp', -1],
    ['ArrowRight', 0],
  ]) {
    await press(key)
    assert.equal(await day.count(), 1)
    assert.equal(Number(await board.locator('.chosen:focus').getAttribute('data-day')), today + offset)
  }
  await press('Enter')
  assert.equal(await day.getAttribute('aria-pressed'), 'false')
  await tabTo('.calendar-toggle')
  await press('Space')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  assert.equal(await day.count(), 1)
  await tabTo('.day.today', 'Shift+Tab')
  await press('ArrowRight')
  assert.equal(Number(await board.locator('.chosen:focus').getAttribute('data-day')), today + 1)
  await tabTo('.calendar-toggle')
  await press('Enter')
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
  await tabTo('.filter')
  await press('Space')
  await tabTo('.filter')
  await press('Enter')
  assert.equal(await board.locator('.filter.current').innerText(), '我参与的')
  await tabTo('.filter', 'Shift+Tab')
  await press('Enter')
  assert.equal(await board.locator('.event-main').count(), 2)
  await tabTo('.filter')
  await tabTo('.filter')
  await tabTo('.event-main')
  await tabTo('.event-share .share-trigger')
  await press('Space')
  await page.locator('.share-sheet').waitFor()
  assert.equal(await page.locator('.detail').count(), 0, 'Sharing opened the event')
  await press('Escape')
  await page.locator('.share-sheet').waitFor({ state: 'hidden' })
  await board.locator('.event-main').first().press('Enter')
  await page.locator('.detail').waitFor()
  await page.goBack()
  await launch.press('Space')
  await page.locator('.event-start').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS shared mobile keyboard navigation, calendar, filters, share, event details and composer')
} finally {
  await browser?.close()
  await site.close()
}
