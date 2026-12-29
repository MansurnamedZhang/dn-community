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
  await p.locator('.gate-code input').fill(code)
  await click(p, '.gate-submit')
  await see(p, '.sync-state.live')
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
  assert.match(await topic.locator('.legal-page').innerText(), /社区前台和站内管理员/)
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
  await see(topic, '.gate .gate-code')
  await see(desktop, '.gate .gate-code')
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
  await see(guest, '.gate .gate-code')
  await guest.reload()
  await see(guest, '.gate .gate-code')
  const direct = await open(390, '/#/pages/legal?doc=privacy')
  await see(direct, '.legal-page')
  assert.match(await direct.locator('.legal-page').innerText(), /隐私政策/)
  assert.deepEqual(errors, [])
  console.log(
    'PASS 320px registration requires opt-in, withdrawal signs out, guest policy deep link stays readable',
  )
} finally {
  await browser?.close()
  await site.close()
}
