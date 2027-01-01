// Real H5 pages, rendered QR pixels and a disposable Worker. No production credentials or network.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { PhotonImage } from '@cf-wasm/photon'
import jsQR from 'jsqr'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const { origin } = site
const errors = []
const show = (p, selector) => p.locator(selector).first().waitFor({ state: 'visible' })
const account = (p) => p.locator('.nav-item').filter({ hasText: '我的' }).click()
const tap = (p, text) => p.getByText(text, { exact: true }).click()
const name = '动态入驻示例'
const applicant = '固定码入驻示例'
let browser

async function open(url = origin, mobile = true, existing, useClock = false) {
  assert.equal(new URL(url).origin, origin)
  const context =
    existing ||
    (await browser.newContext({
      viewport: mobile ? { width: 375, height: 812 } : { width: 1360, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      serviceWorkers: 'block',
    }))
  const p = await context.newPage()
  if (useClock) await p.clock.install()
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Content Security Policy'))
      errors.push(message.text().slice(0, 150))
  })
  await p.route('**/*', (route) => {
    const target = new URL(route.request().url())
    if (target.origin === origin || ['blob:', 'data:'].includes(target.protocol)) return route.continue()
    errors.push('External request blocked')
    return route.abort()
  })
  await p.routeWebSocket(
    (target) => target.href !== origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await p.goto(url, { waitUntil: 'domcontentloaded' })
  return p
}

async function capture(p, label) {
  const overflow = await p.evaluate(() => {
    const selectors = [
      '.admin',
      '.admission-desk',
      '.venue-display',
      '.venue-form',
      '.venue-caption',
      '.venue-more',
      '.venue-qr',
      '.application',
      '.access-page',
      '.access-page .content',
      '.venue-kind',
      '.venue-modes',
      '.access-back',
      '.access-recover',
      '.venue-submit',
      '.venue-pending',
      '.venue-joined',
      '.pair',
      '.pair-approve',
      '.browser-login',
      '.pair-start',
      '.pair-input',
      '.pair-submit',
      '.device-pair-dialog',
      '.pair-summary',
      '.pair-code',
      '.pair-pin',
      '.gate.shared',
      '.access-home',
    ]
    return [document.documentElement, ...document.querySelectorAll(selectors.join(','))]
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect()
        return width && (left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
      })
      .map((el) => el.className || el.tagName)
  })
  await p.screenshot({ path: '.qa/identity-' + label + '.png', animations: 'disabled', fullPage: true })
  assert.deepEqual(overflow, [], 'Horizontal overflow on ' + label + ' in ' + overflow.join(', '))
}

// A URL in the DOM or in an API response cannot establish that the displayed QR is scannable.
async function scanVenue(p) {
  const qr = p.locator('.venue-qr .access-qr')
  await qr.locator('canvas').waitFor()
  const png = PhotonImage.new_from_byteslice(await qr.screenshot({ animations: 'disabled' }))
  try {
    const pixels = new Uint8ClampedArray(png.get_raw_pixels())
    const code = jsQR(pixels, png.get_width(), png.get_height(), { inversionAttempts: 'dontInvert' })
    assert.ok(code, 'Could not decode rendered venue QR')
    const prefix = origin + '/#/pages/access?join='
    assert.ok(code.data.startsWith(prefix) && /^[a-f0-9]{32}$/.test(code.data.slice(prefix.length)))
    return code.data
  } finally {
    png.free()
  }
}

