// Run against the local H5 build with a fresh in-memory community.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

mkdirSync('.qa', { recursive: true })
const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const errors = []
let browser

async function home(mobile, scenario) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 930 },
    isMobile: mobile,
    hasTouch: mobile,
    timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin + '/') || /^(blob|data):/.test(url)) return route.continue()
    errors.push('external request ' + url.slice(0, 70))
    return route.abort()
  })
  const page = await context.newPage()
  if (scenario) {
    // A fixed Beijing noon makes the exact end and midnight boundaries deterministic.
    const midnight = Date.parse('2027-01-01T00:00:00+08:00')
    const hour = (n) => midnight + n * 3600000
    await page.clock.setFixedTime(hour(12))
    await page.route(
      (url) => url.origin === origin && /^\/api\/(login|state)$/.test(url.pathname),
      async (route) => {
        const response = await route.fetch({ maxRedirects: 0 })
        const json = await response.json()
        const state = json.state
        const base = state.entries.find((e) => e.kind === 'event' && e.authorId !== state.me.id)
        const event = (title, start, end, extra = {}) => ({
          ...base,
          title,
          id: 'test-' + start,
          attendees: [],
          startsAt: hour(start),
          deadline: hour(start),
          program: {
            endsAt: hour(end),
            template: '自由活动',
            blocks: [],
            rules: { mode: 'direct', roles: [], questions: [] },
          },
          ...extra,
        })
        state.entries = [
          ...state.entries.filter((e) => e.kind !== 'event'),
          event('零点结束', -4, 0),
          event('刚好结束', 9, 12, { attendees: [state.me.id] }),
          event('取消活动', 13, 14, { cancelled: true }),
        ]
        if (scenario === 'mixed') {
          state.entries.push(
            event('跨年进行中', -2, 14),
            event('下午活动', 15, 18, { admission: { mine: { status: 'waiting', needsReconfirm: true } } }),
          )
        }
        if (scenario === 'next-month') state.entries.push(event('二月活动', 31 * 24 + 9, 31 * 24 + 12))
        await route.fulfill({ response, json })
      },
    )
  }
  page.setDefaultTimeout(5500)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401) errors.push(r.status() + ' ' + r.url().split('?')[0])
  })
  await page.goto(origin)
  await page.getByText('社区话题', { exact: true }).first().waitFor()
  return page
}

const shot = (page, name) => page.screenshot({ path: `.qa/calendar-${name}.png` })
const today = new Date(Date.now() + 8 * 3600000)
const year = today.getUTCFullYear()
const month = today.getUTCMonth()
const date = (months, day) => new Date(Date.UTC(year, month + months, day))
const week = (offset) =>
  Array.from({ length: 7 }, (_, i) => date(0, today.getUTCDate() + offset * 7 + i).getUTCDate())
const numbers = async (days) => (await days.allTextContents()).map((s) => Number(s.match(/\d+/)?.[0]))
const lake = '西湖落日骑行计划'

async function checkSmallDetail() {
  const page = await home(true)
  try {
    await page.setViewportSize({ width: 320, height: 716 })
    await page.locator('.nav-item').filter({ hasText: '活动' }).tap()
    await page.locator('.board .event').filter({ hasText: lake }).tap()
    await page.locator('.detail .schedule .join').waitFor()
    for (const [selector, width, height] of [
      ['.story .tools uni-button', 44, 40],
      ['.copy-location', 44, 40],
      ['.schedule .join', 120, 44],
    ]) {
      const box = await page.locator(selector).first().boundingBox()
      assert.ok(box && box.width >= width && box.height >= height, 'small touch area ' + selector)
    }
    const issues = await page.evaluate(() => {
      const nodes = [
        ...document.querySelectorAll('.schedule .hint, .schedule .tag, .actions uni-button, .copy-location'),
      ]
      return nodes
        .filter((e) => {
          const box = e.getBoundingClientRect()
          return (
            box.width &&
            (parseFloat(getComputedStyle(e).fontSize) < 12 || box.left < -1 || box.right > innerWidth + 1)
          )
        })
        .map((e) => e.className)
    })
    assert.deepEqual(issues, [], 'small detail type and bounds')
    await shot(page, 'detail-320')
  } finally {
    await page.context().close()
  }
}

