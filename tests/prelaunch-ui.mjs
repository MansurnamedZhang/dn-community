// Only a temporary Worker and its fictional members. No production calls, admin bypass or reusable code.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { reviewSite } from '../scripts/review-local.mjs'

const site = await reviewSite({ review: process.argv.includes('--review-local') })
const { origin } = site
const errors = []
const dir = '.qa/prelaunch'
mkdirSync(dir, { recursive: true })
let browser
const see = (p, s) => p.locator(s).first().waitFor({ state: 'visible' })
const click = (p, s) => p.locator(s).first().click()
const shot = async (p, name) => {
  if (['mobile-gate', 'narrow'].includes(name)) {
    await p.waitForFunction(() =>
      ['.gate .brand-img img', '.gate .gate-image img'].every(
        (selector) => document.querySelector(selector)?.naturalWidth > 0,
      ),
    )
  }
  await p.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(Array.from(document.images, (img) => img.decode().catch(() => {})))
    await new Promise(requestAnimationFrame)
  })
  const overflow = await p.evaluate(
    () => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth,
  )
  assert.ok(overflow <= 1, name + ' horizontal overflow ' + overflow)
  await p.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
}
async function open(width, route = '/') {
  const p = await browser.newPage({
    viewport: { width, height: width > 700 ? 940 : 844 },
    serviceWorkers: 'block',
  })
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (r) => {
    if (new URL(r.request().url()).origin === origin) return r.continue()
    errors.push('external request')
    return r.abort()
  })
  await p.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (s) => s.close(),
  )
  await p.goto(origin + route)
  return p
}
async function signIn(p, code) {
  await click(p, '.gate .login-mode')
  await click(p, '.gate .web-code-mode')
  await p.locator('.gate-code input').fill(code)
  await click(p, '.gate-submit')
  await see(p, '.sync-state.live')
}
async function verifySignedOut(p) {
  await see(p, '.gate .web-username')
  await click(p, '.gate .web-code-mode')
  await see(p, '.gate .gate-code.login-code')
}
async function account(p) {
  await p.locator('.nav-item').filter({ hasText: '我的' }).first().click()
  await see(p, '.policy-menu')
}
async function join(p, name) {
  await p.locator('.gate-code input').fill(await site.invite())
  await p.locator('.gate-name input').fill(name)
  const choice = p.locator('.policy-consent')
  assert.equal(await choice.getAttribute('aria-checked'), 'false')
  const started = []
  p.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/login' && r.postDataJSON()?.name === name) started.push(true)
  })
  await click(p, '.gate-submit')
  await see(p, '.gate-error')
  assert.equal(started.length, 0)
  await choice.click()
  await click(p, '.gate-submit')
  await see(p, '.sync-state.live')
  assert.equal(started.length, 1)
}
async function verifyVenueAfterClosure() {
  const identity = (op, fields = {}) => site.action(site.admin, 'identity', { op, ...fields })
  const { venue, ticket } = await identity('venueCreate', {
    mode: 'dynamic',
    label: '注销名额验证',
    hours: 1,
    limit: 1,
  })
  const path = '/#/pages/access?join=' + ticket
  const member = await open(390, path)
  await see(member, '.venue-form')
  await member.locator('.venue-name input').fill('现场成员演练')
  await member.getByText('短期体验', { exact: true }).first().click()
  await click(member, '.policy-consent')
  await click(member, '.venue-submit')
  await see(member, '.venue-joined')
  await click(member, '.access-home')
  await account(member)
  const before = await identity('venueList')
  assert.ok(before.recent.some((row) => row.venueId === venue.id))
  await click(member, '.policy-menu .policy-account')
  await click(member, '.close-start')
  await member.locator('.close-phrase input').fill('确认注销')
  await click(member, '.close-submit')
  await verifySignedOut(member)
  const after = await identity('venueList')
  assert.equal(after.venues.find((row) => row.id === venue.id)?.used, 1)
  assert.equal(
    after.recent.some((row) => row.venueId === venue.id),
    false,
  )
  assert.ok(!JSON.stringify(after).includes('现场成员演练'))
  const visitor = await open(375, path)
  await visitor.locator('.access-error').filter({ hasText: '已满' }).waitFor()
  assert.equal(await visitor.locator('.venue-submit').count(), 0)
  await visitor.close()
  await member.close()
  console.log('PASS Worker and mobile web keep the admission limit after closure, without a personal entry')
}