async function create(admin, mode, label, limit) {
  await admin.locator('.mode.' + mode).click()
  await admin.locator('.venue-label input').fill(label)
  await admin.locator('.venue-limit input').fill(String(limit))
  await admin.locator('.venue-hours input').fill('3')
  await admin.locator('.venue-create').click()
  await admin.locator('.venue-display .headline').filter({ hasText: label }).waitFor()
  const url = await scanVenue(admin)
  assert.equal(await admin.locator('.venue-copy').count(), mode === 'review' ? 1 : 0)
  await capture(admin, 'admin-' + mode)
  await admin.locator('.venue-display .expand').click()
  await show(admin, '.poster.large')
  assert.equal(await admin.locator('.admission-desk .queue, .admission-desk .side').count(), 0)
  await capture(admin, 'display-' + mode)
  assert.equal(await scanVenue(admin), url)
  if (mode === 'dynamic') {
    await admin.setViewportSize({ width: 375, height: 812 })
    await capture(admin, 'display-mobile')
    assert.equal(await scanVenue(admin), url)
    await admin.setViewportSize({ width: 1360, height: 900 })
  }
  await admin.locator('.venue-display .expand').click()
  if (mode === 'review') {
    // Use the real isolated print document, intercept only the OS print dialog.
    await admin.evaluate(() => {
      const append = document.body.appendChild
      document.body.appendChild = function (node) {
        const element = append.call(this, node)
        if (node instanceof HTMLIFrameElement) {
          node.contentWindow.print = () => {
            node.dataset.printed = 'true'
          }
          document.body.appendChild = append
        }
        return element
      }
    })
    await admin.locator('.venue-print').click()
    const sheet = admin.locator('iframe[data-printed=true]')
    await sheet.waitFor({ state: 'attached' })
    const printed = await sheet.evaluate((frame) => {
      const doc = frame.contentDocument
      return {
        text: doc.body.textContent,
        same:
          doc.querySelector('canvas').toDataURL() === document.querySelector('.venue-qr canvas').toDataURL(),
      }
    })
    assert.ok(printed.same && printed.text.includes(label) && printed.text.includes('有效期至'))
    assert.doesNotMatch(printed.text, /入驻测试管理员|动态入驻示例|申请队列/)
    await sheet.evaluate((frame) => frame.contentWindow.dispatchEvent(new Event('afterprint')))
    assert.equal(await sheet.count(), 0)
  }
  return url
}

// Reload through the normal app startup to prove that a durable session was actually established.
async function profile(p, expected) {
  await show(p, '.nav-item')
  // End the current document first. A live refresh during reload can otherwise
  // satisfy waitForResponse with the old, already discarded response body.
  await p.goto('about:blank')
  const [response] = await Promise.all([
    p.waitForResponse((r) => r.url() === origin + '/api/state' && r.status() === 200),
    p.goto(origin, { waitUntil: 'domcontentloaded' }),
  ])
  const { me } = (await response.json()).state
  assert.ok(me.active && me.role === 'member' && me.id && me.name === expected)
  await account(p)
  await p.locator('.profile .identity').filter({ hasText: expected }).waitFor()
  assert.equal(await p.locator('.management').count(), 0)
  return me
}

async function directJoin(url) {
  const phone = await open(url)
  await show(phone, '.venue-form')
  await phone.locator('.venue-name input').fill(name)
  await phone.locator('.access-recover').click()
  await show(phone, '.gate.embedded .web-username')
  await phone.locator('.gate.embedded .web-code-mode').click()
  await show(phone, '.gate.embedded .gate-code')
  assert.equal(await phone.locator('.gate-name,.pair-start,.venue-submit').count(), 0)
  await phone.locator('.access-back').click()
  assert.equal(await phone.locator('.venue-name input').inputValue(), name)
  await tap(phone, '短期体验')
  await phone.locator('.venue-bio textarea').fill('一起交流产品设计')
  await phone.locator('.policy-consent').click()
  await phone.locator('.venue-tags input').fill('一，二，三，四，五，六，七')
  await phone.locator('.venue-submit').click()
  await show(phone, '.access-error')
  await phone.locator('.venue-tags input').fill('设计，摄影、设计')
  await phone.locator('.venue-tags input').blur()
  await phone.locator('.access-error').waitFor({ state: 'hidden' })
  await phone.locator('.venue-submit').click()
  await phone.locator('.venue-joined').filter({ hasText: '入驻成功' }).waitFor()
  await capture(phone, 'joined-mobile')
  await phone.reload()
  await phone.locator('.venue-joined').filter({ hasText: name }).waitFor()
  assert.equal(await phone.locator('.venue-submit').count(), 0)
  await phone.locator('.access-home').click()
  const me = await profile(phone, name)
  assert.equal(me.bio, '一起交流产品设计')
  assert.deepEqual(me.tags, ['设计', '摄影'])
  const full = await open(url)
  await full.locator('.access-error').filter({ hasText: '已满' }).waitFor()
  assert.equal(await full.locator('.venue-submit').count(), 0)
  await full.context().close()
  console.log('PASS dynamic QR, existing account recovery, profile, repeated scan and capacity limit')
  return { phone, id: me.id }
}

