// Use the local H5 bundle and a throwaway database. No live account or invitation is used.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const errors = []
mkdirSync('.qa/desktop', { recursive: true })
let browser, page
const see = (q) => page.locator(q).first().waitFor({ state: 'visible' })
const nav = async (t) => page.locator('.nav-item').filter({ hasText: t }).click()
const firstPost = () => page.locator('.post').first()
const open = async () => {
  await page.goto(origin)
  await see('.web-desk .post')
}
const capture = async (name) => {
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {})))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const layout = await page.evaluate(() => ({
    extra: document.documentElement.scrollWidth - innerWidth,
    icons: [...document.querySelectorAll('.web-icon')]
      .filter((i) => i.offsetWidth && !i.querySelector('svg'))
      .map((i) => i.parentElement.className),
  }))
  assert.ok(layout.extra <= 1, name + ' horizontal overflow ' + layout.extra)
  assert.deepEqual(layout.icons, [], name + ' icons missing in ' + layout.icons.join(','))
  await page.screenshot({ path: '.qa/desktop/' + name + '.png', animations: 'disabled' })
}
try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    timezoneId: 'Asia/Shanghai',
    serviceWorkers: 'block',
    acceptDownloads: true,
  })
  await context.route('**/*', (route) => {
    const url = route.request().url()
    if (url.startsWith(origin + '/') || /^(blob|data):/.test(url)) return route.continue()
    errors.push('unexpected external request')
    return route.abort()
  })
  page = await context.newPage()
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 150))
  })
  page.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401) errors.push(r.status() + ' ' + new URL(r.url()).pathname)
  })
  await open()
  await capture('home')
  await page.locator('.carousel .slide').nth(1).click()
  await see('.hero-title:text("咖啡")')
  await page.locator('.carousel .slide').first().click()
  await page.locator('.rail .channel').filter({ hasText: '技术分享' }).click()
  assert.equal(await page.locator('.post').count(), 1)
  await page.locator('.channel-head .reset').click()
  await firstPost().locator('.save').click()
  const title = await firstPost().locator('.headline').innerText()
  await firstPost().locator('.action').first().click()
  await firstPost().locator('.editor input').fill('周末我也来！')
  await page.getByText('新鲜动态', { exact: true }).click()
  await page.getByText('社区话题', { exact: true }).click()
  assert.equal(await firstPost().locator('.editor input').inputValue(), '周末我也来！')
  await firstPost().locator('.editor uni-button').click()
  await see('.reply:has-text("周末我也来")')
  await page.reload()
  await see('.web-desk .post')
  await nav('收藏夹')
  await see('.collection .headline')
  assert.equal(await firstPost().locator('.headline').innerText(), title)
  await capture('saved')
  await firstPost().locator('.save').click()
  await see('.collection .empty')
  await page.locator('.nav-item').filter({ hasText: '成员广场' }).press('Enter')
  await see('.member-desk .user')
  await capture('members')
  await page.locator('.find input').fill('前端开发')
  assert.equal(await page.locator('.people .user').count(), 1)
  await page.locator('.identity').filter({ hasText: '阿川' }).click()
  await see('.web-page-bar')
  await capture('person')
  await page.locator('.web-page-bar .back').click()
  await see('.member-desk')
  await page.keyboard.press('Control+k')
  await see('.finder .results')
  await page.locator('.finder input').fill('咖啡')
  await see('.finder .hit')
  await capture('search')
  await page.keyboard.press('Escape')
  await page.locator('.finder .results').waitFor({ state: 'hidden' })
  console.log('PASS channels, inline discussion, persistent bookmarks, member search, Ctrl+K / Escape')
  await nav('社区首页')
  await page.locator('.agenda .day').nth(1).click()
  await see('.board .calendar .day.chosen')
  assert.equal(await page.locator('.board .event').count(), 1)
  await page.locator('.board .clear').first().click()
  await see('.event .section-title')
  await capture('events')
  await page.locator('.board .today').press('ArrowRight')
  await see('.board .chosen:focus')
  await page.locator('.board .clear').first().click()
  await page.locator('.board .arrow.next').click()
  await see('.range')
  await page.locator('.board .arrow.previous').click()
  await page.locator('.board .clear').first().click()
  await page.locator('.board .available').click()
  await page.locator('.board .category select').selectOption({ label: '技术分享' })
  assert.equal(await page.locator('.board .event').count(), 1)
  await page.locator('.board .category select').selectOption({ label: '全部分类' })
  const file = page.waitForEvent('download')
  await page.locator('.board .export').click()
  const downloaded = await file
  const schedule = readFileSync(await downloaded.path(), 'utf8')
  assert.match(schedule, /BEGIN:VCALENDAR/)
  assert.match(schedule, /一杯咖啡认识新邻居/)
  assert.doesNotMatch(schedule, /西湖落日骑行计划/)
  await page.locator('.event-main').first().click()
  await see('.detail .story')
  await capture('detail')
  await page.locator('.detail .comment textarea').fill('这一路有几个休息点？')
  await page.locator('.detail .comment textarea').press('Control+Enter')
  await see('.detail .message:has-text("这一路有几个休息点")')
  await page.locator('.detail .save-entry').click()
  await page.locator('.web-page-bar .back').click()
  await nav('收藏夹')
  await see('.saved-event')
  await nav('活动日历')
  await page.locator('.launch').click()
  await see('.composer .settings')
  await page.locator('.headline input').fill('来聊聊你的独立项目')
  await page.locator('.body textarea').fill('在创营分享一个最近做的小作品，欢迎来认识新伙伴。')
  await capture('write')
  const drag = await page.evaluateHandle((data) => {
    const dt = new DataTransfer()
    dt.items.add(
      new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'event.png', { type: 'image/png' }),
    )
    return dt
  }, readFileSync('src/static/art/coffee-thumb.png').toString('base64'))
  await page.locator('.uploads').dispatchEvent('dragover', { dataTransfer: drag })
  await see('.uploads.dragging')
  await page.locator('.uploads').dispatchEvent('dragleave', { dataTransfer: drag })
  await page.locator('.uploads.dragging').waitFor({ state: 'detached' })
  await page.locator('.uploads').dispatchEvent('drop', { dataTransfer: drag })
  await see('.uploads .preview')
  await page.locator('.uploads .discard').click()
  await page.locator('.uploads .preview').waitFor({ state: 'detached' })
  await drag.dispose()
  console.log(
    'PASS agenda, calendar, availability, categories, personal calendar export, event bookmark, publish preview',
  )
  await open()
  await nav('消息中心')
  await see('.messages')
  await capture('inbox')
  await nav('我的空间')
  await see('.history')
  await capture('account')
  await page.getByText('编辑资料', { exact: true }).first().click()
  await see('.editor input')
  await capture('edit')
  await open()
  for (const width of [960, 1100, 1280, 1680]) {
    await page.setViewportSize({ width, height: 860 })
    await nav('社区首页')
    await see('.hero-title')
    const feature = await page.locator('.spotlight').boundingBox()
    const side = await page.locator('.side').boundingBox()
    const brand = await page.locator('.mast-inner .brand').boundingBox()
    assert.ok(feature.x + feature.width < side.x, 'hero covers calendar at ' + width)
    assert.ok(brand.height <= 40, 'header wraps at ' + width)
    await capture('home-' + width)
    await nav('活动日历')
    await see('.event-main')
    await capture('events-' + width)
  }
  await nav('成员广场')
  await page.setViewportSize({ width: 390, height: 844 })
  // Both layouts render MemberDesk. Wait for the mobile instance after resize.
  await see('.root .member-desk')
  await page.locator('.web-desk').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.web-desk').count(), 0)
  await page.locator('.return-account').click()
  await page.locator('.web-links uni-button').last().click()
  await see('.saved-event')
  await nav('社区')
  await see('.main-stream .mode')
  await capture('mobile')
  await page.setViewportSize({ width: 1280, height: 900 })
  await see('.web-desk')
  await nav('我的空间')
  await page.locator('.sign-out').click()
  await page.locator('.uni-modal__btn_primary').click()
  await see('.gate .choices')
  await page.locator('.choices').getByText('管理员', { exact: true }).click()
  await see('.web-desk')
  await nav('收藏夹')
  await see('.collection .empty')
  await nav('我的空间')
  await page.locator('.management').click()
  await see('.invite')
  await capture('admin')
  assert.deepEqual(errors, [])
  console.log('PASS inbox, profile, responsive layout, account isolation, community administration')
} catch (e) {
  if (page) await page.screenshot({ path: '.qa/desktop/failure.png' })
  console.error(errors)
  throw e
} finally {
  await browser?.close()
  server.close()
}
