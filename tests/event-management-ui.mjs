// Built shared H5 on a fresh loopback Worker. All four accounts are disposable.
import assert from 'node:assert/strict'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const timeout = 10000
const hostName = '湖畔手作社'
const title = '周末手工装订体验课'
const updated = '周末手工装订课 · 线装本'
const location = '二楼手作教室'
const newLocation = '一楼共享工坊'
const hostDisplay = '青瓷工作室'
const payNote = '现场向发起人支付材料费'
const reason = '请核实教室变更并补充新的集合地点'
let browser, site, stage
const errors = []

async function api(path, token, data) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
    body: JSON.stringify(data),
  })
  assert.equal(response.status, 200, path)
  return response.json()
}

async function register(invite, name, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 320, height: 720 } : { width: 1366, height: 900 },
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
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.name))
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-name input').fill(name)
  await page.locator('.policy-consent').click()
  const [response] = await Promise.all([
    page.waitForResponse(site.origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  assert.equal(response.status(), 200)
  await page.locator('.sync-state.live').waitFor()
  return { page, ...(await response.json()) }
}

async function submit(page, selector, type) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) => res.url() === site.origin + '/api/action' && res.request().postDataJSON().type === type,
    ),
    page.locator(selector).click(),
  ])
  assert.equal(response.status(), 200, type)
  return response.json()
}

async function capture(page, name, target, controls) {
  await page.locator('uni-toast, .button-hover').first().waitFor({ state: 'hidden' })
  await page.locator(target).scrollIntoViewIfNeeded()
  const overflow = await page.locator(controls).evaluateAll((items) =>
    [document.documentElement, ...items]
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect()
        return !width || left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1
      })
      .map((el) => el.className || el.tagName),
  )
  await page.screenshot({ path: '.qa/event-management/' + name + '.png', animations: 'disabled' })
  assert.deepEqual(overflow, [], name)
}

