// Run against a shared H5 build. All requests use local assets and no OS clipboard is changed.
import assert from 'node:assert/strict'
import { resolve, sep } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..', process.env.UNI_OUTPUT_DIR || 'dist/build/shared')
const origin = 'https://community.test'
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
)
const errors = []
async function open(userAgent, width = 320, standalone = false) {
  const page = await browser.newPage({
    userAgent,
    viewport: { width, height: 720 },
    isMobile: width < 960,
    hasTouch: width < 960,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(6000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const file = resolve(root, url.pathname.slice(1) || 'index.html')
    if (url.origin !== origin || !file.startsWith(root + sep) || url.pathname.startsWith('/api/'))
      return route.abort()
    return route.fulfill({ path: file })
  })
  await page.addInitScript((standalone) => {
    Object.defineProperty(navigator, 'standalone', { value: standalone })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (link) => (window.copied = link) } })
    window.promptCalls = 0
    window.offer = () => {
      const event = new Event('beforeinstallprompt', { cancelable: true })
      event.prompt = () => window.promptCalls++
      event.userChoice = Promise.resolve({ outcome: 'dismissed' })
      window.dispatchEvent(event)
    }
  }, standalone)
  await page.goto(origin + '/?from=example')
  await page.locator('.install-guide').waitFor()
  return page
}

try {
  const android = await open('Mozilla/5.0 (Linux; Android 14) Chrome/129.0 Mobile')
  await android.evaluate(() => window.offer())
  assert.equal(await android.locator('.steps').count(), 0)
  await android.locator('.guide-toggle').tap()
  await android.locator('.install-native').waitFor()
  assert.equal(await android.evaluate(() => window.promptCalls), 0)
  assert.match(await android.locator('.step').innerText(), /Chrome.*添加到主屏幕/)
  await android.locator('.install-native').tap()
  await android.locator('.steps [role=status]').filter({ hasText: '已取消' }).waitFor()
  assert.equal(await android.evaluate(() => window.promptCalls), 1)
  assert.equal(await android.locator('.install-native').count(), 0)
  await android.locator('.copy-link').tap()
  assert.equal(await android.evaluate(() => window.copied), origin + '/')
  assert.equal(await android.locator('.site').innerText(), origin + '/')
  const guidance = await android.locator('.guide-login').innerText()
  assert.match(guidance, /登录名和密码.*已登录的网页.*登录其他设备.*6\s*位码.*新设备输入.*原设备确认/)
  assert.doesNotMatch(guidance, /小程序/)
  assert.ok(await android.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await android.evaluate(() => window.dispatchEvent(new Event('appinstalled')))
  await android.locator('.added-label').waitFor()
  assert.equal(await android.locator('.guide-toggle').count(), 0)

  const ios = await open('Mozilla/5.0 (iPhone) MicroMessenger/8.0')
  await ios.evaluate(() => window.offer())
  await ios.locator('.guide-toggle').press('Enter')
  await ios.locator('.wechat').waitFor()
  assert.match(await ios.locator('.wechat').innerText(), /在浏览器打开/)
  assert.match(await ios.locator('.step').innerText(), /Safari.*分享.*添加到主屏幕/)
  assert.equal(await ios.locator('.install-native').count(), 0)
  await ios.locator('.guide-toggle').press('Space')
  await ios.locator('.steps').waitFor({ state: 'hidden' })

  const app = await open('Mozilla/5.0 (iPhone) Safari', 375, true)
  assert.equal(await app.locator('.guide-toggle').count(), 0)
  assert.match(await app.locator('.added-label').innerText(), /已从桌面打开/)
  await app.locator('.copy-link').waitFor()
  await app.locator('.mobile-login-tip').waitFor()
  await app.locator('.web-username[autocomplete="username"]').waitFor()
  await app.locator('.web-password[autocomplete="current-password"]').waitFor()
  assert.equal(await app.locator('.gate-name').count(), 0)
  await app.locator('.web-code-mode').tap()
  await app.locator('.gate-code.login-code input').waitFor()
  await app.locator('.join-mode').tap()
  await app.locator('.gate-name').waitFor()

  const desktop = await open('Mozilla/5.0 (Windows NT 10.0) Chrome', 1280)
  await desktop.locator('.guide-toggle').click()
  assert.match(await desktop.locator('.step').innerText(), /Chrome 或 Edge/)
  assert.equal(await desktop.locator('.guide-login').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS H5 install guide in Chrome with simulated install events, WeChat, iOS and desktop modes')
} finally {
  await browser.close()
}
