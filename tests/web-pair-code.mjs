// Three isolated browser profiles, real H5 and a disposable local Worker.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { webInvites } from './web-member-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const { origin } = site
const shots = process.env.DN_CODE_SHOTS
const name = '本机读书会成员'
const dialog = 'dialog.device-pair-dialog[open]'
const errors = []
let browser

async function open(width, standalone = false) {
  const mobile = width < 960
  const page = await browser.newPage({
    viewport: { width, height: mobile ? 720 : 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', () => errors.push('H5 page error'))
  await page.context().route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return route.continue()
    errors.push('External request blocked')
    return route.abort()
  })
  await page.routeWebSocket(
    (target) => target.href !== origin.replace('http:', 'ws:') + '/api/live',
    (ws) => {
      errors.push('Unexpected WebSocket blocked')
      ws.close()
    },
  )
  await page.exposeFunction('cameraRequested', () => errors.push('Unexpected camera request'))
  await page.addInitScript((standalone) => {
    Object.defineProperty(navigator, 'standalone', { value: standalone })

    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = async () => {
        await window.cameraRequested()
        throw new DOMException('No camera', 'NotAllowedError')
      }
    }
  }, standalone)
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.login-mode').waitFor()
  return page
}

async function check(page, stage) {
  const selectors = [
    '.gate .entrance',
    '.web-options',
    '.pair-start',
    '.browser-login',
    '.pair-code',
    '.pair-state',
    '.device-pair',
    dialog,
    '.pair-methods',
    '.device-generate',
    '.issued',
    '.device-code',
    '.pair-input',
    '.pair-submit',
    '.pair-pin',
    '.pair-regenerate',
    '.pair-summary',
    '.pair-error',
    '.pair-approve',
    '.pair-deny',
    '.pair-result',
    '.pair-dismiss',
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
  assert.equal(await page.locator('.pair-qr,.pair-scanner,.device-scan,.browser-login canvas').count(), 0)
  const guidance = await page.locator('.browser-login,.pair-start,.account .device,' + dialog).allInnerTexts()
  assert.ok(
    !guidance.some((text) => /扫码|扫一扫|二维码|摄像头/.test(text)),
    stage + ' still requires a camera',
  )
  if (shots) {
    await page.screenshot({
      path: join(shots, stage + '.png'),
      animations: 'disabled',
      style:
        '.pair-code,.pair-pin,.device-code { color: transparent !important; text-shadow: none !important }',
      mask: [page.locator('.pair-input:not(:placeholder-shown),.gate-code input:not(:placeholder-shown)')],
    })
  }
}

function reply(page, op) {
  const route = op.startsWith('pairCode') ? 'action' : 'login'
  return page.waitForResponse((res) => {
    if (res.url() !== origin + '/api/' + route || res.request().method() !== 'POST') return false
    const body = res.request().postDataJSON()
    return op === 'join' ? !!body.invite : body.type === 'identity' && body.op === op
  })
}

async function clickFor(page, selector, op) {
  const [response] = await Promise.all([reply(page, op), page.locator(selector).click()])
  return response
}

async function issue(phone, stage, regenerate = false) {
  await phone.bringToFront()
  const selector = regenerate ? dialog + ' .pair-regenerate' : '.account .device-pair'
  const response = await clickFor(phone, selector, 'pairCodeCreate')
  assert.ok(response.ok(), 'Could not issue a login code')
  const { grant, code: issued } = await response.json()
  const code = (await phone.locator(dialog + ' .pair-code').innerText()).trim()
  assert.ok(grant && code === issued && /^\d{6}$/.test(code), 'Missing grant or six-digit code')
  assert.equal(await phone.locator(dialog + ' input:visible').count(), 0)
  await check(phone, stage + '-code')
  return { grant, code }
}

async function entry(peer, stage, refresh = false) {
  await peer.bringToFront()
  if (refresh) {
    await peer.locator('.pair-refresh').click()
  } else {
    await peer.locator('.login-mode').click()
    await peer.locator('.pair-start').waitFor()
    await check(peer, stage + '-gate')
    await peer.locator('.pair-start').click()
  }
  const field = peer.locator('input.pair-input')
  await field.waitFor()
  assert.ok(!(await field.inputValue()), 'The previous login code was retained')
  assert.equal(await peer.locator('.pair-code,.pair-qr').count(), 0)
  await check(peer, stage + '-entry')
}

async function submit(peer, code) {
  await peer.bringToFront()
  await peer.locator('input.pair-input').fill(code)
  const response = await clickFor(peer, '.pair-submit', 'pairStart')
  const body = response.request().postDataJSON()
  assert.ok(body.mode === 'digits' && body.code === code, 'Expected the issued code in a digit login')
  return response
}

async function invalid(peer, code, stage) {
  const response = await submit(peer, code)
  assert.ok(
    response.status() >= 400 && response.status() < 500 && response.status() !== 429,
    'An invalid code should be rejected without starting a login',
  )
  await peer.locator('.pair-error').waitFor()
  await peer.locator('input.pair-input').waitFor()
  assert.equal(await peer.locator('.pair-pin,.nav-item,.web-desk').count(), 0)
  await check(peer, stage + '-error')
}

let lastStatusGrant
async function match(phone, peer, issued, device, stage) {
  const response = await submit(peer, issued.code)
  assert.ok(response.ok() && response.request().postDataJSON().device === device, 'Wrong device request')
  const { ticket, secret, pin, expiresAt, token, state } = await response.json()
  assert.ok(ticket && secret && expiresAt && !token && !state, 'Starting a request must not sign in')
  assert.ok(typeof pin === 'string' && /^\d{4}$/.test(pin), 'Missing four-digit comparison')
  assert.ok((await peer.locator('.pair-pin').innerText()).trim() === pin, 'Wrong guest comparison')
  assert.equal(await peer.locator('.browser-login input:visible').count(), 0)
  await check(peer, stage + '-waiting')

  await phone.bringToFront()
  const panel = phone.locator(dialog)
  const summary = await panel.locator('.pair-summary').innerText()
  assert.ok(lastStatusGrant === issued.grant, 'The phone did not poll the active grant')
  assert.ok(summary.includes(name) && summary.includes(device), 'Wrong account or target device')
  assert.ok((await panel.locator('.pair-pin').innerText()).trim() === pin, 'Comparison differs on phone')
  assert.equal(await panel.locator('input:visible').count(), 0)
  assert.equal(await panel.locator('.pair-methods').count(), 0, 'Do not switch while confirming a login')
  await panel.locator('.pair-approve').waitFor()
  await panel.locator('.pair-deny').waitFor()
  await check(phone, stage + '-summary')
}

async function cancel(phone, pc) {
  // If refreshing fails upstream, the old grant must still be explicitly retired.
  const failed = await issue(phone, 'failed-regeneration')
  const denyGeneration = async (route) => {
    if (route.request().postDataJSON().op === 'pairCodeCreate')
      return route.fulfill({ status: 429, json: { error: '稍后再试' } })
    return route.fallback()
  }
  await phone.route('**/api/action', denyGeneration)
  const retired = await clickFor(phone, dialog + ' .pair-regenerate', 'pairCodeCancel')
  assert.ok(retired.ok() && retired.request().postDataJSON().grant === failed.grant)
  await phone.locator(dialog + ' .pair-error').waitFor()
  await phone.unroute('**/api/action', denyGeneration)
  await phone.locator(dialog + ' .device-pair-close').click()
  const previous = await switchMethods(phone)
  const refreshed = await issue(phone, 'pc-regenerated', true)
  await entry(pc, 'pc')
  await invalid(pc, previous.code, 'pc-superseded')
  await match(phone, pc, refreshed, '电脑浏览器', 'pc-cancel')
  await pc.bringToFront()
  const abandoned = await clickFor(pc, '.pair-close', 'pairCancel')
  assert.ok(abandoned.ok(), 'Cancelling on the new device failed')
  await pc.locator('.pair-start').waitFor()
  assert.equal(await pc.locator('.pair-pin,.nav-item,.web-desk').count(), 0)
  await phone.bringToFront()
  const panel = phone.locator(dialog)
  if (await panel.isVisible()) await panel.locator('.device-pair-close').click()
  await panel.waitFor({ state: 'hidden' })

  const issued = await issue(phone, 'phone-cancel')
  await entry(pc, 'pc-return')
  await match(phone, pc, issued, '电脑浏览器', 'phone-cancel')
  const revoked = await clickFor(phone, dialog + ' .device-pair-close', 'pairCodeCancel')
  assert.ok(revoked.ok() && revoked.request().postDataJSON().grant === issued.grant, 'Wrong cancellation')
  await panel.waitFor({ state: 'hidden' })
  await pc.bringToFront()
  await pc.locator('.pair-refresh').waitFor()
  assert.equal(await pc.locator('.pair-pin,.nav-item,.web-desk').count(), 0)
}

async function decide(phone, peer, issued, approve, stage) {
  // The code and the matching PIN must not grant a session before the member acts.
  await peer.bringToFront()
  const pending = await (await reply(peer, 'pairPoll')).json()
  assert.ok(pending.status === 'pending' && !pending.token && !pending.state, 'Expected a pending guest')
  assert.equal(await peer.locator('.nav-item,.web-desk').count(), 0)
  await phone.bringToFront()
  const selector = dialog + (approve ? ' .pair-approve' : ' .pair-deny')
  const response = await clickFor(phone, selector, 'pairCodeDecision')
  const body = response.request().postDataJSON()
  assert.ok(
    response.ok() && body.grant === issued.grant && body.proof && body.approve === approve,
    'Decision did not match the current request',
  )
  const panel = phone.locator(dialog)
  await panel
    .locator('.pair-result')
    .filter({ hasText: approve ? '已确认' : '已拒绝' })
    .waitFor()
  await check(phone, stage + '-result')
  await panel.locator('.pair-dismiss').click()
  await panel.waitFor({ state: 'hidden' })
  await peer.bringToFront()
  if (approve) {
    await peer.locator('.sync-state.live').waitFor()
  } else {
    await peer.locator('.pair-state').filter({ hasText: '拒绝' }).waitFor()
    assert.equal(await peer.locator('.nav-item,.web-desk').count(), 0)
    await check(peer, stage + '-refused')
  }
}

async function switchMethods(phone) {
  const panel = phone.locator(dialog)
  assert.equal(await phone.locator('.account .device-pair').count(), 1)
  assert.equal(await phone.locator('.account .device').count(), 0, 'No second card below the history')
  const initial = await issue(phone, 'default-320')
  assert.equal(await panel.locator('.pair-method-6').getAttribute('aria-pressed'), 'true')
  const revoked = await clickFor(phone, dialog + ' .pair-method-12', 'pairCodeCancel')
  assert.ok(revoked.ok() && revoked.request().postDataJSON().grant === initial.grant)
  assert.equal(await panel.locator('.pair-method-12').getAttribute('aria-pressed'), 'true')
  assert.equal(await panel.locator('.pair-code,.device-code').count(), 0)
  await check(phone, 'direct-320')
  await panel.locator('.device-generate').click()
  const issued = panel.locator('.device-code')
  assert.ok(/^[A-F0-9]{12}$/.test((await issued.innerText()).trim()))
  await check(phone, 'direct-issued-320')

  // Exercise copy without putting a test credential on the system clipboard.
  await phone.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value) {
          if (value !== document.querySelector('.device-code').textContent.trim()) throw Error('Wrong code')
        },
      },
    })
  })
  await panel.locator('.device-copy').click()
  await panel.locator('.device-feedback').filter({ hasText: '已复制' }).waitFor()
  await phone.evaluate(() => delete navigator.clipboard)
  const fresh = await clickFor(phone, dialog + ' .pair-method-6', 'pairCodeCreate')
  const { grant, code } = await fresh.json()
  assert.ok(fresh.ok() && grant && grant !== initial.grant && code !== initial.code)
  assert.ok((await panel.locator('.pair-code').innerText()).trim() === code)
  assert.equal(await panel.locator('.device-code,.device-generate,.device-feedback').count(), 0)
  await check(phone, 'pc-original-code')
  return { grant, code }
}