// Do not let a visitor start an application while an earlier login may still succeed.
async function submitSlowLogin(guest, fail = false) {
  const release = Promise.withResolvers()
  await guest.route(
    '**/api/login',
    async (route) => {
      await release.promise
      if (fail) await route.fulfill({ status: 400, json: { error: '测试登录失败' } })
      else await route.continue()
    },
    { times: 1 },
  )
  try {
    await Promise.all([guest.waitForRequest('**/api/login'), guest.locator('.gate-submit').click()])
    await show(guest, '.access-back[disabled]')
    await guest.locator('.access-back').dispatchEvent('click')
    assert.equal(await guest.locator('.venue-submit').count(), 0)
  } finally {
    release.resolve()
  }
}

async function checkAdmissionViewport(guest, width, height) {
  await guest.setViewportSize({ width, height })
  // uni-app recalculates rpx after the resize event. The first layout may still
  // use the preceding viewport's font size, especially on a busy test machine.
  await guest.waitForFunction(
    ([w, h]) => {
      const rect = document.querySelector('.venue-submit')?.getBoundingClientRect()
      return innerWidth === w && innerHeight === h && rect?.height > 0 && rect.top >= 0 && rect.bottom <= h
    },
    [width, height],
  )
  const button = await guest.locator('.venue-submit').boundingBox()
  assert.ok(button && button.y >= 0 && button.y + button.height <= height)
}

