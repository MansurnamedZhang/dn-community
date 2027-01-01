// A fresh, local Worker and two isolated Chromium profiles per viewport.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { webInvites } from './web-member-fixture.mjs'

const username = 'local_reader_2027'
const password = randomBytes(12).toString('hex')
const replacement = randomBytes(12).toString('hex')
const clean = (code) => code.replace(/[\s-]/g, '').toLowerCase()

async function checkLayout(page, stage) {
  const selectors = [
    '.gate .entrance',
    '.gate .access',
    '.web-login',
    '.web-options',
    '.gate-submit',
    '.security-card',
    '.account-security-dialog',
    '.security-actions',
    '.device-row',
    '.recovery-receipt',
    '.recovery-code',
    '.account-security-submit',
    '.uni-modal',
  ]
  const overflow = await page.locator(selectors.join(',')).evaluateAll((nodes) =>
    [document.documentElement, ...nodes]
      .filter((node) => {
        const { left, right, width } = node.getBoundingClientRect()
        return width && (left < -1 || right > innerWidth + 1 || node.scrollWidth > node.clientWidth + 1)
      })
      .map((node) => node.className || node.tagName),
  )
  assert.deepEqual(overflow, [], stage + ' horizontal overflow')
  const guidance = await page
    .locator('.gate .access, .security-card, .device-info, .uni-modal')
    .allInnerTexts()
  assert.ok(!guidance.some((s) => s.includes('小程序')), stage + ' directs users to the mini program')
}

async function submit(page, selector, op, statuses = [200]) {
  const path = ['join', 'signIn', 'recover'].includes(op) ? '/api/login' : '/api/action'
  const [response] = await Promise.all([
    page.waitForResponse((res) => {
      if (new URL(res.url()).pathname !== path || res.request().method() !== 'POST') return false
      const body = res.request().postDataJSON()
      return op === 'join' ? !!body.invite : body.type === 'webAccount' && body.op === op
    }),
    page.locator(selector).click(),
  ])
  assert.ok(statuses.includes(response.status()), op + ' returned ' + response.status())
  return response.json()
}

async function account(page) {
  await page.locator('.sync-state.live').waitFor()
  await page.locator('.nav-item').filter({ hasText: '我的' }).click()
  await page.locator('.account .my-showcase').waitFor()
}

async function login(page, secret, valid = true) {
  await page.locator('.login-mode').click()
  await page.locator('.web-username').fill(username)
  const field = page.locator('.web-password')
  assert.equal(await field.getAttribute('type'), 'password')
  assert.equal(await field.getAttribute('autocomplete'), 'current-password')
  await field.fill(secret)
  await checkLayout(page, 'password sign-in')
  const result = await submit(
    page,
    '.gate-submit.web-login-submit',
    'signIn',
    valid ? [200] : [400, 401, 403],
  )
  if (!valid) {
    await page.locator('.gate-error').waitFor()
    assert.ok(!result.token && !result.state)
    await checkLayout(page, 'invalid password')
  }
  return result
}