async function verifySession(page, memberId) {
  // End the old document so its live refresh cannot satisfy the new session check.
  await page.goto('about:blank')
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === origin + '/api/state' && r.status() === 200),
    page.goto(origin, { waitUntil: 'domcontentloaded' }),
  ])
  const { me } = (await response.json()).state
  assert.ok(me.active && me.id === memberId && me.name === name, 'Unexpected session after reload')
}

async function memberPhone(invite, width) {
  const phone = await open(width, true)
  await phone.locator('.join-mode').click()
  await phone.locator('.gate-code input').fill(invite)
  await phone.locator('.gate-name input').fill(name)
  await phone.locator('.policy-consent').click()
  const joined = await clickFor(phone, '.gate-submit', 'join')
  const { me } = (await joined.json()).state
  assert.equal(me.role, 'member')
  await phone.locator('.sync-state.live').waitFor()
  await phone.locator('.nav-item').filter({ hasText: '我的' }).click()
  await phone.locator('.account .device-pair').scrollIntoViewIfNeeded()
  return { phone, me }
}

async function delayedCode(invite) {
  const { phone } = await memberPhone(invite, 390)
  const panel = phone.locator(dialog)
  const generate = panel.locator('.device-generate')
  const held = Promise.withResolvers()
  await phone.route('**/api/action', (route) => {
    if (route.request().postDataJSON().type === 'deviceCode') held.resolve(route)
    else return route.continue()
  })
  await issue(phone, 'slow-390')
  await panel.locator('.pair-method-12').click()
  await generate.click()
  const request = await held.promise
  await panel.locator('.pair-method-6').click()
  await panel.locator('.pair-code').waitFor()
  await panel.locator('.pair-method-12').click()
  assert.ok(await generate.evaluate((button) => button.hasAttribute('disabled')))
  await phone.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  await issue(phone, 'reopen-390')
  await panel.locator('.pair-method-12').click()
  assert.ok(await generate.evaluate((button) => button.hasAttribute('disabled')))
  await request.continue()
  await panel.locator('.device-generate:not([disabled])').waitFor()
  assert.equal(await phone.locator('.device-code').count(), 0, 'Late code leaked into reopened dialog')
  await phone.context().close()
}