async function reviewJoin(admin, url) {
  const guest = await open(url, true, undefined, true)
  await guest.locator('.venue-submit').filter({ hasText: '提交入驻申请' }).waitFor()
  assert.equal(await guest.locator('.web-login,.gate-code,.venue-bio,.venue-tags').count(), 0)
  await capture(guest, 'join-mobile')
  await checkAdmissionViewport(guest, 320, 568)
  await capture(guest, 'join-compact')
  await guest.setViewportSize({ width: 1360, height: 880 })
  const art = await guest.locator('.venue-banner').boundingBox()
  const form = await guest.locator('.venue-form').boundingBox()
  assert.ok(
    art && form && art.x + art.width <= form.x,
    'Desktop admission should sit beside the illustration',
  )
  await capture(guest, 'join-desktop')
  await guest.setViewportSize({ width: 375, height: 812 })
  // A previous visitor on this device must not divert a paper scan into login.
  for (const marker of ['dn-had-member', 'dn-choose-identity']) {
    await guest.evaluate((key) => {
      localStorage.removeItem('dn-had-member')
      localStorage.setItem(key, 'true')
    }, marker)
    await guest.reload()
    await show(guest, '.venue-name')
    assert.equal(await guest.locator('.web-login,.gate-code').count(), 0)
    assert.equal(await guest.locator('.access-back').getAttribute('aria-pressed'), 'true')
  }
  await checkAdmissionViewport(guest, 360, 690)
  await guest.locator('.venue-name input').fill(applicant)
  await tap(guest, '日常办公')
  await guest.locator('.access-recover').click()
  await guest.locator('.gate.embedded .web-code-mode').click()
  await show(guest, '.gate-code')
  await capture(guest, 'member-login')
  const back = await guest.locator('.access-back').boundingBox()
  assert.ok(back && back.y < (await guest.locator('.gate-code').boundingBox()).y)
  await guest.locator('.gate-code input').fill('1'.repeat(12))
  await submitSlowLogin(guest, true)
  await show(guest, '.gate-error')
  await guest.locator('.access-back').click()
  assert.equal(await guest.locator('.venue-name input').inputValue(), applicant)
  assert.equal(await guest.locator('.venue-kind.chosen').count(), 1)
  await guest.locator('.venue-more').click()
  await guest.locator('.venue-tags input').fill('一，二，三，四，五，六，七')
  await guest.locator('.venue-more').click()
  await guest.locator('.venue-submit').click()
  await guest.locator('.access-error').filter({ hasText: '最多添加' }).waitFor()
  await guest.locator('.venue-tags input').fill('独立开发，骑行')
  await guest.locator('.venue-more').click()
  await guest.locator('.venue-submit').click()
  await guest.locator('.access-error').filter({ hasText: '请先阅读' }).waitFor()
  await guest.locator('.policy-consent').click()
  await guest.locator('.venue-submit').click()
  await show(guest, '.venue-pending')
  await capture(guest, 'pending-mobile')
  await guest.reload()
  await show(guest, '.venue-pending')
  assert.equal(await guest.locator('.venue-submit,.nav-item,.venue-joined').count(), 0)
  await guest.locator('.access-home').click()
  await guest.locator('.pending-application').click()
  await show(guest, '.venue-pending')
  await admin.locator('.venue-refresh:not([disabled])').click()
  const row = admin.locator('.application').filter({ hasText: applicant })
  await row.waitFor()
  assert.equal(await row.count(), 1)
  await capture(admin, 'admin-queue')
  await row.locator('.approve').click()
  await row.waitFor({ state: 'detached' })
  await guest.locator('.venue-joined').filter({ hasText: '入驻成功' }).waitFor()
  await guest.locator('.access-home').click()
  const me = await profile(guest, applicant)
  assert.deepEqual(me.tags, ['独立开发', '骑行'])
  await admin.locator('.venue-stop').click()
  await admin.locator('.uni-modal__btn_primary').click()
  await show(admin, '.venue-create')
  const stopped = await open(url)
  await stopped.locator('.access-error').filter({ hasText: '停用' }).waitFor()
  assert.equal(await stopped.locator('.venue-submit').count(), 0)
  await stopped.context().close()
  console.log('PASS review QR, pending recovery by reload and gate, approval, automatic login and stop')
  return guest
}

async function recoverAfterVenueExpiry(url, { phone, id }) {
  await phone.locator('.account .device-pair').click()
  const panel = phone.locator('dialog.device-pair-dialog[open]')
  await panel.locator('.pair-code').waitFor()
  assert.equal(await panel.locator('.device-generate').count(), 0)
  await panel.locator('.pair-method-12').click()
  const generate = panel.locator('.device-generate')
  await generate.waitFor()
  assert.equal(await panel.locator('.pair-code,.device-code').count(), 0)
  await generate.click()
  const code = (await panel.locator('.device-code').innerText()).trim()
  assert.ok(/^[A-F0-9]{12}$/.test(code))
  const guest = await open(url, true, undefined, true)
  await guest.locator('.access-recover').click()
  await guest.locator('.gate.embedded .web-code-mode').click()
  const input = guest.locator('.gate.embedded .gate-code input')
  await input.fill(code.slice(0, 6))
  // Advance only the browser's clock. The original device code is still
  // valid on the Worker and must be redeemed there, independently of admission.
  await guest.clock.fastForward('03:00:00')
  assert.equal(await input.inputValue(), code.slice(0, 6))
  await input.fill(code)
  await submitSlowLogin(guest)
  await guest.locator('.venue-joined').filter({ hasText: name }).waitFor()
  assert.equal(await guest.locator('.venue-pending,.venue-submit,.venue-modes').count(), 0)
  await guest.locator('.access-home').click()
  assert.equal((await profile(guest, name)).id, id)
  await guest.context().close()
  const back = await open(url, true, undefined, true)
  await back.locator('.access-recover').click()
  await back.clock.fastForward('03:00:00')
  await back.locator('.access-back').click()
  await show(back, '.access-result')
  assert.equal(await back.locator('.venue-submit').count(), 0)
  await back.context().close()
  console.log('PASS venue expiry preserves device login but blocks returning to the expired form')
  // Keep the issued code on screen so the next login exercises regeneration.
  return panel
}