// The active slot changes before uni-swiper and the calendar's height transition finish.
async function settledGrid(calendar) {
  await calendar.evaluate(async (root) => {
    const swiper = root.querySelector('.calendar-swiper')
    let previous
    let stable = 0
    const deadline = performance.now() + 3000
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame)
      const box = swiper.querySelector('.day').closest('.date-grid').getBoundingClientRect()
      const view = swiper.getBoundingClientRect()
      const frame = [box.left, box.top, box.width, box.height, view.height].join()
      const moving = root.getAnimations({ subtree: true }).some((a) => a.playState === 'running')
      const aligned = Math.abs(box.left - view.left) < 1 && Math.abs(box.height - view.height) < 1
      const pressed = root.querySelector('.button-hover, .tap:active')
      stable = aligned && !moving && !pressed && frame === previous ? stable + 1 : 0
      if (stable >= 3) return
      previous = frame
    }
    throw new Error('Calendar did not settle in the swiper: ' + previous)
  })
  return calendar.locator('.date-grid:has(.day)')
}

async function checkLayout(calendar, offset, selected) {
  const grid = await settledGrid(calendar)
  const { labels, cells } = await grid.evaluate((el) => {
    const view = el.closest('.calendar-swiper').getBoundingClientRect()
    const headers = el.closest('.calendar').querySelectorAll('.weekday-row .weekday')
    const center = (box) => box.left + box.width / 2
    return {
      labels: Array.from(headers, (h) => h.textContent.trim()),
      cells: Array.from(el.querySelectorAll('.cell'), (cell, index) => {
        const box = cell.getBoundingClientRect()
        const label = cell.querySelector('.num')
        const x = center(label.getBoundingClientRect())
        const y = box.top + box.height / 2
        const column = headers[index % 7].getBoundingClientRect()
        return {
          day: Number(label.textContent),
          chosen: cell.matches('.chosen'),
          background: getComputedStyle(cell).backgroundColor,
          aligned:
            Math.abs(x - center(column)) < 1 &&
            Math.abs(center(box) - x) < 1 &&
            Math.abs(box.top - view.top - Math.floor(index / 7) * box.height) < 1,
          visible:
            box.left >= Math.max(0, view.left) - 1 &&
            box.right <= Math.min(innerWidth, view.right) + 1 &&
            box.top >= Math.max(0, view.top) - 1 &&
            box.bottom <= Math.min(innerHeight, view.bottom) + 1 &&
            cell.contains(document.elementFromPoint(x, y)),
        }
      }),
    }
  })
  assert.deepEqual(labels, [...'日一二三四五六'])
  const leading = date(offset, 1).getUTCDay()
  const rows = Math.ceil((leading + date(offset + 1, 0).getUTCDate()) / 7)
  assert.equal(cells.length, rows * 7)
  for (const [index, cell] of cells.entries()) {
    const expected = date(offset, 1 + index - leading)
    const label = expected.toISOString().slice(0, 10)
    assert.equal(cell.day, expected.getUTCDate(), label)
    assert.ok(cell.aligned && cell.visible, label + ' misplaced, obscured or clipped')
    assert.equal(cell.chosen, label === selected, label + ' selection')
    if (cell.chosen) assert.notEqual(cell.background, 'rgba(0, 0, 0, 0)', label + ' highlight')
  }
}

async function checkCompact() {
  const page = await home(false)
  const agenda = page.locator('.agenda')
  await agenda.getByText('近期日程').waitFor()
  await agenda.getByText('查看全部').waitFor()
  assert.equal(await agenda.locator('.calendar-toggle, .arrow').count(), 0)
  assert.deepEqual(await numbers(agenda.locator('.day')), week(0))
  await agenda.locator('.day').nth(1).click()
  await page.locator('.board .day.chosen').waitFor()
  assert.deepEqual(await page.locator('.board .event .section-title').allInnerTexts(), [lake])
  await page.context().close()
}

async function checkToday(mobile, scenario) {
  const page = await home(mobile, scenario)
  const mixed = scenario === 'mixed'
  if (!mobile) assert.equal(await page.locator('.agenda .day.today .pin.has').count(), Number(mixed))
  await page.locator('.nav-item').filter({ hasText: '活动' }).click()
  const today = page.locator('.board .day.today')
  const titles = page.locator('.board .event .section-title')
  async function select(mode, expected) {
    await page.locator('.board .filter').filter({ hasText: mode }).click()
    await today.waitFor()
    assert.equal(await today.locator('.pin.has').count(), Number(expected.length > 0), mode + ' marker')
    await today.click()
    await page.locator('.board .day.today.chosen').waitFor()
    assert.equal(await page.locator('.board .filter.current').innerText(), mode)
    assert.deepEqual(await titles.allInnerTexts(), expected, mode + ' today')
  }
  await select('近期', mixed ? ['跨年进行中', '下午活动'] : [])
  if (mixed)
    assert.deepEqual(await page.locator('.board .event .state').allInnerTexts(), ['进行中', '待确认安排'])
  await select('往期', ['刚好结束'])
  await select('我参与的', mixed ? ['刚好结束', '下午活动'] : ['刚好结束'])
  await page.context().close()
}

