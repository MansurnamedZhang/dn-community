// Chromium UA simulation with a temporary local Worker and fictional members.
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

const site = await reviewSite({ review: process.argv.includes('--review-local') })
const { origin } = site
const errors = []
let browser

async function phone(suffix) {
  const page = await browser.newPage({
    userAgent:
      'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36 ' + suffix,
    viewport: { width: 360, height: 649 },
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue()
    errors.push('Blocked external request')
    return route.abort()
  })
  await page.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (socket) => socket.close(),
  )
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-submit').waitFor()
  return page
}

async function tapFromBottom(page, selector) {
  await page.locator('.steps').waitFor()
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    window.addEventListener('pointerdown', () => (window.tapScroll = window.scrollY), { once: true })
  })
  await page.locator(selector).tap()
  assert.ok((await page.evaluate(() => window.tapScroll)) > 0, selector + ' must be tapped after scrolling')
}

async function checkBrowser() {
  const page = await phone('HeyTapBrowser/40.10.27.1')
  await page.locator('.gate-name input').waitFor()
  await page.locator('.login-mode').tap()
  await page.locator('.web-code-mode').tap()
  await page.locator('.guide-toggle').tap()
  const guide = await page.locator('.steps').innerText()
  assert.match(guide, /OPPO 浏览器/)
  assert.match(guide, /底部菜单/)
  assert.doesNotMatch(guide, /Chrome|右上角/)
  assert.match(guide, /收藏网页/)
  await page.locator('.steps .copy-link').waitFor()

  await tapFromBottom(page, '.pair-start')
  await page.locator('.pair-input').waitFor()
  for (const selector of ['.pair-header', '.pair-close']) {
    const box = await page.locator(selector).boundingBox()
    assert.ok(box && box.y >= 0 && box.y + box.height <= 649, selector + ' should be in the viewport')
  }
  await page.locator('.pair-close').tap()
  await page.locator('.gate-code.login-code input').fill(await site.issue())
  await tapFromBottom(page, '.gate-submit')
  await page.locator('.sync-state.live').waitFor()
  await page.locator('.main-stream').waitFor()
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'sign-in should start at the top of the feed')
  await page.close()
}

function androidBack(page) {
  return page.evaluate(() => window.dispatchEvent(new Event('dn-before-back', { cancelable: true })))
}

async function checkApk() {
  const page = await phone('DNCommunityAndroid/1.0')
  await page.locator('.web-username').waitFor()
  await page.locator('.web-password[type=password]').waitFor()
  assert.match(await page.locator('.welcome').innerText(), /欢迎回来/)
  assert.equal(await page.locator('.install-guide,.gate-name').count(), 0)
  await page.locator('.pair-start').tap()
  await page.locator('.pair-input').waitFor()
  assert.equal(await androidBack(page), false)
  await page.locator('.web-username').waitFor()
  await page.locator('.join-mode').tap()
  await page.locator('.gate-code input[aria-label="一次性邀请码"]').waitFor()
  await page.locator('.gate-name input[aria-label="你的昵称"]').waitFor()
  assert.equal(await page.locator('.install-guide').count(), 0)
  await page.locator('.login-mode').tap()
  await page.locator('.web-code-mode').tap()
  await page.locator('.gate-code input').fill(await site.issue())
  await page.locator('.gate-submit').tap()
  await page.locator('.navigation .nav-item').filter({ hasText: '我的' }).tap()
  const entry = page.locator('.account .heading .device-pair')
  const panel = page.locator('dialog.device-pair-dialog[open]')
  await entry.tap()
  await panel.locator('.pair-code').waitFor()
  assert.equal(await page.locator('.account .records .device').count(), 0)
  await panel.locator('.pair-method-12').tap()
  await panel.locator('.device-generate').tap()
  await panel.locator('.device-code').waitFor()
  assert.equal(await androidBack(page), false)
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.device-code').count(), 0)
  await entry.tap()
  await panel.locator('.pair-code').waitFor()
  assert.equal(await panel.locator('.pair-method-6').getAttribute('aria-pressed'), 'true')
  assert.equal(await androidBack(page), false)
  await entry.waitFor()
  await page.close()
}

async function checkComposer() {
  const page = await phone('DNCommunityAndroid/1.0')
  const launch = page.locator('.board .launch')
  const title = page.locator('.composer .headline input')
  const choose = async () => {
    const [picker] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.composer .add-photo').tap(),
    ])
    await picker.setFiles(fileURLToPath(new URL('../src/static/art/mark.png', import.meta.url)))
    await page.locator('.composer .media-gallery .preview').first().waitFor()
  }
  await page.locator('.web-code-mode').tap()
  await page.locator('.gate-code input').fill(await site.issue())
  await page.locator('.gate-submit').tap()
  await page.locator('.navigation .nav-item').filter({ hasText: '活动' }).tap()
  await launch.tap()
  await title.fill('选择前的活动草稿')
  await choose()
  await title.fill('选图后的新标题')
  await page.locator('.show-preview').tap()
  await page.locator('.event-preview .preview-cover').waitFor()
  assert.equal(await androidBack(page), false)
  await page.locator('.composer .media-gallery .preview').first().waitFor()
  assert.equal(await title.inputValue(), '选图后的新标题')
  await page.goBack()
  await launch.tap()
  await page.locator('.saved-draft').filter({ hasText: '选图后的新标题' }).waitFor()
  await page.locator('.kind-note').tap()
  await page.locator('.composer .body textarea').fill('未发布的图文动态')
  await choose()
  await page.locator('.preview-post').tap()
  await page.locator('.post-preview .post-photo').waitFor()
  assert.equal(await androidBack(page), false)
  await page.locator('.composer .media-gallery .preview').first().waitFor()
  assert.equal(await page.locator('.composer .body textarea').inputValue(), '未发布的图文动态')
  await page.close()
}

try {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  await checkBrowser()
  await checkApk()
  await checkComposer()
  assert.deepEqual(errors, [])
  console.log(
    'PASS Android guidance, login scroll, APK gate, 6/12-digit dialog, media drafts and back navigation',
  )
} finally {
  await browser?.close()
  await site.close()
}