async function clearDraftAfterSync(url, panel) {
  const guest = await open(url)
  await guest.locator('.venue-more').click()
  const draft = [
    ['.venue-name input', '前一位申请人'],
    ['.venue-bio textarea', '本次填写的简介'],
    ['.venue-tags input', '设计，创作'],
  ]
  for (const [selector, value] of draft) await guest.locator(selector).fill(value)
  await tap(guest, '日常办公')
  await guest.locator('.access-recover').click()
  await guest.locator('.access-back').click()
  for (const [selector, value] of draft) assert.equal(await guest.locator(selector).inputValue(), value)
  assert.equal(await guest.locator('.venue-kind.chosen').count(), 1)
  await guest.route('**/api/state', (route) => route.abort('internetdisconnected'))
  const sibling = await open(origin, true, guest.context())
  const phone = panel.page()
  const previous = await panel.locator('.device-code').textContent()
  await panel.locator('.device-generate').click()
  await phone.waitForFunction((old) => {
    const code = document.querySelector('dialog.device-pair-dialog[open] .device-code')?.textContent
    return code && code !== old
  }, previous)
  const code = (await panel.locator('.device-code').innerText()).trim()
  assert.ok(/^[A-F0-9]{12}$/.test(code))
  await panel.locator('.device-pair-close').click()
  await phone.locator('.device-code').waitFor({ state: 'detached' })
  await sibling.locator('.login-mode').click()
  await sibling.locator('.web-code-mode').click()
  await sibling.locator('.gate-code input').fill(code)
  await sibling.locator('.gate-submit').click()
  await show(guest, '.gate-offline')
  await account(sibling)
  await sibling.locator('.sign-out').click()
  await sibling.locator('.uni-modal__btn_primary').click()
  await show(guest, '.venue-form')
  assert.equal(await guest.locator('.venue-bio,.venue-tags').count(), 0)
  await guest.locator('.venue-more').click()
  for (const [selector] of draft) assert.equal(await guest.locator(selector).inputValue(), '')
  assert.equal(await guest.locator('.venue-kind.chosen').count(), 0)
  await guest.context().close()
  console.log('PASS guest draft survives recovery mode but is cleared on cross-tab login and failed sync')
}