async function exercise() {
  stage = 'local registration'
  const admin = await register(site.code, '社区值班员', true)
  assert.equal(admin.state.me.role, 'admin')
  const invite = async () => (await api('action', admin.token, { type: 'invite' })).invite
  const host = await register(await invite(), hostName, false)
  assert.equal(host.state.me.role, 'member')
  const guest = await api('login', null, { invite: await invite(), name: '报名学员' })
  const reader = await api('login', null, { invite: await invite(), name: '旁观成员' })
  const a = admin.page
  const h = host.page
  const snapshot = async (client) => (await api('state', client.token)).state
  const place = h.locator('.settings .field:not(.quota) input').first()

  stage = 'publish paid event and reserve one seat'
  await h.locator('.hero-body').click()
  await h.locator('.headline input').fill(title)
  await h.locator('.body textarea').fill('一起装订一本手账，报名费含材料。')
  await place.fill(location)
  await h.locator('.event-host input').fill(hostDisplay)
  await h.locator('.quota input').fill('8')
  await h.locator('.fee-paid').click()
  await h.locator('.fee-input input').fill('25')
  await h.locator('.pay-note textarea').fill(payNote)
  const { entryId } = await submit(h, '.composer .publish', 'createEvent')
  assert.ok(entryId)
  const event = (state) => state.entries.find((entry) => entry.id === entryId)
  const notices = (state) => state.notices.filter((n) => n.entryId === entryId).map((n) => n.text)
  assert.equal(event(await snapshot(reader)).title, title)
  const joined = await api('action', guest.token, { type: 'join', entryId, agreeFeeFen: 2500 })
  const payment = event(joined.state).payments[0]
  assert.equal(payment.status, 'pending')
  await h.locator('.schedule .fact').filter({ hasText: '已报名 1 / 8 人' }).waitFor()
  assert.equal(event(await snapshot(reader)).hostName, hostDisplay)
  await h.locator('.detail .author .name').filter({ hasText: hostDisplay }).waitFor()
  await h.locator('.detail .author .tag').filter({ hasText: '代发' }).waitFor()
  await capture(h, '1366-host', '.detail .author', '.detail .author')

  stage = 'admin search and filter at 320px'
  await a.locator('.nav-item').filter({ hasText: '我的' }).click()
  await a.locator('.management').click()
  await a.locator('.admin .tab').filter({ hasText: '活动管理' }).click()
  const search = a.locator('.event-search input')
  const filter = (hasText) => a.locator('.event-filter').filter({ hasText }).click()
  const row = a.locator('.admin-events .event-row')
  const empty = a.locator('.admin-events .empty')
  const controls = '.admin .tab, .admin-events, .event-filter, .event-row, .event-reason, .event-action'
  await row.filter({ hasText: title }).waitFor()
  await search.fill('无匹配活动')
  await empty.waitFor()
  await search.fill('手工装订')
  await row.filter({ hasText: hostName }).waitFor()
  await search.fill(hostName)
  await filter('已下架')
  await empty.waitFor()
  await filter('未开始')
  await row.filter({ hasText: '查看并下架' }).waitFor()
  await capture(a, '320-list', '.event-row', controls)
  await row.click()
  stage = 'hide with a private reason'
  assert.equal(await a.locator('.detail .edit-event').count(), 0)
  assert.equal(await h.locator('.detail .hide-event').count(), 0)
  await a.locator('.hide-event').click()
  await a.locator('.hide-reason textarea').fill(reason)
  const dialog = '.visibility-dialog, .hide-reason, .confirm-visibility, .dismiss-visibility'
  await capture(a, '320-hide', '.visibility-dialog', dialog)
  const hidden = await submit(a, '.confirm-visibility', 'setEventHidden')
  assert.equal(event(hidden.state).hidden, true)
  assert.equal(event(hidden.state).hiddenReason, reason)
  await a.locator('.restore-event').waitFor()
  await h.locator('.detail .hidden-reason').filter({ hasText: reason }).waitFor()
  assert.ok(notices(await snapshot(host)).some((text) => text.includes(reason)))
  await a.goBack()
  await filter('已下架')
  await row.locator('.event-reason').filter({ hasText: reason }).waitFor()
  await row.filter({ hasText: '查看并恢复' }).waitFor()
  await capture(a, '320-hidden', '.event-row', controls)

  async function checkHidden(expectedTitle) {
    const participant = await snapshot(guest)
    const item = event(participant)
    assert.equal(item.hidden, true)
    assert.equal(item.title, expectedTitle)
    assert.deepEqual(item.attendees, [guest.state.me.id])
    assert.deepEqual(item.payments, [payment])
    assert.equal(item.payNote, payNote)
    assert.ok(!JSON.stringify(participant).includes(reason))
    assert.ok(notices(participant).some((text) => text.includes('已下架')))
    const outsider = await snapshot(reader)
    assert.equal(event(outsider), undefined)
    assert.deepEqual(notices(outsider), [])
  }
  await checkHidden(title)

  stage = 'host edits hidden event at 1366px without changing fees'
  await h.locator('.detail .edit-event').click()
  await h.waitForFunction(
    (value) => document.querySelector('.composer .headline input')?.value === value,
    title,
  )
  await h.locator('.event-edit-hidden').filter({ hasText: reason }).waitFor()
  await h.locator('.fee-locked').waitFor()
  await h.locator('.fee-free[disabled]').waitFor()
  await h.locator('.fee-paid[disabled]').waitFor()
  assert.ok(await h.locator('.fee-input input').isDisabled())
  assert.ok(await h.locator('.pay-note textarea').isDisabled())
  assert.equal(await place.inputValue(), location)
  assert.equal(await h.locator('.event-host input').inputValue(), hostDisplay)
  assert.equal(await h.locator('.quota input').inputValue(), '8')
  await h.locator('.headline input').fill(updated)
  await place.fill(newLocation)
  await h.locator('.quota input').fill('12')
  await capture(h, '1366-edit', '.fee-locked', '.event-edit-info, .pricing, .fee-locked, .settings, .publish')
  const edited = event((await submit(h, '.composer .publish', 'editEventProgram')).state)
  assert.equal(edited.title, updated)
  assert.equal(edited.location, newLocation)
  assert.equal(edited.hostName, hostDisplay)
  assert.equal(edited.capacity, 12)
  assert.equal(edited.feeFen, 2500)
  assert.equal(edited.payNote, payNote)
  assert.equal(edited.hiddenReason, reason)
  await h.locator('.detail .headline').filter({ hasText: updated }).waitFor()
  await h.locator('.detail .event-hidden').waitFor()
  await h.locator('.schedule .fact').filter({ hasText: newLocation }).waitFor()
  await h.locator('.schedule .fact').filter({ hasText: '已报名 1 / 12 人' }).waitFor()
  await capture(h, '1366-hidden', '.edit-event', '.detail .event-hidden, .event-actions, .edit-event')
  await checkHidden(updated)
  assert.ok(
    notices(await snapshot(guest)).some((text) => text.includes(updated) && text.includes(newLocation)),
  )
  assert.ok(notices(await snapshot(admin)).some((text) => text.includes(updated) && text.includes('复核')))

  stage = 'admin restores edited event and verifies notifications'
  await row.filter({ hasText: updated }).click()
  await a.locator('.detail .hidden-reason').filter({ hasText: reason }).waitFor()
  await a.locator('.restore-event').click()
  await capture(a, '320-restore', '.visibility-dialog', dialog)
  const restored = await submit(a, '.confirm-visibility', 'setEventHidden')
  assert.ok(!event(restored.state).hidden)
  await a.locator('.hide-event').waitFor()
  await h.locator('.detail .event-hidden').waitFor({ state: 'detached' })
  await a.goBack()
  await filter('已下架')
  await empty.waitFor()
  await filter('全部')
  await row.filter({ hasText: updated }).waitFor()
  await capture(a, '320-restored', '.event-row', controls)
  for (const account of [guest, host, reader]) {
    const state = await snapshot(account)
    const item = event(state)
    assert.equal(item.title, updated)
    assert.equal(item.location, newLocation)
    assert.equal(item.capacity, 12)
    assert.ok(!item.hidden && !item.hiddenReason)
    assert.deepEqual(item.attendees, [guest.state.me.id])
    if (account === reader) {
      assert.ok(!item.payNote && !item.payments)
      assert.deepEqual(notices(state), [])
    } else {
      assert.deepEqual(item.payments, [payment])
      assert.ok(notices(state).some((text) => text.includes(updated) && text.includes('已恢复')))
    }
  }
  stage = 'organizer with admin rights uses the event footer'
  const own = await api('action', admin.token, {
    type: 'create',
    kind: 'event',
    category: '兴趣生活',
    title: '管理员发起的读书会',
    location,
    startsAt: Date.now() + 86400000,
    deadline: Date.now() + 7200000,
    capacity: 8,
  })
  await a.goto(site.origin + '/#/pages/detail?id=' + own.entryId)
  const footer = a.locator('.story .actions .event-actions')
  await footer.locator('.edit-event').waitFor()
  for (const width of [320, 960, 1366]) {
    await a.setViewportSize({ width, height: 860 })
    await capture(
      a,
      width + '-actions',
      '.edit-event',
      '.story .actions, .event-actions, .event-actions button',
    )
    const boxes = await footer
      .locator('uni-button')
      .evaluateAll((buttons) => buttons.map((el) => el.getBoundingClientRect().toJSON()))
    const [edit, hide, remove] = boxes
    assert.equal(boxes.length, 3)
    assert.ok(edit.right < hide.left && hide.right < remove.left)
    assert.ok(boxes.every((box) => box.top === edit.top))
    const bar = await a.locator('.story .actions').boundingBox()
    assert.ok(Math.abs(remove.right - (bar.x + bar.width)) <= 1)
    if (width >= 960) {
      const discussion = await a.locator('.story .discuss').boundingBox()
      assert.ok(Math.abs(discussion.y + discussion.height / 2 - (edit.top + edit.height / 2)) < 2)
    }
  }
  await footer.locator('.delete-event').press('Enter')
  await a.locator('.uni-modal').filter({ hasText: '删除活动' }).getByText('取消', { exact: true }).click()
  await footer.locator('.hide-event').press('Space')
  await a.locator('.dismiss-visibility').click()
  assert.ok((await snapshot(admin)).entries.some((entry) => entry.id === own.entryId && !entry.hidden))

  stage = 'transfer is blocked while payments are open'
  const blocked = await fetch(site.origin + '/api/action', {
    method: 'POST',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + host.token,
    },
    body: JSON.stringify({ type: 'transferEvent', entryId, memberId: reader.state.me.id }),
  })
  assert.equal(blocked.status, 409)
  assert.ok((await blocked.json()).error.includes('款项'))

  stage = 'transfer organizer and keep creator history'
  const handoff = await api('action', host.token, {
    type: 'create',
    kind: 'event',
    category: '兴趣生活',
    title: '代发后转让的手作课',
    location,
    hostName: hostDisplay,
    startsAt: Date.now() + 86400000,
    deadline: Date.now() + 7200000,
    capacity: 8,
  })
  await h.goto(site.origin + '/#/pages/detail?id=' + handoff.entryId)
  await h.locator('.transfer-event').click()
  await h.locator('.transfer-search input').fill('旁观')
  await h.locator('.transfer-member').filter({ hasText: '旁观成员' }).click()
  const transferred = await submit(h, '.confirm-transfer', 'transferEvent')
  const given = transferred.state.entries.find((entry) => entry.id === handoff.entryId)
  assert.equal(given.authorId, reader.state.me.id)
  assert.equal(given.createdBy, host.state.me.id)
  assert.ok(!given.hostName)
  await h.locator('.detail .author .name').filter({ hasText: '旁观成员' }).waitFor()
  await h.locator('.detail .author .tag').filter({ hasText: '湖畔手作社 创建' }).waitFor()
  await capture(h, '1366-transferred', '.detail .author', '.detail .author')
  await h.locator('.transfer-event').waitFor({ state: 'detached' })
  const denied = await fetch(site.origin + '/api/action', {
    method: 'POST',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + host.token,
    },
    body: JSON.stringify({ type: 'cancel', entryId: handoff.entryId, version: given.eventVersion ?? 0 }),
  })
  assert.equal(denied.status, 403)
  const readerNotices = (await snapshot(reader)).notices.map((n) => n.text)
  assert.ok(readerNotices.some((text) => text.includes('转给了你')))

  assert.deepEqual(errors, [])
  console.log('PASS shared event search, hide, locked-fee edit, restore, visibility and notices')
}

try {
  stage = 'loopback Worker and browser'
  site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
  assert.equal(new URL(site.origin).hostname, '127.0.0.1')
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  await exercise()
} catch (error) {
  // Playwright failures can contain credentials or rendered DOM.
  console.error(
    'FAIL',
    stage,
    error.name,
    String(error.stack).match(/event-management-ui\.mjs:\d+:\d+/)?.[0] || '',
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  await site?.close()
}
