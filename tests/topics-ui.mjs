// Throwaway identities and an in-memory community. Both browser layouts use the H5 build.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'

const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const errors = []
let browser
mkdirSync('.qa/topics', { recursive: true })
const type = (page, type) => page.locator('.topic-filters .topic-type[data-type="' + type + '"]')
const status = (page, key) => page.locator('.topic-filters .topic-status[data-status="' + key + '"]')
const post = (page, title) => page.locator('.post').filter({ hasText: title })
async function home(page) {
  await page.goto(origin + '/')
  await page.reload()
  if (page.viewportSize().width < 600) {
    await page.getByText('社区话题', { exact: true }).click()
    await page.locator('.filter-toggle').click()
  }
  await type(page, 'all').waitFor()
}
async function open(width, height) {
  const page = await browser.newPage({
    viewport: { width, height },
    isMobile: width < 600,
    hasTouch: width < 600,
    serviceWorkers: 'block',
    timezoneId: 'Asia/Shanghai',
  })
  page.setDefaultTimeout(6500)
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('External request to ' + url.origin)
    return route.abort()
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401)
      errors.push(String(r.status()) + ' ' + new URL(r.url()).pathname)
  })
  await home(page)
  return page
}
async function capture(page, name) {
  await page.locator('uni-toast').first().waitFor({ state: 'hidden' })
  await page.locator('uni-toast').first().waitFor({ state: 'hidden' })
  await page.evaluate(() => new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready))))
  await page.locator('.button-hover:visible').first().waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
  const clipped = await page.evaluate(() => {
    const selectors =
      '.kinds,.kind,.topic-types,.topic-type,.topic-statuses,.topic-status,.topic-option,.topic-progress,.progress-choice'
    const visible = [...document.querySelectorAll(selectors)].filter((e) => e.offsetWidth > 0)
    return [document.documentElement, ...visible]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => e.className)
  })
  await page.screenshot({ path: '.qa/topics/' + name + '.png', animations: 'disabled' })
  assert.deepEqual(clipped, [], name + ' overflow')
  if (name.endsWith('-publish')) {
    const buttons = page.locator('.kinds .kind')
    assert.deepEqual(await buttons.allInnerTexts(), ['话题', '动态', '活动', '小橱窗'])
    const boxes = await buttons.evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
    for (const box of boxes) {
      assert.equal(box.y, boxes[0].y, name + ' wraps the publish tabs')
      assert.equal(box.height, boxes[0].height)
      assert.ok(box.height >= 44 && box.height <= 52 && Math.abs(box.width - boxes[0].width) < 1)
    }
  }
}
async function choose(page, label) {
  await page.locator('.progress-choice').filter({ hasText: label }).click()
}
async function update(page, target, note) {
  await page.locator('.progress-edit').click()
  await choose(page, target)
  if (note) await page.locator('.progress-note textarea').fill(note)
  await page.locator('.progress-submit').click()
  await page.locator('.progress-edit').waitFor()
  await page
    .locator('.progress-record')
    .first()
    .filter({ hasText: note || target })
    .waitFor()
}
async function publish(page, title, body) {
  await page.locator('.headline input').fill(title)
  await page.locator('.body textarea').fill(body)
  await page.locator('.publish').click()
  await page.locator('.detail .headline').filter({ hasText: title }).waitFor()
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const phone = await open(390, 844)
  const pc = await open(1440, 960)
  const title = '一楼靠窗的工位连不上无线网络'
  await phone.locator('.chip').filter({ hasText: '邻里互助' }).click()
  await type(phone, 'feedback').click()
  assert.equal(await type(phone, 'feedback').locator('.total').innerText(), '1')
  assert.equal(await status(phone, 'pending').locator('.total').innerText(), '0')
  await status(phone, 'pending').click()
  await phone.getByText('查看全部进度', { exact: true }).click()
  assert.equal(await phone.locator('.post').count(), 1)
  await phone.locator('.create:visible').click()
  await phone.locator('.topic-type-feedback.chosen').waitFor()
  await phone.locator('.category.chosen').filter({ hasText: '邻里互助' }).waitFor()
  await phone.locator('.topic-type-recruit').click()
  assert.equal(await phone.locator('.topic-start').innerText(), '招募中')
  await phone.locator('.topic-type-feedback').click()
  await capture(phone, 'mobile-publish')
  await publish(phone, title, '上午九点起，靠窗的三个座位都搜不到网络，换到走廊后能正常使用。')
  assert.equal(await phone.locator('.detail .topic-status').innerText(), '待处理')
  assert.equal(await phone.locator('.feedback-step.active').innerText(), '待处理')
  assert.equal(await phone.locator('.detail .topic-pin, .progress-edit').count(), 0)

  await pc.locator('.nav-item').filter({ hasText: '我的' }).click()
  await pc.getByText('切换身份 / 退出登录', { exact: true }).click()
  await pc.locator('.uni-modal__btn_primary').click()
  await pc.getByText('管理员', { exact: true }).click()
  await type(pc, 'feedback').press('Enter')
  await status(pc, 'pending').click()
  assert.equal(await status(pc, 'pending').locator('.total').innerText(), '1')
  await post(pc, title).locator('.headline').click()
  await pc.locator('.detail .topic-pin').press('Enter')
  await pc.locator('.detail .topic-pinned').waitFor()
  await update(pc, '处理中', '已请网络维护人员排查，临时可用二楼开放区。')
  await update(pc, '补充进展', '已找到故障点，预计下午三点恢复。')
  await pc.locator('.progress-history').click()
  assert.equal(await pc.locator('.progress-record').count(), 3)
  await capture(pc, 'desktop-history')
  await update(pc, '已解决', '已更换接入设备，三个工位测试均正常。')
  assert.equal(await pc.locator('.feedback-step.active').innerText(), '已解决')
  await update(pc, '重开为处理中', '复测时发现偶尔断线，正在继续排查。')
  assert.equal(await pc.locator('.progress-record').count(), 5)
  await pc.locator('.progress-edit').click()
  await pc.locator('.progress-note textarea').fill('😀'.repeat(199) + '好')
  assert.equal(await pc.locator('.progress-buttons .stamp').innerText(), '200 / 200')
  await pc.locator('.progress-note textarea').fill('😀'.repeat(200))
  assert.equal(await pc.locator('.progress-buttons .stamp').innerText(), '200 / 200')
  await pc.locator('.progress-submit:not([disabled])').waitFor()
  await pc.locator('.progress-note textarea').fill('好'.repeat(201))
  await pc.locator('.progress-submit[disabled]').waitFor()
  await pc.locator('.progress-note textarea').fill('已预约明天复查')
  await pc.locator('.detail .topic-pin').click()
  await pc.locator('.progress-conflict').waitFor()
  await pc.locator('.progress-rebase').click()
  assert.equal(await pc.locator('.progress-note textarea').inputValue(), '已预约明天复查')
  await pc.locator('.progress-submit[disabled]').waitFor()
  assert.equal(await pc.locator('.progress-choice.selected').count(), 0)
  await choose(pc, '补充进展')
  await pc.locator('.progress-submit:not([disabled])').waitFor()
  await pc.locator('.progress-cancel').click()
  await pc.locator('.detail .topic-pin').click()
  await pc.locator('.detail .topic-pinned').waitFor()
  console.log('PASS mobile publish, PC pin, timeline, resolve, reopen, conflict and retained draft')

  await phone.reload()
  await phone.locator('.detail .topic-pinned').waitFor()
  await phone.locator('.progress-history').click()
  assert.equal(await phone.locator('.progress-record').count(), 5)
  assert.equal(await phone.locator('.feedback-step.active').innerText(), '处理中')
  await capture(phone, 'mobile-history')
  await home(phone)
  await type(phone, 'help').click()
  await phone.locator('.quick').click()
  await phone.locator('.topic-type-help.chosen').waitFor()
  await publish(phone, '想借一支触控笔', '只用一个下午，傍晚归还。')
  await update(phone, '已解决', '已借到，谢谢大家！')
  assert.equal(await phone.locator('.detail .topic-status').innerText(), '已解决')
  assert.equal(await phone.locator('.detail .topic-pin').count(), 0)
  await update(phone, '重开为待解答', '明天还需要借一次。')
  assert.equal(await phone.locator('.detail .topic-status').innerText(), '待解答')
  await update(phone, '已解决', '已找到备用笔。')
  for (const page of [phone, pc]) {
    await home(page)
    assert.equal(await post(page, title).count(), 1)
    const first = page.locator('.post').first()
    await first.locator('.topic-pin').waitFor()
    assert.match(await first.locator('.topic-latest').innerText(), /复测/)
    if (page === pc) await pc.getByText('热门讨论', { exact: true }).click()
    await first.locator('.topic-pin').waitFor()
    await type(page, 'help').click()
    await status(page, 'resolved').click()
    assert.equal(await page.locator('.post').count(), 1)
    assert.equal(await page.locator('.post .topic-pin').count(), 0)
    await type(page, 'feedback').click()
    await status(page, 'processing').click()
    assert.equal(await status(page, 'processing').locator('.total').innerText(), '2')
    assert.equal(await page.locator('.post').count(), 2)
    await capture(page, page === pc ? 'desktop-feed' : 'mobile-feed')
    await page.getByText('新鲜动态', { exact: true }).click()
    assert.equal(await page.locator('.topic-filters, .post .topic-badges').count(), 0)
    await page.getByText('社区话题', { exact: true }).click()
    assert.equal(await type(page, 'all').getAttribute('aria-pressed'), 'true')
  }
  await pc.getByText('我参与的', { exact: true }).click()
  await post(pc, title).waitFor()
  await pc.getByText('社区话题', { exact: true }).click()
  await type(pc, 'recruit').click()
  await pc.locator('.rail .channel').filter({ hasText: '运动户外' }).click()
  assert.equal(await type(pc, 'recruit').getAttribute('aria-pressed'), 'true')
  await pc.locator('.desktop-publish').click()
  await pc.locator('.topic-type-recruit.chosen').waitFor()
  await pc.locator('.category.chosen').filter({ hasText: '运动户外' }).waitFor()
  await capture(pc, 'desktop-publish')
  await publish(pc, '周末骑行找搭子', '周日早上七点在创营门口出发，沿运河慢骑一小时。')
  await update(pc, '已结束', '人数已齐')
  assert.equal(await pc.locator('.detail .topic-status').innerText(), '已结束')
  await update(pc, '重开为招募中', '还有一个空位。')
  assert.equal(await pc.locator('.detail .topic-status').innerText(), '招募中')
  await pc.locator('.detail .tools').getByText('删除', { exact: true }).click()
  await pc.locator('.uni-modal__btn_primary').click()
  await pc.locator('.web-desk').waitFor()
  assert.equal(await post(pc, '周末骑行找搭子').count(), 0)
  await phone.setViewportSize({ width: 320, height: 700 })
  await type(phone, 'feedback').click()
  await capture(phone, 'narrow-feed')
  await phone.locator('.quick').click()
  await phone.locator('.topic-type-feedback.chosen').waitFor()
  await capture(phone, 'narrow-publish')
  assert.deepEqual(errors, [])
  console.log('PASS pin priority in latest/hot, filters, help, recruitment, 320/390/1440px layouts')
} catch (error) {
  for (const [index, context] of (browser?.contexts() || []).entries()) {
    await context.pages()[0]?.screenshot({ path: '.qa/topics/failure-' + index + '.png' })
  }
  throw error
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