async function simultaneousTabs(code, legacy = false, otherCode = code) {
  const first = await open(origin, false)
  const second = await open(origin, false, first.context())
  const lagging = !legacy && (await open(origin, false, first.context()))
  const release = Promise.withResolvers()
  const snapshot = Promise.withResolvers()
  if (lagging) {
    await show(lagging, '.gate-submit')
    await lagging.route(
      '**/api/state',
      async (route) => {
        // Deliver an actual authenticated snapshot only after a newer logout.
        const response = await route.fetch({ maxRedirects: 0 })
        snapshot.resolve(response.status())
        await release.promise
        await route.fulfill({ response })
        await response.dispose()
      },
      { times: 1 },
    )
  }
  const pause = Promise.withResolvers()
  const sent = Promise.withResolvers()
  const sync = Promise.withResolvers()
  const finishSync = Promise.withResolvers()
  let exchanges = 0
  for (const [page, nickname] of [
    [first, '登录测试甲'],
    [second, '登录测试乙'],
  ]) {
    if (legacy) await page.evaluate(() => Object.defineProperty(navigator, 'locks', { value: undefined }))
    await page.locator('.gate-code input').fill(page === first ? code : otherCode)
    await page.locator('.gate-name input').fill(nickname)
    await page.locator('.policy-consent').click()
    await page.route('**/api/login', async (route) => {
      exchanges++
      if (page === first) {
        sent.resolve()
        await pause.promise
      }
      await route.continue()
    })
  }
  await second.route(
    '**/api/state',
    async (route) => {
      sync.resolve()
      await finishSync.promise
      if (legacy) await route.continue()
      else await route.abort('internetdisconnected')
    },
    { times: 1 },
  )
  await first.locator('.gate-submit').click()
  await Promise.race([
    sent.promise,
    first.waitForTimeout(2000).then(() => {
      throw Error('login never started')
    }),
  ])
  await second.locator('.gate-submit').click()
  await second.getByText('另一个页面正在登录，请稍后再试', { exact: true }).waitFor()
  pause.resolve()
  await Promise.race([
    sync.promise,
    second.waitForTimeout(4000).then(() => {
      throw Error('missing cross-tab refresh')
    }),
  ])
  await show(second, '.gate-sync')
  assert.equal(await second.locator('.gate-submit,.gate-code,.pair-start').count(), 0)
  finishSync.resolve()
  if (!legacy) {
    await show(second, '.gate-offline')
    assert.equal(await second.locator('.gate-submit,.gate-code,.pair-start,.nav-item').count(), 0)
    await capture(second, 'tab-retry')
    await second.locator('.gate-retry').filter({ hasText: '使用当前账号' }).click()
  }
  await show(second, '.nav-item')
  await show(first, '.nav-item')
  assert.equal(exchanges, 1, 'only one tab may spend an invitation')
  for (const page of [first, second]) {
    await account(page)
    await page.locator('.profile .identity').filter({ hasText: '登录测试甲' }).waitFor()
  }
  if (lagging) {
    await show(lagging, '.gate-sync')
    assert.equal(await Promise.race([snapshot.promise, lagging.waitForTimeout(3000)]), 200)
  }
  await second.locator('.sign-out').click()
  await second.locator('.uni-modal__btn_primary').click()
  await show(first, '.gate-submit')
  await show(second, '.gate-submit')
  assert.equal(await first.locator('.profile').count(), 0)
  if (lagging) {
    await show(lagging, '.gate-submit')
    const finished = lagging.waitForEvent('requestfinished', (r) => r.url() === origin + '/api/state')
    release.resolve()
    await finished
    await lagging.bringToFront()
    await lagging.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    assert.equal(await lagging.locator('.nav-item,.profile,.gate-offline').count(), 0)
    assert.ok(await lagging.locator('.gate-submit').isVisible())
  }
  await first.context().close()
  console.log(
    'PASS simultaneous login, slow state and logout synchronization',
    legacy ? 'IndexedDB' : 'Web Locks',
  )
}

async function enterPairCode(pc, phone) {
  await phone.locator('.account .device-pair').click()
  const panel = phone.locator('dialog.device-pair-dialog[open]')
  const code = (await panel.locator('.pair-code').innerText()).trim()
  assert.ok(/^\d{6}$/.test(code))
  const input = pc.locator('input.pair-input')
  await input.waitFor()
  assert.ok((await input.inputValue()) === '')
  assert.equal(await pc.locator('.pair-qr,.pair-code,.browser-login canvas,.pair-pin').count(), 0)
  await input.fill(code)
  const [started] = await Promise.all([
    pc.waitForResponse(
      (r) => r.url() === origin + '/api/login' && r.request().postDataJSON().op === 'pairStart',
    ),
    pc.locator('.pair-submit').click(),
  ])
  const request = started.request().postDataJSON()
  assert.ok(request.mode === 'digits' && request.code === code && request.device === '电脑浏览器')
  const { ticket, pin } = await started.json()
  assert.ok(ticket && /^\d{4}$/.test(pin) && (await pc.locator('.pair-pin').innerText()).trim() === pin)
  assert.equal(
    await pc.locator('.pair-qr,.browser-login canvas,.browser-login input,.nav-item,.web-desk').count(),
    0,
  )
  await panel.locator('.pair-summary').waitFor()
  assert.equal(await panel.locator('.pair-code,input').count(), 0)
  const text = await panel.locator('.pair-summary').innerText()
  assert.ok(text.includes(name) && text.includes('电脑浏览器'))
  assert.ok((await panel.locator('.pair-pin').innerText()).trim() === pin)
  return { panel, ticket }
}

