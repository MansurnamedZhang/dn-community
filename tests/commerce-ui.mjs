// Built shared H5, two ordinary members, and a fresh loopback Worker per layout.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

let browser, layout, stage
const title = '周末手账小组'
const note = '请到场后向发起人支付材料费'
const product = '手工装订方格本'
const updated = '手工装订方格本 · 蓝色'
const contact = '示例联络号 paper-demo'
const updatedContact = '工坊新联络号 blue-demo'
const buyer = '纸艺小满'
async function visible(page, selector, hasText) {
  stage = 'waiting for ' + selector + ' ' + hasText
  await page.locator(selector).filter({ hasText }).waitFor()
}

async function invites(site) {
  async function post(path, input, token) {
    const response = await fetch(site.origin + '/api/' + path, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(input),
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const { token } = await post('login', { invite: site.code, name: '示例管理员' })
  const first = await post('action', { type: 'invite' }, token)
  const second = await post('action', { type: 'invite' }, token)
  return {
    first: first.invite,
    second: second.invite,
    hide: (entryId) => post('action', { type: 'setEventHidden', entryId, hidden: true, version: 0 }, token),
    logout: () => post('logout', {}, token),
  }
}

async function register(site, mobile, code, name) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  // Keep both clipboard paths inside the isolated test page, even if uni-app falls back to Copy.
  await context.addInitScript(() => {
    const writes = []
    window.commerceCopies = writes
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          writes.push(text)
        },
      },
    })
    const exec = document.execCommand.bind(document)
    document.execCommand = (command, ...args) => {
      if (command.toLowerCase() !== 'copy') return exec(command, ...args)
      writes.push(window.getSelection().toString())
      return true
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const client = { page, origin: site.origin, changes: 0, reads: new WeakMap(), errors: 0 }
  page.on('pageerror', () => client.errors++)
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      if (String(payload) === 'changed') client.changes++
    }),
  )
  page.on('request', (request) => {
    if (request.url() === site.origin + '/api/state') client.reads.set(request, client.changes)
  })
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(code)
  await page.locator('.gate-name input').fill(name)
  await page.locator('.policy-consent').click()
  const [login] = await Promise.all([
    page.waitForResponse(site.origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  assert.equal((await login.json()).state.me.role, 'member')
  await page.locator('.sync-state.live').waitFor()
  return client
}

async function copy(page, selector, expected) {
  stage = 'copy ' + selector
  const before = await page.evaluate(() => window.commerceCopies)
  assert.ok(Array.isArray(before))
  await page.locator(selector).click()
  await page.waitForFunction((count) => window.commerceCopies.length > count, before.length)
  assert.deepEqual(await page.evaluate(() => window.commerceCopies), [...before, expected])
}

// A manual refresh or an earlier in-flight read cannot satisfy this assertion.
async function submit(actor, selector, type, recipient) {
  stage = type + ' ' + selector
  const before = recipient?.changes
  const [response, read] = await Promise.all([
    actor.page.waitForResponse(
      (res) => res.url() === actor.origin + '/api/action' && res.request().postDataJSON().type === type,
    ),
    recipient?.page.waitForResponse((res) => recipient.reads.get(res.request()) > before),
    actor.page.locator(selector).click(),
  ])
  assert.equal(response.status(), 200)
  if (type === 'join') assert.equal(response.request().postDataJSON().agreeFeeFen, 3650)
  if (recipient) {
    assert.equal(read.status(), 200)
    return (await read.json()).state
  }
  return (await response.json()).state
}

async function capture(page, name, selector) {
  stage = 'screenshot ' + name
  await page.locator('uni-toast, .button-hover').first().waitFor({ state: 'hidden' })
  const target = page.locator(selector)
  await target.scrollIntoViewIfNeeded()
  const bounds = await target.boundingBox()
  const width = page.viewportSize().width
  assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  assert.doesNotMatch(await page.locator('body').innerText(), /access=|Bearer |dn_agent_|[a-f0-9]{24}/i)
  const suffix = name === 'showcase' ? '' : '-' + name
  await page.screenshot({ path: '.qa/commerce-' + layout + suffix + '.png', animations: 'disabled' })
}

async function confirm(actor, selector, type, recipient) {
  stage = 'confirm ' + type
  await actor.page.locator(selector).click()
  await visible(actor.page, '.uni-modal', '¥36.50')
  if (type === 'join') await capture(actor.page, 'join', '.uni-modal')
  return submit(actor, '.uni-modal__btn_primary', type, recipient)
}

async function eventFlow(host, guest, mobile, admin, closeOnly) {
  const a = host.page
  const b = guest.page
  stage = 'paid event composer'
  await a.locator(mobile ? '.no-event .primary' : '.hero-body').click()
  await a.locator('.headline input').fill(title)
  await a.locator('.body textarea').fill('一起装订一本手账，费用包含纸张、封面和工具。')
  await a.locator('.settings .field:not(.quota) input').first().fill('共享工坊')
  await a.locator('.quota input').fill('1')
  await a.locator('.fee-paid').click()
  await a.locator('.fee-input input').fill('36.50')
  await a.locator('.pay-note textarea').fill(note)
  await capture(a, 'fee', '.composer .pricing')
  const published = await submit(host, '.composer .publish', 'createEvent', guest)
  const event = published.entries.find((entry) => entry.title === title)
  assert.equal(event.feeFen, 3650)
  assert.equal('payNote' in event, false)
  await visible(a, '.paid-event .pay-note', note)
  if (!mobile) {
    const original = b.viewportSize()
    for (const width of [860, 959, 960, original.width]) {
      stage = 'check agenda price at ' + width + ' px'
      await b.setViewportSize({ width, height: original.height })
      const plan = b.locator(width < 960 ? '.poster .event-line' : '.side .plan').filter({ hasText: title })
      await plan.waitFor()
      assert.ok((await plan.innerText()).includes('¥36.50/人'), 'Missing agenda price at ' + width)
      assert.ok(!(await plan.innerText()).includes(note))
      assert.ok(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    }
    await b.setViewportSize(original)
  }
  await b
    .locator(mobile ? '.poster' : '.hero-body')
    .filter({ hasText: title })
    .click()
  await visible(b, '.paid-event .join', '¥36.50')
  assert.equal(await b.locator('.paid-event .pay-note, .paid-event .copy-note').count(), 0)
  assert.ok(!(await b.locator('.paid-event').innerText()).includes(note))
  await confirm(guest, '.paid-event .join', 'join', host)
  await visible(b, '.paid-event .pay-note', note)
  await visible(b, '.payment-status', '待付款')
  assert.deepEqual(await b.evaluate(() => window.commerceCopies), [])
  await copy(b, '.paid-event .copy-note', note)
  await a.locator('.toggle-payments').click()
  await visible(a, '.payment-row .payer', buyer)
  await visible(a, '.payment-row .payment-status', '待付款')
  if (closeOnly) {
    await a.locator('.schedule .cancel').click()
    await visible(a, '.uni-modal', '取消活动')
    await submit(host, '.uni-modal__btn_primary', 'cancel', guest)
    await visible(b, '.payment-status', '报名已关闭')
    await a.locator('.close-unpaid').click()
    await visible(a, '.uni-modal', '无法再补报')
    await a.locator('.uni-modal').getByText('取消', { exact: true }).click()
    await visible(b, '.report-late', '补报')
    const closed = await confirm(host, '.close-unpaid', 'closeUnpaid', guest)
    assert.equal(closed.entries.find((entry) => entry.id === event.id).payments?.length ?? 0, 0)
    await b.locator('.report-late').waitFor({ state: 'detached' })
    assert.equal(await a.locator('.close-unpaid').count(), 0)
    console.log('PASS canceling the dialog keeps the receipt, explicit no-payment confirmation closes it')
    return
  }
  await confirm(guest, '.report-payment', 'reportPayment', host)
  await visible(a, '.payment-row .payment-status', '已转账，待核实')
  await capture(a, 'reported', '.payment-row')
  await confirm(host, '.confirm-payment', 'confirmPayment', guest)
  await visible(b, '.payment-status', '已确认收款')
  const startTime = new Date(event.startsAt + 8 * 3600000).toISOString().slice(11, 16)
  await visible(b, '.paid-event .explain', new RegExp('北京时间 .+ ' + startTime + ' 前申请退款'))
  await confirm(guest, '.request-refund', 'requestRefund', host)
  await visible(a, '.payment-row .payment-status', '待退款')
  await visible(a, '.schedule .fact', '已报名 1 / 1 人')
  await capture(a, 'refund', '.payment-row')
  const refunded = await confirm(host, '.confirm-refund', 'confirmRefund', guest)
  const settled = refunded.entries.find((entry) => entry.id === event.id)
  assert.deepEqual(settled.attendees, [])
  assert.equal(settled.payments[0].status, 'refunded')
  assert.equal('payNote' in settled, false)
  await visible(a, '.payment-row .payment-status', '已退款')
  await visible(b, '.payment-status', '已退款')
  await visible(b, '.schedule .fact', '已报名 0 / 1 人')
  await visible(b, '.paid-event .join', '立即报名')
  assert.equal(await b.locator('.paid-event .pay-note, .paid-event .copy-note').count(), 0)
  await capture(b, 'released', '.paid-event')

  await confirm(guest, '.paid-event .join', 'join', host)
  await confirm(guest, '.report-payment', 'reportPayment', host)
  await visible(b, '.paid-event .explain', new RegExp('北京时间 .+ ' + startTime + ' 前申请退款'))
  await capture(b, 'verify-member', '.request-refund')
  await confirm(guest, '.request-refund', 'requestRefund', host)
  await visible(b, '.paid-event .exit-time', '退出申请已登记')
  await visible(a, '.payment-row .payment-status', '退出中，待核实')
  await visible(a, '.schedule .fact', '已报名 1 / 1 人')
  await capture(b, 'unverified-exit', '.paid-event')
  await confirm(host, '.confirm-payment', 'confirmPayment', guest)
  await visible(b, '.payment-status', '待退款')
  await confirm(host, '.confirm-refund', 'confirmRefund', guest)
  await visible(b, '.paid-event .join', '立即报名')

  await confirm(guest, '.paid-event .join', 'join', host)
  if (mobile) {
    // Check the detached account receipt on a phone and the public detail flow on desktop.
    await b.goBack()
    await b.locator('.nav-item').filter({ hasText: '我的' }).click()
    await visible(b, '.history .entry', title)
    await admin.hide(event.id)
    await visible(a, '.event-hidden', '活动已下架')
  }
  await a.locator('.schedule .cancel').click()
  await visible(a, '.uni-modal', '取消活动')
  const cancelled = await submit(host, '.uni-modal__btn_primary', 'cancel', guest)
  await visible(a, '.close-unpaid', '核实未收款')
  await capture(a, 'reconcile-unpaid', '.payment-actions')
  assert.ok(
    await a
      .locator('.payment-actions button, .payment-actions uni-button')
      .evaluateAll(
        (buttons) =>
          buttons.length >= 2 && buttons.every((button) => button.scrollWidth <= button.clientWidth + 1),
      ),
  )
  if (mobile) {
    assert.ok(!cancelled.entries.some((entry) => entry.id === event.id))
    await visible(b, '.closed-receipt', '报名已关闭')
    await capture(b, 'closed-receipt', '.closed-receipt')
    await confirm(guest, '.closed-receipt .receipt-action', 'reportPayment', host)
    await visible(b, '.closed-receipt', '退出中，待核实')
    assert.equal(await b.locator('.closed-receipt .receipt-action').count(), 0)
  } else {
    await visible(b, '.payment-status', '报名已关闭')
    assert.equal(await b.locator('.paid-event .pay-note, .paid-event .copy-note').count(), 0)
    await capture(b, 'report-late', '.paid-event')
    await confirm(guest, '.report-late', 'reportPayment', host)
  }
  await visible(a, '.payment-row .payment-status', '退出中，待核实')
  assert.equal(await a.locator('.close-unpaid').count(), 0)
  await visible(a, '.schedule .fact', '已报名 0 / 1 人')
  await confirm(host, '.confirm-payment', 'confirmPayment', guest)
  await visible(b, mobile ? '.closed-receipt' : '.payment-status', '待退款')
  await confirm(host, '.confirm-refund', 'confirmRefund', guest)
  if (mobile) {
    await b.locator('.refund-record').filter({ hasText: title }).first().waitFor()
    await b.locator('.closed-receipt').waitFor({ state: 'detached' })
  } else {
    await visible(b, '.payment-status', '已退款')
    await b.goBack()
  }
  await a.goBack()
  console.log('PASS', layout, 'paid RSVP, unverified exit, late report, refunds and seat release')
}

async function showcaseFlow(host, guest, mobile) {
  const a = host.page
  const b = guest.page
  stage = 'showcase navigation'
  for (const page of [a, b]) {
    if (mobile) await page.locator('.showcase-link').click()
    else await page.locator('.nav-item').filter({ hasText: '小橱窗' }).click()
    await page.locator('.showcase-all.current').waitFor()
    await page.locator('.listing-empty').waitFor()
  }
  stage = 'product composer'
  await a.locator('.listing-create').click()
  await a.locator('.headline input').fill(product)
  await a.locator('.body textarea').fill('手工线装，内页采用浅灰方格纸。可在共享工坊自取。')
  await a.locator('.composer .category').filter({ hasText: '产品' }).click()
  await a.locator('.price-fixed').click()
  await a.locator('.price-input input').fill('28.80')
  await a.locator('.listing-contact input').fill(contact)
  const state = await submit(host, '.composer .publish', 'createListing', guest)
  const item = state.listings.find((row) => row.title === product)
  assert.equal(item.category, '产品')
  assert.equal(item.priceFen, 2880)
  assert.equal('contact' in item, false)
  await visible(a, '.listing-detail .listing-title', product)
  await visible(b, '.listing-card .listing-price', '¥28.80')
  await capture(b, 'showcase', '.listing-card')
  await b.locator('.listing-card').filter({ hasText: product }).click()
  await visible(b, '.listing-detail .listing-title', product)
  assert.ok(!(await b.locator('.listing-detail').innerText()).includes(contact))
  assert.equal(await b.locator('.contact-value, .copy-contact').count(), 0)
  const after = await submit(guest, '.listing-detail .listing-contact', 'listingContact')
  assert.equal('contact' in after.listings.find((row) => row.id === item.id), false)
  await visible(b, '.contact-value', contact)
  await capture(b, 'contact', '.listing-detail .seller')
  assert.deepEqual(await b.evaluate(() => window.commerceCopies), [note])
  await copy(b, '.copy-contact', contact)

  // The changed name proves that the guest rendered the new snapshot, not an earlier response.
  stage = 'unrelated member profile update'
  const renamed = '手作阿禾工坊'
  await a.locator('.listing-detail .profile').click()
  await a.locator('.person .profile-head .edit').click()
  await a.locator('.editor .fields input').first().fill(renamed)
  const refreshed = await submit(host, '.editor .save', 'profile', guest)
  assert.equal(refreshed.listings.find((row) => row.id === item.id).updatedAt, item.updatedAt)
  await visible(b, '.listing-detail .profile', renamed)
  await visible(b, '.contact-value', contact)
  await visible(a, '.person .profile-head', renamed)
  await a.goBack()
  stage = 'edit listing'
  await a.locator('.listing-edit').click()
  // Uni input mounts before its v-model value is reflected in the native input.
  await a.waitForFunction(
    (name) => document.querySelector('.composer .headline input')?.value === name,
    product,
  )
  assert.equal(await a.locator('.listing-contact input').inputValue(), contact)
  assert.equal(await a.locator('.price-input input').inputValue(), '28.80')
  await a.locator('.headline input').fill(updated)
  await a.locator('.price-input input').fill('24')
  await a.locator('.listing-contact input').fill(updatedContact)
  const edited = await submit(host, '.composer .publish', 'editListing', guest)
  assert.equal('contact' in edited.listings.find((row) => row.id === item.id), false)
  await visible(a, '.listing-detail .listing-title', updated)
  await visible(b, '.listing-detail .listing-title', updated)
  await visible(b, '.listing-detail .listing-price', '¥24')
  await b.locator('.listing-detail .listing-contact').waitFor()
  assert.equal(await b.locator('.contact-value, .copy-contact').count(), 0)
  const details = await b.locator('.listing-detail').innerText()
  assert.ok(!details.includes(contact) && !details.includes(updatedContact))
  await submit(guest, '.listing-detail .listing-contact', 'listingContact')
  await visible(b, '.contact-value', updatedContact)
  await copy(b, '.copy-contact', updatedContact)
  await submit(host, '.listing-hide', 'listingStatus', guest)
  await visible(a, '.listing-detail .listing-status', '已下架')
  await visible(b, '.listing-unavailable', '已下架')
  await b.locator('.listing-unavailable .secondary').click()
  await b.locator('.listing-empty').waitFor()
  assert.equal(await b.locator('.listing-card').count(), 0)
  await submit(host, '.listing-relist', 'listingStatus', guest)
  await visible(a, '.listing-detail .listing-status', '在售')
  await visible(b, '.listing-card .listing-title', updated)
  await visible(b, '.listing-card .listing-price', '¥24')
  await capture(a, 'relisted', '.listing-detail .seller')
  stage = 'personal showcase shortcut'
  await a.goBack()
  await a
    .locator('.nav-item')
    .filter({ hasText: mobile ? '我的' : '我的空间' })
    .click()
  await visible(a, '.my-showcase', '展示中 1 件')
  await a.locator('.my-showcase .action svg').click()
  await a.locator('.showcase-mine.current').waitFor()
  await visible(a, '.listing-card .listing-title', updated)
  await visible(a, '.listing-card .listing-status', '在售')

  stage = 'global search and seller profile'
  if (mobile) await b.locator('.tools .icon-button[aria-label="搜索社区"]').click()
  await b.locator(mobile ? '.search-bar input' : '.finder input').fill(updated)
  const hit = b.locator('.hit').filter({ hasText: updated })
  await hit.filter({ hasText: '橱窗' }).click()
  await visible(b, '.listing-detail .listing-title', updated)
  assert.equal(await b.locator('.contact-value, .copy-contact').count(), 0)
  await b.locator('.listing-detail .profile').click()
  await visible(b, '.person .member-listings .listing-title', updated)
  await visible(b, '.person .member-listings .listing-price', '¥24')
  console.log(
    'PASS',
    layout,
    'showcase, copy contact, live refresh, edit, relist, account, search and profile',
  )
}

async function exercise(mobile, closeOnly = false) {
  layout = mobile ? 'mobile' : 'desktop'
  stage = 'local registration'
  const site = await runtimeSite()
  try {
    assert.equal(new URL(site.origin).hostname, '127.0.0.1')
    const admin = await invites(site)
    const host = await register(site, mobile, admin.first, '手作阿禾')
    const guest = await register(site, mobile, admin.second, buyer)
    await eventFlow(host, guest, mobile, admin, closeOnly)
    await admin.logout()
    if (!closeOnly) await showcaseFlow(host, guest, mobile)
    assert.equal(host.errors + guest.errors, 0)
  } finally {
    for (const context of browser.contexts()) await context.close()
    await site.close()
  }
}

try {
  mkdirSync('.qa', { recursive: true })
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  for (const [mobile, closeOnly] of [
    [false, false],
    [true, false],
    [true, true],
  ]) {
    try {
      await exercise(mobile, closeOnly)
    } catch (error) {
      // Playwright exceptions can contain credentials or rendered DOM.
      console.error(
        'FAIL',
        layout,
        stage,
        error.name,
        String(error.stack).match(/commerce-ui\.mjs:\d+:\d+/)?.[0] || '',
      )
      process.exitCode = 1
    }
  }
} finally {
  await browser?.close()
}
