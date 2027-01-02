// A shared H5 administrator, an independent reader and a web author.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { webMember } from './web-member-fixture.mjs'

const timeout = 8000
const adminName = '湖畔小站'
const memberName = '桂花巷的读书伙伴'
const title = '周末一起读什么书'
const label = '读书会召集人'
const errors = []

async function register(site, mobile, code, name) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 320, height: 720 } : { width: 1366, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(code)
  await page.locator('.gate-name input').fill(name)
  await page.locator('.policy-consent').click()
  const [login] = await Promise.all([
    page.waitForResponse(site.origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  assert.equal(login.status(), 200)
  await page.locator('.sync-state.live').waitFor()
  return { page, ...(await login.json()) }
}

async function capture(target, name) {
  const page = target.page()
  await page.locator('uni-toast, .button-hover').first().waitFor({ state: 'hidden' })
  await target.scrollIntoViewIfNeeded()
  const overflow = await target.evaluate((root) => {
    const controls = '.member-name, .member-badge, .badge-editor, .badge-input, .member uni-button'
    return [document.documentElement, root, ...root.querySelectorAll(controls)]
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect()
        return !width || left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1
      })
      .map((el) => el.className || el.tagName)
  })
  await page.screenshot({ path: '.qa/badges/' + name + '.png', animations: 'disabled' })
  assert.deepEqual(overflow, [], name + ' hidden or overflowing controls')
}

async function until(check, message) {
  const end = Date.now() + timeout
  while (!check()) {
    assert.ok(Date.now() < end, message)
    await sleep(25)
  }
}

async function exercise(mobile) {
  const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
  const layout = mobile ? 'narrow' : 'desktop'
  let store
  try {
    const admin = await register(site, mobile, site.code, adminName)
    const { page } = admin
    assert.equal(admin.state.me.role, 'admin')
    assert.equal(admin.state.me.badge, undefined)
    async function invite() {
      const response = await page.request.post(site.origin + '/api/action', {
        headers: { Origin: site.origin, Authorization: 'Bearer ' + admin.token },
        data: { type: 'invite' },
        maxRedirects: 0,
        timeout,
      })
      assert.equal(response.status(), 200)
      return (await response.json()).invite
    }
    store = await webMember(site, { invite: await invite(), name: memberName })
    const memberId = store.state.me.id
    assert.ok(
      await store.act('create', { kind: 'topic', category: '日常闲聊', title, body: '欢迎推荐书目。' }),
    )
    const reader = await register(site, mobile, await invite(), '新来的读者')
    assert.equal(reader.state.me.role, 'member')
    const post = reader.page.locator('.post').filter({ hasText: title })
    const author = post.locator('.author').filter({ hasText: memberName })
    await author.waitFor()

    await page.locator('.nav-item').filter({ hasText: '我的' }).click()
    await page.locator('.management').click()
    await page.locator('.admin .tab.selected').filter({ hasText: '成员管理' }).waitFor()
    const members = page.locator('.directory .member')
    const owner = members.filter({ hasText: adminName })
    const row = members.filter({ hasText: memberName })
    await owner.locator('.profile .member-badge').filter({ hasText: '管理员' }).waitFor()
    assert.equal(await owner.locator('.badge-edit').count(), 0)
    await row.locator('.badge-edit').waitFor()
    const editor = row.locator('.badge-editor')
    const input = editor.locator('.badge-input input, input.badge-input')
    const rowBadge = row.locator('.profile .member-badge')
    const postBadge = author.locator('.member-badge')

    // Keep the reader on the original post. No navigation or manual refresh after a change.
    async function synced(expected) {
      await until(() => store.state.me.badge?.label === expected, 'Author missed badge ' + expected)
      const { me } = store.state
      assert.equal(me.id, memberId)
      assert.equal(me.role, 'member')
      assert.equal(me.active, true)
      if (expected) assert.equal(me.badge.tone, 'violet')
      else assert.equal(me.badge, undefined)
      for (const badge of [rowBadge, postBadge]) {
        if (expected) {
          assert.equal((await badge.innerText()).trim(), expected)
          assert.match(await badge.getAttribute('class'), /\bviolet\b/)
        } else await badge.waitFor({ state: 'detached' })
      }
      await author.waitFor()
      const badgeButton = row.locator('.badge-edit')
      await badgeButton.waitFor()
      const offset = await badgeButton.evaluate((button) => {
        const range = document.createRange()
        range.selectNodeContents(button)
        const text = range.getBoundingClientRect()
        const box = button.getBoundingClientRect()
        return (text.top + text.bottom - box.top - box.bottom) / 2
      })
      assert.ok(Math.abs(offset) <= 2, layout + ' badge button label is off center')
    }
    await synced(undefined)
    await row.locator('.badge-edit').click()
    await input.fill('管理员')
    await editor.locator('.badge-error').waitFor()
    await editor.locator('.badge-save[disabled]').waitFor()
    await input.fill(label)
    await editor.locator('.badge-tone.violet').click()
    await editor.locator('.badge-preview .member-badge.violet').filter({ hasText: label }).waitFor()
    await capture(row, layout + '-editor')
    await editor.locator('.badge-save').click()
    await editor.waitFor({ state: 'detached' })
    await synced(label)
    await capture(row, layout + '-saved')
    await capture(post, layout + '-post')

    await row.locator('.badge-edit').click()
    assert.equal(await input.inputValue(), label)
    await editor.locator('.badge-remove').click()
    await page.locator('.uni-modal').filter({ hasText: label }).waitFor()
    await page.locator('.uni-modal__btn_primary').click()
    await editor.waitFor({ state: 'detached' })
    await synced(undefined)
    await capture(post, layout + '-removed')
    assert.deepEqual(store.errors, [])
    console.log('PASS', layout, 'automatic admin badge, assign and revoke, live author and public post')
  } finally {
    await store?.close()
    await Promise.all(browser.contexts().map((context) => context.close()))
    await site.close()
  }
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
try {
  await exercise(true)
  await exercise(false)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