async function decidePair(panel, approve) {
  await panel.locator(approve ? '.pair-approve' : '.pair-deny').click()
  await panel
    .locator('.pair-result')
    .filter({ hasText: approve ? '已确认' : '已拒绝' })
    .waitFor()
  await panel.locator('.pair-dismiss').click()
  await panel.waitFor({ state: 'hidden' })
}

async function withdrawBetweenPolls(sibling, { phone, id }) {
  // Reuse a real acceptance left by registration. Signing out keeps the privacy
  // page's withdrawal action available even when both tabs are now guests.
  await sibling.locator('.sign-out').click()
  await sibling.locator('.uni-modal__btn_primary').click()
  await sibling.locator('.gate .policy-privacy').click()
  await sibling.locator('.policy-withdraw').click()
  await show(sibling, '.uni-modal__btn_primary')
  const pc = await open(origin, false, sibling.context())
  await pc.setViewportSize({ width: 1360, height: 900 })
  await show(pc, '.pair-start')
  const isPoll = (r) => r.url() === origin + '/api/login' && r.postDataJSON()?.op === 'pairPoll'
  let polls = 0
  pc.on('request', (r) => {
    if (isPoll(r)) polls++
  })
  // Pause only the desktop context. Approve between polls so the next poll
  // could redeem the real ticket if the guest ignored the sibling's withdrawal.
  await pc.clock.pauseAt(new Date((await pc.evaluate(() => Date.now())) + 1000))
  await pc.locator('.pair-start').click()
  const pending = pc.waitForResponse((r) => isPoll(r.request()))
  const old = await enterPairCode(pc, phone)
  await pc.clock.runFor(3000)
  assert.equal((await (await pending).json()).status, 'pending')
  await decidePair(old.panel, true)
  await sibling.locator('.uni-modal__btn_primary').click()
  await pc.clock.runFor(500)
  await show(sibling, '.gate-submit')
  await pc.bringToFront()
  await pc.clock.runFor(6000)
  await show(pc, '.pair-refresh,.nav-item')
  assert.equal(polls, 1, 'Withdrawal must stop polling the approved ticket before redeeming it')
  assert.equal(await pc.locator('.pair-qr,.pair-pin,.nav-item,.web-desk').count(), 0)
  await show(pc, '.pair-refresh')
  await pc.clock.resume()
  await pc.locator('.pair-refresh').click()
  const fresh = await enterPairCode(pc, phone)
  assert.ok(fresh.ticket !== old.ticket, 'A new code must create a new login attempt')
  await decidePair(fresh.panel, true)
  await pc.bringToFront()
  assert.equal((await profile(pc, name)).id, id)
  await pc.context().close()
  console.log('PASS cross-tab withdrawal stops an approved six-digit login between polls and allows retry')
}

async function pair({ phone, id }) {
  const pc = await open(origin, false)
  await pc.locator('.login-mode').click()
  await show(pc, '.pair-start')
  await capture(pc, 'gate-desktop')
  await pc.locator('.pair-start').click()
  const first = await enterPairCode(pc, phone)
  await capture(pc, 'pair-desktop')
  await decidePair(first.panel, false)
  await pc.bringToFront()
  await pc.locator('.pair-state').filter({ hasText: '拒绝' }).waitFor()
  assert.equal(await pc.locator('.pair-pin,.nav-item,.web-desk').count(), 0)
  await pc.locator('.pair-refresh').click()
  const next = await enterPairCode(pc, phone)
  assert.ok(next.ticket !== first.ticket, 'Retry must replace the refused ticket')
  await capture(phone, 'confirm-mobile')
  await decidePair(next.panel, true)
  await pc.bringToFront()
  assert.equal((await profile(pc, name)).id, id)
  assert.equal((await profile(phone, name)).id, id)
  await pc.context().close()
  console.log(
    'PASS phone-issued six-digit login, matching PINs, refusal, retry and original member on both devices',
  )
}