async function exercise(viewport) {
  const mobile = viewport.width === 320
  const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
  const { origin } = site
  const sensitive = [password, replacement]
  const diagnostics = []
  let pageErrors = 0

  async function open() {
    const page = await browser.newPage({
      viewport,
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    })
    page.setDefaultTimeout(10000)
    page.on('pageerror', () => pageErrors++)
    page.on('console', (msg) => diagnostics.push(msg.text()))
    page.on('request', (req) => diagnostics.push(decodeURIComponent(req.url())))
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.routeWebSocket(
      (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
      (ws) => ws.close(),
    )
    // Capture the copy request only in this isolated page. Never touch the system clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (code) => {
            window.copiedCode = code
          },
        },
      })
    })
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    await page.locator('.login-mode').waitFor()
    return page
  }

  async function checkPrivacy(page, stage) {
    const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, document.cookie]))
    const visible = await page.locator('body').innerText()
    const observed = [storage, visible, page.url(), ...diagnostics].join('\n').toLowerCase()
    assert.ok(!sensitive.some((value) => observed.includes(value.toLowerCase())), stage + ' exposed a secret')
  }

  async function receipt(page, op) {
    const result = await submit(page, '.account-security-submit', op)
    const code = (await page.locator('.recovery-code').innerText()).trim()
    assert.ok(/^[a-f0-9]{32}$/.test(clean(code)) && clean(code) === clean(result.backup), 'wrong receipt')
    assert.ok(!sensitive.includes(clean(code)), 'backup was reused')
    sensitive.push(code, clean(code))
    await checkLayout(page, op + ' receipt')
    await page.locator('.recovery-copy').click()
    await page.locator('.copy-status').waitFor()
    assert.ok(await page.evaluate((value) => window.copiedCode === value, code), 'copy mismatch')
    await page.locator('.recovery-done').click()
    await page.locator('.account-password').waitFor()
    assert.equal(await page.locator('.recovery-code').count(), 0)
    await checkPrivacy(page, op)
    await page.locator('.account-security-close').click()
    await page.locator('.account-security-dialog').waitFor({ state: 'hidden' })
    return code
  }

  try {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    const [invite] = await webInvites(site, 1)
    const page = await open()
    await page.locator('.gate-code input').fill(invite)
    await page.locator('.gate-name input').fill('本机读书会成员')
    await page.locator('.policy-consent').click()
    await checkLayout(page, 'join')
    const joined = await submit(page, '.gate-submit', 'join')
    assert.equal(joined.state.me.role, 'member')
    assert.notEqual(joined.state.me.webLoginSet, true)
    const memberId = joined.state.me.id
    await page.locator('.sync-state.live').waitFor()
    await page.locator('.account-hint-open').click()
    await page.locator('.account-setup').click()
    const dialog = page.locator('.account-security-dialog')
    await dialog.locator('input[name=username]').fill(username)
    for (const name of ['password', 'confirmPassword']) {
      const field = dialog.locator('input[name=' + name + ']')
      assert.equal(await field.getAttribute('type'), 'password')
      await field.fill(password)
    }
    await checkLayout(page, 'setup')
    const backup = await receipt(page, 'setup')

    const peer = await open()
    await peer.locator('.login-mode').click()
    await peer.locator('.web-code-mode').click()
    await peer.locator('.gate-code input').waitFor()
    await checkLayout(peer, 'one-time code')
    await peer.locator('.web-password-mode').click()
    const signedIn = await login(peer, password)
    assert.equal(signedIn.state.me.id, memberId)
    assert.equal(signedIn.state.me.webLoginSet, true)
    assert.equal(await peer.locator('.account-hint-open').count(), 0)
    await account(peer)
    await peer.locator('.account-security-open').waitFor()
    await page.locator('.account-security-open').click()
    await dialog.locator('.device-revoke').waitFor()
    await checkLayout(page, 'device list')
    await dialog.locator('.devices-revoke-others').click()
    await checkLayout(page, 'device confirmation')
    await submit(page, '.device-revoke-confirm', 'revoke')
    await dialog.locator('.account-password').waitFor()
    assert.equal(await dialog.locator('.device-row').count(), 1)
    assert.equal(await dialog.locator('.device-revoke').count(), 0)
    await page.locator('.account-security-close').click()
    await peer.reload({ waitUntil: 'domcontentloaded' })
    await peer.locator('.login-mode').waitFor()
    await checkPrivacy(peer, 'revoked session')

    await peer.locator('.login-mode').click()
    await peer.locator('.web-forgot').click()
    await peer.locator('.web-recovery-code').fill(backup)
    await peer.locator('.web-new-password').fill(replacement)
    await peer.locator('.web-confirm-password').fill(replacement)
    await checkLayout(peer, 'recovery')
    const recovered = await submit(peer, '.gate-submit.web-recover-submit', 'recover')
    assert.equal(recovered.state.me.id, memberId)
    assert.ok(!recovered.backup)
    await peer.locator('.uni-modal__btn_primary').click()
    await account(peer)
    await peer.locator('.account-security-open').click()
    await peer.locator('.account-backup').filter({ hasText: '领取' }).click()
    await peer.locator('input[name=currentPassword]').fill(replacement)
    await checkLayout(peer, 'replace backup')
    await receipt(peer, 'rotate')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await login(page, password, false)
    await checkPrivacy(page, 'rejected old password')
    assert.equal((await login(page, replacement)).state.me.id, memberId)
    await account(page)
    await page.locator('.sign-out').click()
    await page.locator('.uni-modal__btn_primary').waitFor()
    await checkLayout(page, 'sign out')
    await page.locator('.uni-modal__btn_primary').click()
    await page.locator('.login-mode').waitFor()
    await checkPrivacy(page, 'sign out')
    await checkPrivacy(peer, 'recovery complete')
    assert.equal(pageErrors, 0)
    console.log(
      'PASS',
      viewport.width,
      'web account admission, setup, login, revocation, recovery and layout',
    )
  } finally {
    await Promise.all(browser.contexts().map((context) => context.close()))
    await site.close()
  }
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: [
    '--disable-background-networking',
    '--no-proxy-server',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ],
})
try {
  await exercise({ width: 1366, height: 900 })
  await exercise({ width: 320, height: 720 })
} finally {
  await browser.close()
}