async function verifyReceiptAfterEdit() {
  const payer = await site.join('账单核对演练')
  const entryId = site.paidId
  const memberId = payer.state.me.id
  const event = payer.state.entries.find((e) => e.id === entryId)
  const { title, category, location, startsAt, deadline, capacity, body, feeFen } = event
  const hiddenTitle = '下架后修改的活动名称'
  const admin = (type, fields) => site.action(site.admin, type, fields)
  await site.action(payer, 'join', { entryId, agreeFeeFen: feeFen })
  await admin('membership', { memberId, active: false })
  await admin('setEventHidden', { entryId, version: 0, hidden: true })
  await site.action(site.host, 'editEvent', {
    entryId,
    version: 1,
    title: hiddenTitle,
    category,
    location,
    startsAt,
    deadline,
    capacity,
    body,
  })
  await admin('membership', { memberId, active: true })
  const phone = await open(390)
  await signIn(phone, await site.issue(payer))
  await account(phone)
  await see(phone, '.closed-receipt')
  assert.equal(await phone.locator('.receipt-title').innerText(), title)
  assert.ok(!(await phone.locator('body').innerText()).includes(hiddenTitle))
  await click(phone, '.closed-receipt .receipt-action')
  await see(phone, '.uni-modal__btn_primary')
  assert.ok(!(await phone.locator('body').innerText()).includes(hiddenTitle))
  await click(phone, '.uni-modal__btn_primary')
  await phone.locator('.closed-receipt').filter({ hasText: '待核实' }).waitFor()
  assert.equal(await phone.locator('.receipt-title').innerText(), title)
  await phone.close()
  console.log(
    'PASS mobile web shows only the original activity title on the detached receipt and report dialog',
  )
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const desktop = await open(1366)
  await see(desktop, '.policy-consent')
  await shot(desktop, 'desktop-welcome')
  const first = await site.issue()
  await signIn(desktop, first)
  await shot(desktop, 'desktop-review')
  assert.equal(
    (
      await fetch(origin + '/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ invite: first }),
      })
    ).status >= 400,
    true,
  )
  const topic = await open(390)
  await see(topic, '.policy-consent')
  await shot(topic, 'mobile-gate')
  await click(topic, '.gate .policy-terms')
  await see(topic, '.legal-page')
  await shot(topic, 'terms')
  await click(topic, '.legal-back')
  await see(topic, '.gate .policy-privacy')
  await click(topic, '.gate .policy-privacy')
  await see(topic, '.legal-page')
  const privacyText = await topic.locator('.legal-page').innerText()
  assert.match(privacyText, /社区前台/)
  assert.match(privacyText, /「消息」中发起私聊，选择带有「管理员」标识的成员/)
  assert.equal(await topic.locator('.legal-page .tag').innerText(), '网页版')
  assert.doesNotMatch(privacyText, /发布前草案|主体变更.*审核/)
  await shot(topic, 'privacy')
  await click(topic, '.legal-back')
  await see(topic, '.gate .policy-consent')
  await signIn(topic, await site.issue())
  await see(topic, '.spotlight,.hero,.nav-item')
  await shot(topic, 'review-home')
  await account(topic)
  await shot(topic, 'account')
  // On a shared computer, closing one account must leave the other member's saved data intact.
  const localKeys = (id) => {
    const key = 'dn-event-v1:' + JSON.stringify(['', true, id])
    return [key + ':draft:["",""]', key + ':templates', 'dn-hz-saved-v1:shared:' + id]
  }
  const own = localKeys(site.reviewer.state.me.id)
  const other = localKeys(site.host.state.me.id)
  const dataKeys = [...own, ...other]
  const readKeys = () => topic.evaluate((keys) => keys.map((k) => localStorage.getItem(k)), dataKeys)
  await topic.evaluate((keys) => keys.forEach((k) => localStorage.setItem(k, '[]')), dataKeys)
  await click(topic, '.policy-menu .policy-account')
  await see(topic, '.close-start')
  await click(topic, '.close-start')
  let closures = 0
  topic.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/action' && r.postDataJSON()?.type === 'closeAccount') closures++
  })
  await topic.locator('.close-phrase input').fill('取消')
  await click(topic, '.close-submit')
  await topic.getByText('请完整输入「确认注销」四个字。', { exact: true }).waitFor()
  assert.equal(closures, 0)
  assert.equal(await topic.locator('.close-phrase input').count(), 1)
  await click(topic, '.close-cancel')
  assert.deepEqual(
    await readKeys(),
    dataKeys.map(() => '[]'),
  )
  await click(topic, '.close-start')
  await topic.locator('.close-phrase input').fill('确认注销')
  await topic.locator('.close-submit').scrollIntoViewIfNeeded()
  await shot(topic, 'close-confirm')
  await click(topic, '.close-submit')
  await verifySignedOut(topic)
  await verifySignedOut(desktop)
  assert.equal(closures, 1)
  assert.deepEqual(await readKeys(), [...own.map(() => null), ...other.map(() => '[]')])
  console.log('PASS closing account clears only its drafts, templates and bookmarks')
  assert.equal(
    (await fetch(origin + '/api/state', { headers: { Authorization: 'Bearer ' + site.reviewer.token } }))
      .status,
    401,
  )
  console.log(
    'PASS one-use reviewer, pre-login policies, cancel before close and revoke all browser sessions',
  )
  const guest = await open(320)
  await see(guest, '.policy-consent')
  await shot(guest, 'narrow')
  await join(guest, '新成员演练')
  await account(guest)
  await click(guest, '.policy-menu .policy-privacy')
  await click(guest, '.policy-withdraw')
  await click(guest, '.uni-modal__btn_primary')
  await verifySignedOut(guest)
  await guest.reload()
  await verifySignedOut(guest)
  const direct = await open(390, '/#/pages/legal?doc=privacy')
  await see(direct, '.legal-page')
  assert.match(await direct.locator('.legal-page').innerText(), /隐私政策/)
  await verifyVenueAfterClosure()
  await verifyReceiptAfterEdit()
  assert.deepEqual(errors, [])
  console.log(
    'PASS 320px registration requires opt-in, withdrawal signs out, guest policy deep link stays readable',
  )
} finally {
  await browser?.close()
  await site.close()
}