try {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  if (shots) mkdirSync(shots, { recursive: true })
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--disable-background-networking',
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const [invite, slowInvite] = await webInvites(site, 2)
  await delayedCode(slowInvite)
  const { phone, me } = await memberPhone(invite, 320)
  await check(phone, 'standalone-320-account')

  phone.on('request', (request) => {
    if (request.url() !== origin + '/api/action' || request.method() !== 'POST') return
    const body = request.postDataJSON()
    if (body.type === 'identity' && body.op === 'pairCodeStatus') lastStatusGrant = body.grant
  })

  const pc = await open(1360)
  await cancel(phone, pc)
  await entry(pc, 'pc-after-cancel', true)
  const refused = await issue(phone, 'deny-320')
  await match(phone, pc, refused, '电脑浏览器', 'deny-320')
  await decide(phone, pc, refused, false, 'deny-320')
  await entry(pc, 'pc-after-denial', true)
  const desktop = await issue(phone, 'approve-320')
  await match(phone, pc, desktop, '电脑浏览器', 'approve-320')
  await decide(phone, pc, desktop, true, 'approve-320')

  await phone.setViewportSize({ width: 375, height: 812 })
  const mobile = await open(320)
  await entry(mobile, 'mobile-320')
  // A completed grant cannot be claimed by a fresh, isolated profile.
  await invalid(mobile, desktop.code, 'mobile-replay')
  // Use native modal behavior above and the open-attribute fallback on this attempt.
  await phone.evaluate(() => {
    const proto = HTMLDialogElement.prototype
    for (const key of ['showModal', 'open', 'close']) delete proto[key]
  })
  const other = await issue(phone, 'approve-375')
  for (const key of ['Tab', 'Tab', 'Shift+Tab']) {
    await phone.keyboard.press(key)
    assert.equal(await phone.locator(dialog + ' :focus').count(), 1)
  }
  await match(phone, mobile, other, '手机浏览器', 'approve-375')
  await decide(phone, mobile, other, true, 'approve-375')
  for (const page of [pc, mobile, phone]) await verifySession(page, me.id)
  assert.deepEqual(errors, [])
  console.log(
    'PASS H5 6/12-digit switch, slow request, wrong code, cancel, deny, PC and mobile approval, 320/375/390px',
  )
} catch (error) {
  console.error(
    String(error.stack)
      .replace(/[a-f0-9]{6,}|\d{4,}/gi, '[private]')
      .slice(0, 1200),
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
