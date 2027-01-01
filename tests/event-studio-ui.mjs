// Use separate members, local Chromium and a web waitlist member against
// an isolated Worker. Never talk to a deployed community or persist credentials.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { webMember } from './web-member-fixture.mjs'

const site = await runtimeSite()
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const dir = '.qa/event-studio/'
mkdirSync(dir, { recursive: true })
const actionUrl = site.origin + '/api/action'
const title = '独立开发者试玩夜'
const question = '你最想验证产品的哪个环节？'
let browser,
  store,
  stage = 'launch'
let errors = 0

async function register(code, name, mobile = false) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 990 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  await context.route('**/*', (r) =>
    new URL(r.request().url()).origin === site.origin ? r.continue() : r.abort(),
  )
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (socket) => socket.close(),
  )
  const p = await context.newPage()
  p.setDefaultTimeout(8500)
  p.on('pageerror', () => errors++)
  await p.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await p.locator('.gate-code input').fill(code)
  await p.locator('.gate-name input').fill(name)
  await p.locator('.policy-consent').click()
  const [login] = await Promise.all([
    p.waitForResponse(site.origin + '/api/login'),
    p.locator('.gate-submit').click(),
  ])
  assert.equal(login.status(), 200)
  await p.locator('.sync-state.live').waitFor()
  return { p, ...(await login.json()) }
}
async function memberAction(client, body) {
  const res = await fetch(actionUrl, {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + client.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  assert.equal(res.status, 200)
  return res.json()
}
async function submit(p, selector, type) {
  const [res] = await Promise.all([
    p.waitForResponse((r) => r.url() === actionUrl && r.request().postDataJSON().type === type),
    p.locator(selector).first().click(),
  ])
  assert.equal(res.status(), 200, type)
  return res.json()
}
async function screenshot(p, name, top = true) {
  if (top)
    await p.evaluate(() => {
      window.scrollTo(0, 0)
      document.querySelector('.schedule')?.scrollTo(0, 0)
    })
  await p.locator('uni-toast, .button-hover').first().waitFor({ state: 'hidden' })
  await sleep(250)
  await p.screenshot({ path: dir + name + '.png', animations: 'disabled' })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    'Overflow ' + name,
  )
}
async function until(fn) {
  const end = Date.now() + 7000
  while (!fn() && Date.now() < end) await sleep(40)
  assert.ok(fn(), stage)
}
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  const host = await register(site.code, '创营主理人')
  const invite = async () => (await memberAction(host, { type: 'invite' })).invite
  const guest = await register(await invite(), '小满', true)
  store = await webMember(site, { invite: await invite(), name: '夏天' })
  const h = host.p,
    g = guest.p
  stage = 'template picker'
  await h.locator('.hero-body').click()
  await h.locator('.template-toggle').click()
  assert.equal(await h.locator('.template-option').count(), 9)
  await screenshot(h, 'templates')
  await h.locator('.template-option').filter({ hasText: '工作坊' }).click()
  await h.locator('.headline input').fill(title)
  await h
    .locator('.body textarea')
    .fill('带上一个可以上手的产品，交换三轮真实反馈。没有自己的作品，也欢迎作为体验者加入。')
  await h.locator('.event-location input').fill('创营二楼 · 路演厅')
  await h.locator('.block-text textarea').first().fill('找到一个让用户卡住的细节，当晚一起敲定改进方案。')
  for (const [i, row] of ['介绍作品，选定体验任务', '交换产品，分组试玩', '汇总反馈，确定下一步'].entries()) {
    await h.locator('.row-value textarea').nth(i).fill(row)
  }
  await h.locator('.add-block').click()
  await h.locator('.block-type-checklist').click()
  await h.locator('.block-text textarea').last().fill('准备产品体验链接\n带上电脑和充电器')
  await h.locator('.move-up').last().click()
  await h.locator('.add-block').click()
  await h.locator('.block-type-place').click()
  await h.locator('.block-text textarea').last().fill('从南门进入，乘电梯到二楼。')
  await h.locator('.meeting-point input').fill('120.1200,30.2500')
  await screenshot(h, 'editor')
  stage = 'role limits and form'
  await h.locator('.mode-review').click()
  await h.locator('.minimum input').fill('2')
  await h.locator('.allow-waitlist').click()
  await h.locator('.private-roster').click()
  for (const [i, role] of ['作品作者', '体验者'].entries()) {
    await h.locator('.add-role').click()
    await h.locator('.role-name input').nth(i).fill(role)
    await h
      .locator('.role-capacity input')
      .nth(i)
      .fill(i === 0 ? '1' : '6')
  }
  await h.locator('.add-single').click()
  await h.locator('.question-label input').fill(question)
  await h.locator('.question-option input').first().fill('新手引导')
  await h.locator('.question-option input').last().fill('核心体验')
  await h.locator('.add-text').click()
  await h.locator('.question-label input').last().fill('介绍一下你最近在做的事')
  await h.locator('.event-rules').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await screenshot(h, 'rules', false)
  stage = 'draft and preview'
  await h.locator('.save-draft').click()
  await h.locator('.headline input').fill('临时标题')
  await h.locator('.restore-draft').click()
  await h.locator('.uni-modal__btn_primary').click()
  await untilTitle(h, title)
  await h.locator('.show-preview').click()
  await h.locator('.preview-name').filter({ hasText: title }).waitFor()
  await h.locator('.close-preview').click()
  await h.locator('.template-toggle').click()
  await h.locator('.save-template').click()
  await h.locator('.personal-template').filter({ hasText: title }).waitFor()
  await h.locator('.template-toggle').click()
  stage = 'publish'
  const published = await submit(h, '.composer .publish', 'createEvent')
  const entryId = published.entryId
  const entry = published.state.entries.find((e) => e.id === entryId)
  assert.equal(entry.capacity, 7)
  assert.deepEqual(
    entry.program.blocks.map((b) => b.type),
    ['text', 'agenda', 'checklist', 'faq', 'place'],
  )
  assert.equal(entry.program.rules.roster, 'participants')
  assert.equal(entry.program.rules.waitlist, true)
  assert.equal(entry.program.rules.questions.length, 2)
  assert.equal(entry.program.rules.minimum, 2)
  await h.locator('.event-story').waitFor()
  await until(() => store.state.entries.some((e) => e.id === entryId))
  const waitlistEvent = () => store.state.entries.find((e) => e.id === entryId)
  assert.equal(waitlistEvent().program.rules.questions[0].label, question)
  console.log('PASS template, reordered agenda, role limits, restored draft, preview and cross-client event')

  stage = 'mobile detail and application'
  await g.locator('.poster').filter({ hasText: title }).click()
  await g.locator('.event-story .agenda-item').last().waitFor()
  assert.equal(await g.locator('.agenda-item').count(), 3)
  await g.setViewportSize({ width: 360, height: 802 })
  const header = g.locator('.story .header')
  await header.locator('.member-badge').waitFor()
  await header.locator('.share-trigger').waitFor()
  const nickname = header.locator('.nickname-text')
  assert.equal(await nickname.innerText(), '创营主理人')
  assert.ok(
    await nickname.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth + 1 &&
        el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1,
    ),
    'Author name should fit on one line with badge and sharing present',
  )
  await g.setViewportSize({ width: 390, height: 844 })
  await screenshot(g, 'mobile-detail')
  await g.locator('.checklist-item').first().click()
  await g.locator('.faq-question').click()
  await g.locator('.faq-answer').waitFor()
  await g.evaluate(() => {
    window.open = (url, target, features) => {
      window.mapRequest = { url, target, features }
    }
  })
  await g.locator('.open-map').click()
  const map = await g.evaluate(() => window.mapRequest)
  assert.equal(new URL(map.url).origin, 'https://uri.amap.com')
  assert.equal(new URL(map.url).searchParams.get('position'), '120.12,30.25')
  assert.deepEqual([...new URL(map.url).searchParams.keys()], ['position', 'name'])
  assert.equal(map.features, 'noopener,noreferrer')
  await g.locator('.jump-schedule').click()
  await g.locator('.signup-role').first().click()
  await g.locator('.signup-option').first().click()
  await g.locator('.signup-answer textarea').fill('正在为创作者开发一款小工具。')
  await g.locator('.event-enrollment').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await screenshot(g, 'mobile-apply', false)
  const applied = await submit(g, '.apply-event', 'applyEvent')
  assert.equal(applied.state.entries.find((e) => e.id === entryId).admission.mine.status, 'pending')
  stage = 'host review'
  await h.locator('.toggle-requests').click()
  await h.locator('.toggle-answers').first().click()
  await h.locator('.response').filter({ hasText: '创作者' }).waitFor()
  await submit(h, '.review-approve', 'reviewEvent')
  await g.locator('.group-chat').waitFor()
  await until(() => waitlistEvent().attendeeCount === 1)
  assert.equal(waitlistEvent().attendees.length, 0)
  assert.ok(!waitlistEvent().admission.requests && !JSON.stringify(waitlistEvent()).includes('创作者'))
  await h.locator('.toggle-requests').click()
  await screenshot(h, 'desktop-detail')
  stage = 'web waitlist, release and confirmation'
  assert.ok(
    await store.act('applyEvent', {
      entryId,
      version: 0,
      answers: [['核心体验'], ['用工具管理读书笔记']],
      role: '作品作者',
      waitlist: true,
    }),
  )
  assert.equal(waitlistEvent().admission.mine.status, 'pending')
  await h.locator('.toggle-requests').click()
  await h.locator('.review-approve').filter({ hasText: '通过并候补' }).waitFor()
  await submit(h, '.review-approve', 'reviewEvent')
  await until(() => waitlistEvent().admission.mine?.status === 'waiting')
  await g.locator('.schedule .join').click()
  await submit(g, '.uni-modal__btn_primary', 'leave')
  await until(() => waitlistEvent().admission.mine?.status === 'offered')
  assert.ok(
    await store.act('confirmSeat', { entryId, version: 0, requestId: waitlistEvent().admission.mine.id }),
  )
  assert.equal(waitlistEvent().admission.mine.status, 'joined')
  assert.equal(waitlistEvent().attendees.length, 1)
  await h.locator('.request-member').filter({ hasText: '夏天' }).waitFor()
  console.log(
    'PASS real mobile H5 application, desktop review, private answers, web waitlist and seat confirmation',
  )
  stage = 'repeat and mobile editor'
  await h.locator('.repeat-event').click()
  await h.locator('.composer .event-block').first().waitFor()
  assert.equal(await h.locator('.event-block').count(), 5)
  assert.equal(await h.locator('.role-name input').count(), 2)
  await h.setViewportSize({ width: 320, height: 800 })
  await screenshot(h, 'small-editor')
  stage = 'mobile preview and return to editor'
  await h.setViewportSize({ width: 360, height: 802 })
  await h.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const dateHeights = await h
    .locator('.settings .dates')
    .evaluateAll((rows) => rows.map((row) => row.offsetHeight))
  assert.ok(
    dateHeights.length >= 2 && dateHeights.every((height) => height > 0 && height < 80),
    'Closed date pickers should occupy one row after resizing',
  )
  const before = await h.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight)
    return window.scrollY
  })
  assert.ok(before > 802)
  await h.locator('.show-preview').click()
  await h.locator('.preview-name').waitFor()
  await h.waitForFunction(() => window.scrollY === 0)
  assert.equal(await h.locator('.event-preview [role="button"]').count(), 1)
  const deadlineText = h.locator('.preview-deadline')
  assert.match(await deadlineText.innerText(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.ok(
    await deadlineText.evaluate(
      (el) =>
        el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1 &&
        el.getBoundingClientRect().right <= innerWidth,
    ),
  )
  await h.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await h.locator('.close-preview').click()
  await h.locator('.show-preview').waitFor()
  await h.waitForFunction((offset) => Math.abs(window.scrollY - offset) <= 2, before)
  await h.setViewportSize({ width: 390, height: 844 })
  await screenshot(h, 'mobile-editor')
  stage = 'live deadline alarm'
  const startsAt = Date.now() + 7200000
  const deadline = Date.now() + 4000
  const { entryId: short } = await memberAction(host, {
    type: 'createEvent',
    kind: 'event',
    title: '限时名额',
    category: '兴趣生活',
    location: '集合点',
    startsAt,
    deadline,
    capacity: 1,
    program: {
      template: '自由活动',
      endsAt: startsAt + 3600000,
      blocks: [],
      rules: { mode: 'direct', roster: 'members', waitlist: true, minimum: 1, questions: [], roles: [] },
    },
  })
  const req = { entryId: short, version: 0, answers: [] }
  await memberAction(guest, { type: 'applyEvent', ...req, waitlist: false })
  assert.ok(await store.act('applyEvent', { ...req, waitlist: true }))
  const currentRequest = () => store.state.entries.find((e) => e.id === short)?.admission.mine
  await memberAction(guest, { type: 'leave', entryId: short })
  await until(() => currentRequest()?.status === 'offered')
  assert.equal(currentRequest().expiresAt, deadline)
  await until(() => currentRequest()?.status === 'expired')
  console.log('PASS live alarm expires the reserved seat at deadline without manual refresh')
  assert.equal(errors, 0)
  assert.deepEqual(store.errors, [])
  console.log('PASS repeat event, 320/390/1440 px, no page errors')
} catch (e) {
  console.error('FAIL', stage, e.name, String(e.stack).match(/event-studio-ui\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  await store?.close()
  await browser?.close()
  await site.close()
}
async function untilTitle(page, title) {
  await page.waitForFunction((value) => document.querySelector('.headline input')?.value === value, title)
}