async function checkEmptyMonth() {
  const page = await home(true, 'next-month')
  try {
    await page.locator('.nav-item').filter({ hasText: '活动' }).tap()
    const board = page.locator('.board')
    const toggle = board.locator('.calendar-toggle')
    await toggle.tap()
    const empty = board.locator('.empty')
    await empty.getByText('2027年1月 暂无近期活动', { exact: true }).waitFor()
    await empty.getByText('下一场在 2027年2月', { exact: true }).waitFor()
    await empty.getByText('查看全部近期活动').tap()
    await board.locator('.event').filter({ hasText: '二月活动' }).waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.tap()
    await board.locator('.arrow.next').tap()
    await board.locator('.event').filter({ hasText: '二月活动' }).waitFor()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
  } finally {
    await page.context().close()
  }
}

async function checkMobile(page) {
  const cdp = await page.context().newCDPSession(page)
  const calendar = page.locator('.board .calendar')
  const toggle = calendar.locator('.calendar-toggle')
  const days = calendar.locator('.day')
  const titles = page.locator('.board .event .section-title')
  async function checkToggle(expanded) {
    const label = expanded ? '收起月历' : '展开月历'
    assert.equal(await toggle.getAttribute('aria-label'), label)
    assert.equal(await toggle.getAttribute('aria-expanded'), String(expanded))
    const grid = await calendar.locator('.calendar-swiper').boundingBox()
    const button = await toggle.boundingBox()
    const arrow = await toggle.locator('.caret').boundingBox()
    assert.ok(button.y >= grid.y + grid.height - 1 && button.height >= 44, label + ' hit area')
    assert.ok(Math.abs(arrow.x + arrow.width / 2 - (grid.x + grid.width / 2)) < 1, label + ' alignment')
  }
  const swipe = async (direction) => {
    const swiper = calendar.locator('.calendar-swiper')
    await swiper.scrollIntoViewIfNeeded()
    const { x, y, width, height } = await swiper.boundingBox()
    // Drag across the actual swiper, including touch slop, without calling the app's handlers.
    for (let i = 0; i <= 10; i++) {
      const t = i / 10 - 0.5
      const point = {
        x: x + width * (0.5 - direction * 0.68 * t),
        y: y + height * (direction ? 0.5 : 0.5 - 0.5 * t),
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: i ? 'touchMove' : 'touchStart',
        touchPoints: [point],
      })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await settledGrid(calendar)
    assert.equal(await calendar.locator('.day.chosen, .clear').count(), 0, 'drag triggered selection')
  }
  const checkMonth = async (offset, selected) => {
    const last = date(offset + 1, 0)
    const heading = `${last.getUTCFullYear()}年${last.getUTCMonth() + 1}月`
    await calendar.locator('.week.expanded').waitFor()
    await calendar.locator('.date-head .section-title').filter({ hasText: heading }).waitFor()
    await checkLayout(calendar, offset, selected)
    await checkToggle(true)
    assert.deepEqual(
      await numbers(days),
      Array.from({ length: last.getUTCDate() }, (_, i) => i + 1),
    )
  }

  await page.locator('.nav-item').filter({ hasText: '活动' }).tap()
  await toggle.waitFor()
  await settledGrid(calendar)
  await checkToggle(false)
  const upcoming = await titles.allInnerTexts()
  assert.ok(upcoming.includes(lake) && upcoming.length > 1)
  assert.deepEqual(await numbers(days), week(0))
  await shot(page, 'week')
  await swipe(1)
  assert.deepEqual(await numbers(days), week(1))
  await calendar.locator('.today-link').filter({ hasText: '今天' }).waitFor()
  await swipe(-1)
  assert.deepEqual(await numbers(days), week(0))

  await toggle.tap()
  await checkMonth(0)
  assert.deepEqual(await numbers(calendar.locator('.day.today')), [today.getUTCDate()])
  await shot(page, 'month')
  await swipe(0)
  await checkMonth(0)
  await page.evaluate(() => window.scrollTo(0, 0))
  // Cross the nearest year boundary in either direction, then reverse it.
  const step = month < 6 ? -1 : 1
  let offset = 0
  do {
    await swipe(step)
    offset += step
    await checkMonth(offset)
  } while (date(offset, 1).getUTCFullYear() === year)
  await shot(page, 'year')
  await swipe(-step)
  await checkMonth(offset - step)
  if (offset === step) {
    await calendar.locator('.arrow.next').tap()
    await checkMonth(1)
  }
  await calendar.locator('.today-link').tap()
  await checkMonth(0)

  const tomorrow = date(0, today.getUTCDate() + 1)
  if (tomorrow.getUTCMonth() !== month) {
    await swipe(1)
    await checkMonth(1)
  }
  const target = days.nth(tomorrow.getUTCDate() - 1)
  await target.locator('.pin.has').waitFor()
  await target.tap()
  await calendar.locator('.day.chosen').waitFor()
  await checkMonth(tomorrow.getUTCMonth() !== month ? 1 : 0, tomorrow.toISOString().slice(0, 10))
  assert.deepEqual(await numbers(calendar.locator('.day.chosen')), [tomorrow.getUTCDate()])
  assert.deepEqual(await titles.allInnerTexts(), [lake])
  await shot(page, 'selected')
  await toggle.tap({ position: { x: 24, y: 22 } })
  await settledGrid(calendar)
  await checkToggle(false)
  assert.equal(await days.count(), 7)
  assert.deepEqual(await numbers(calendar.locator('.day.chosen')), [tomorrow.getUTCDate()])
  assert.deepEqual(await titles.allInnerTexts(), [lake])
  await calendar.locator('.clear').filter({ hasText: '全部日期' }).tap()
  await calendar.locator('.day.chosen, .clear').first().waitFor({ state: 'hidden' })
  assert.deepEqual(await titles.allInnerTexts(), upcoming)

  // A month without events must not show results from the previous month.
  await toggle.tap()
  await checkMonth(0)
  await swipe(1)
  await checkMonth(1)
  await swipe(1)
  await checkMonth(2)
  assert.deepEqual(await titles.allInnerTexts(), [])
  for (const reset of [calendar.locator('.clear'), page.locator('.board .empty .link')]) {
    await days.first().tap()
    await reset.tap()
    await checkMonth(2)
    assert.equal(await calendar.locator('.day.chosen').count(), 0)
  }
  await toggle.tap()
  await settledGrid(calendar)
  const offsetWeeks = Math.ceil((date(2, 1) - today) / (7 * 86_400_000))
  assert.deepEqual(await numbers(days), week(offsetWeeks))
  await swipe(-1)
  assert.deepEqual(await numbers(days), week(offsetWeeks - 1))
  await calendar.locator('.today-link').tap()
  await settledGrid(calendar)
  assert.deepEqual(await numbers(days), week(0))

  await page.locator('.board .filter').filter({ hasText: '我参与的' }).tap()
  const participation = page.locator('.board .filter.current').filter({ hasText: '我参与的' })
  await participation.waitFor()
  await days.nth(1).tap()
  await calendar.locator('.day.chosen').waitFor()
  assert.deepEqual(await titles.allInnerTexts(), [])
  await toggle.tap()
  const nextMonth = tomorrow.getUTCMonth() !== month ? 1 : 0
  await checkMonth(nextMonth, tomorrow.toISOString().slice(0, 10))
  await swipe(1)
  await checkMonth(nextMonth + 1)
  await calendar.locator('.today-link').tap()
  await checkMonth(0)
  await participation.waitFor()
}

let page
try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  await checkCompact()
  await checkSmallDetail()
  console.log('PASS 320px detail actions, type size and touch bounds')
  for (const mobile of [true, false]) {
    await checkToday(mobile, 'mixed')
    await checkToday(mobile, 'ended')
  }
  console.log('PASS mobile and desktop today filters, calendar markers, midnight and reconfirmation')
  await checkEmptyMonth()
  console.log('PASS empty month, next event hint, restore all upcoming events and navigate to next month')
  page = await home(true)
  await checkMobile(page)
  assert.deepEqual(errors, [])
  console.log('PASS compact home, touch week/month/year navigation, vertical drag, selection and reset')
} catch (error) {
  if (page) await shot(page, 'fail')
  console.log('issues', errors)
  throw error
} finally {
  await browser?.close()
  server.close()
}