// Older clients can still present a QR link. Exercise their guest protocol
// directly, keeping the real confirmation page and its member checks.
async function legacyPair({ phone, id }) {
  const login = async (op, fields) => {
    const response = await fetch(origin + '/api/login', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'identity', op, ...fields }),
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  for (const approve of [false, true]) {
    const { ticket, secret, pin } = await login('pairStart', { device: '电脑浏览器' })
    assert.ok(/^[a-f0-9]{32}$/.test(ticket) && /^\d{4}$/.test(pin))
    const url = origin + '/#/pages/access?pair=' + ticket
    if (!approve) {
      const guest = await open(url)
      await show(guest, '.gate.embedded .gate-submit')
      assert.equal(await guest.locator('.pair-approve,.pair-pin,.gate-name').count(), 0)
      await guest.context().close()
    }
    const confirm = await open(url, true, phone.context())
    await show(confirm, '.pair-approve')
    assert.ok((await confirm.locator('.pair-pin').innerText()).trim() === pin)
    const text = await confirm.locator('.pair .note').innerText()
    assert.ok(text.includes(name) && text.includes('电脑浏览器'))
    assert.equal((await login('pairPoll', { ticket, secret })).status, 'pending')
    if (approve) await capture(confirm, 'legacy-confirm-mobile')
    await confirm.locator(approve ? '.pair-approve' : '.pair-deny').click()
    await confirm
      .locator('.access-result')
      .filter({ hasText: approve ? '已确认' : '已拒绝' })
      .waitFor()
    await confirm.close()
    const result = await login('pairPoll', { ticket, secret })
    assert.equal(result.status, approve ? 'approved' : 'denied')
    if (approve) assert.equal(result.state.me.id, id)
    else assert.ok(!result.token)
  }
  assert.equal((await profile(phone, name)).id, id)
  console.log(
    'PASS legacy QR links, guest gate, four-digit match, rejection and approval by the original member',
  )
}

try {
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  mkdirSync('.qa', { recursive: true })
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const admin = await open(origin, false)
  await admin.locator('.gate-code input').fill(site.code)
  await admin.locator('.gate-name input').fill('入驻测试管理员')
  await admin.locator('.policy-consent').click()
  await admin.locator('.gate-submit').click()
  await account(admin)
  await admin.locator('.management').click()
  await tap(admin, '生成邀请码')
  const invite = (await admin.locator('.invitation .code').innerText()).trim()
  await tap(admin, '生成邀请码')
  await admin.locator('.uni-modal__btn_primary').click()
  await admin.waitForFunction(
    (old) => document.querySelector('.invitation .code')?.innerText?.trim() !== old,
    invite,
  )
  const otherInvite = (await admin.locator('.invitation .code').innerText()).trim()
  await simultaneousTabs(invite, false, otherInvite)
  // The second, valid invite was never submitted or consumed during recovery.
  await simultaneousTabs(otherInvite, true)
  await admin.bringToFront()
  await admin.locator('.admin .tab').filter({ hasText: '现场入驻' }).click()
  await show(admin, '.venue-create')
  await capture(admin, 'admin-create')
  const member = await directJoin(await create(admin, 'dynamic', '周末开放日', 1))
  await tap(admin, '新建入驻码')
  const paper = await create(admin, 'review', '前台申请登记', 2)
  const panel = await recoverAfterVenueExpiry(paper, member)
  await clearDraftAfterSync(paper, panel)
  const reviewer = await reviewJoin(admin, paper)
  await withdrawBetweenPolls(reviewer, member)
  await pair(member)
  await legacyPair(member)
  assert.deepEqual(errors, [])
  console.log('PASS local identity UI, rendered QR decoding and 375px / desktop layout')
} catch (error) {
  console.error(
    String(error.stack)
      .replace(/[a-f0-9]{12,}/gi, '[private]')
      .slice(0, 1100),
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
