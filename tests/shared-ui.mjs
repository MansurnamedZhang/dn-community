// Runs the edge bundle in a disposable local database with a fresh activation code.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite()
const errors = []
const name = '在地伙伴' + Date.now().toString().slice(-6)
const title = '午后分享会 ' + name
const topic = '书架交换 ' + name
const show = (p, s) => p.locator(s).first().waitFor({ state: 'visible' })
const tap = (p, t) => p.getByText(t, { exact: true }).first().click()
const nav = (p, t) => p.locator('.nav-item').filter({ hasText: t }).click()
const has = (p, s, t) => p.locator(s).filter({ hasText: t }).first()
const live = (p) => show(p, '.sync-state.live')
const shot = (p, s) => p.screenshot({ path: '.qa/shared-' + s + '.png' })
const fill = (p, s, v) => p.locator(s).first().fill(v)
let browser
async function open(mobile = true) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
  })
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy'))
      errors.push(m.text().slice(0, 120))
  })
  p.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401) console.log('HTTP', r.status(), new URL(r.url()).pathname)
  })
  await p.goto(site.origin, { waitUntil: 'domcontentloaded' })
  return p
}
async function enter(p, code, user) {
  if (!user) {
    await p.locator('.login-mode').click()
    await p.locator('.web-code-mode').click()
  }
  await fill(p, '.gate-code input', code)
  if (user) await fill(p, '.gate-name input', user)
  if (user) await p.locator('.policy-consent').click()
  await p.locator('.gate-submit').click()
  await show(p, '.nav-item')
  await live(p)
}
async function publish(p, kind, title) {
  await p.locator('.create:visible,.desktop-publish:visible').first().click()
  await has(p, '.kind', kind).click()
  await fill(p, '.headline input', title)
  await fill(p, '.body textarea', '带上喜欢的书，一起分享阅读收获。')
  if (kind === '活动') {
    await fill(p, '.settings .field:not(.quota) input', '二楼共享书吧')
    await fill(p, '.quota input', '1')
  }
  await tap(p, '发布' + kind)
  await show(p, '.detail')
}
async function measure(label, fn) {
  const start = Date.now()
  await fn()
  console.log('PASS', label, Date.now() - start, 'ms')
}
try {
  mkdirSync('.qa', { recursive: true })
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  })
  const b = await open()
  await show(b, '.gate.shared .gate-submit')
  assert.equal(await b.locator('.choices').count(), 0)
  await b.waitForFunction(async () => !!(await navigator.serviceWorker?.getRegistration())?.active)
  await b.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  assert.equal(
    await b.evaluate(async () => (await (await fetch('/manifest.webmanifest')).json()).display),
    'standalone',
  )
  await shot(b, 'gate')
  await b.locator('.guide-toggle').click()
  await show(b, '.copy-link')
  await shot(b, 'guide')
  await b.locator('.guide-toggle').click()
  await b.reload()
  await show(b, '.gate-submit')
  await b.context().setOffline(true)
  await b.reload()
  await b.getByText('暂时连不上 DN营里见', { exact: true }).waitFor()
  await b.context().setOffline(false)
  await b.reload()
  await show(b, '.gate-submit')
  console.log('PASS shared gate, install guide, offline fallback and reconnect')
  const a = await open(false)
  await enter(a, site.code, '社区测试员')
  await nav(a, '我的')
  await a.locator('.management').click()
  await tap(a, '生成邀请码')
  const invite = (await a.locator('.invitation .code').innerText()).trim()
  assert.equal(invite.length, 12)
  await enter(b, invite, name)
  await has(a, '.member', name).waitFor({ state: 'visible' })
  await tap(a, '生成邀请码')
  await a.locator('.uni-modal__btn_primary').click()
  await a.waitForFunction((old) => {
    const value = document.querySelector('.invitation .code')?.textContent.trim()
    return value?.length === 12 && value !== old
  }, invite)
  const observer = await open()
  await enter(observer, (await a.locator('.invitation .code').innerText()).trim(), '共享工位伙伴')
  await tap(observer, '新鲜动态')
  console.log('PASS invitation and shared directory')
  await a.goBack()
  await nav(a, '社区')
  await live(a)
  await measure('post across members', async () => {
    await publish(b, '话题', topic)
    await has(a, '.post', topic).waitFor({ state: 'visible' })
  })
  await has(a, '.post', topic).click()
  const comment = '我会带上一本书 ' + name
  await fill(a, '.comment textarea', comment)
  await measure('comment across members', async () => {
    await tap(a, '发送')
    await b.getByText(comment, { exact: true }).first().waitFor()
  })
  await Promise.all([a.goBack(), b.goBack()])
  await nav(b, '活动')
  await live(b)
  await measure('event across members', async () => {
    await publish(a, '活动', title)
    await has(b, '.event', title).waitFor({ state: 'visible' })
  })
  await has(b, '.event', title).click()
  await measure('signup across members', async () => {
    await tap(b, '立即报名')
    await b.getByText('我已报名', { exact: true }).first().waitFor()
    await a.getByText('已满员', { exact: true }).first().waitFor()
  })
  await shot(b, 'detail')
  await b.goBack()
  await nav(b, '我的')
  await b.locator('.account .device-pair').click()
  const panel = b.locator('dialog.device-pair-dialog[open]')
  await panel.locator('.pair-method-12').click()
  await panel.locator('.device-generate').click()
  const device = (await panel.locator('.device-code').innerText()).trim()
  await panel.locator('.device-pair-close').click()
  await panel.waitFor({ state: 'hidden' })
  const c = await open()
  await enter(c, device)
  await nav(c, '我的')
  await c.getByText(name, { exact: true }).first().waitFor()
  await live(b)
  await a.goBack()
  await nav(b, '社区')
  await tap(b, '新鲜动态')
  const note = '书吧的下午 ' + name
  await a.locator('.create:visible,.desktop-publish:visible').first().click()
  await has(a, '.kind', '动态').click()
  await fill(a, '.body textarea', note)
  const chooser = a.waitForEvent('filechooser')
  await a.locator('.add-photo').click()
  await (await chooser).setFiles('src/static/art/coffee-thumb.png')
  await show(a, '.gallery .preview')
  const loaded = b.waitForResponse((r) => r.url().includes('/api/images/') && r.status() === 200)
  await tap(a, '发布动态')
  await loaded
  await has(observer, '.post', note).waitFor({ state: 'visible' })
  await has(b, '.post', note).locator('.body').click()
  await tap(b, '举报')
  const reason = '验收移除动态 ' + name
  await fill(b, '.reason textarea', reason)
  await tap(b, '提交举报')
  await b.locator('.dialog').waitFor({ state: 'hidden' })
  await b.goBack()
  await has(b, '.post', note).waitFor({ state: 'visible' })
  await a.goBack()
  await nav(a, '我的')
  await a.locator('.management').click()
  await a.locator('.tabs .tab').nth(2).click()
  await has(a, '.block', reason).getByText('移除内容', { exact: true }).click()
  await a.locator('.uni-modal__btn_primary').click()
  await has(b, '.post', note).waitFor({ state: 'detached' })
  await has(observer, '.post', note).waitFor({ state: 'detached' })
  await live(observer)
  console.log('PASS shared photo, report and live removal for reporter and third member')
  await a.locator('.tabs .tab').first().click()
  await fill(a, '.search input', name)
  await has(a, '.member', name).getByText('停用', { exact: true }).click()
  await a.locator('.uni-modal__btn_primary').click()
  for (const p of [b, c]) {
    await p.getByText('当前成员身份已停用', { exact: true }).first().waitFor()
    assert.equal(await p.locator('.nav-item').count(), 0)
  }
  console.log('PASS device sign-in and suspension on both devices')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(
    String(e.stack)
      .replace(/[a-f0-9]{12,}/gi, '[private]')
      .slice(0, 750),
  )
  console.error(errors.slice(0, 3))
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
