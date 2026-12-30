// Real H5 and the compiled WeChat store share only a disposable loopback Worker.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'
import { weixinRoom } from './stickers-weixin.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const errors = []
let browser, mp, miniRoom

async function api(path, data, user) {
  const res = await fetch(site.origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      ...(user && { Authorization: 'Bearer ' + user.token }),
    },
    body: data && JSON.stringify(data),
  })
  const result = await res.json()
  assert.equal(res.status, 200, result.error)
  return result
}
const act = (user, type, data) => api('action', { type, ...data }, user)

async function open(user, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 375, height: 812 } : { width: 1360, height: 890 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const { invite } = await act(user, 'deviceCode')
  await page.goto(site.origin)
  await page.locator('.login-mode').click()
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  return page
}

async function exercise(admin, user, entryId) {
  const { store } = mp
  const direct = !entryId
  const kind = direct ? 'direct' : 'event'
  const label = direct ? 'direct-375' : 'event-desktop'
  const targetId = entryId || store.state.me.id
  const peer = { kind, targetId: entryId || user.state.me.id }
  const history = async () => (await store.chatRequest({ ...peer, op: 'list' })).messages
  const reply = (body, id) =>
    store.chatRequest({
      ...peer,
      op: 'send',
      body,
      clientId: label + '-' + id,
      ...(!direct && {
        joinVersion: store.state.chats.find((c) => c.kind === kind && c.targetId === entryId).joinVersion,
      }),
    })
  const page = await open(user, direct)
  await page.goto(
    site.origin + (direct ? '/#/pages/chat?' : '/#/room/chat?') + new URLSearchParams({ kind, id: targetId }),
  )
  await page.waitForURL('**/#/room/chat?**')
  miniRoom = await weixinRoom(store, kind, peer.targetId)
  const room = page.locator('.chat-room')
  const panel = room.locator('.stickers-panel')
  const toggle = room.locator('.stickers-toggle:not([disabled])')
  const input = room.locator('.chat-compose textarea')
  const stickers = room.locator('.chat-log .chat-sticker')
  const draft = '周末一起去走走吧'
  const packs = []
  const sent = []
  await input.fill(draft)
  for (const index of [0, 1]) {
    if (!(await panel.isVisible())) await toggle.click()
    await panel.waitFor()
    const tabs = panel.locator('.stickers-tab')
    assert.equal(await tabs.count(), 2)
    await tabs.nth(index).click()
    const choices = panel.locator('.sticker-choice')
    await choices.first().waitFor()
    const pack = await choices.evaluateAll((items) => items.map((item) => item.dataset.code))
    assert.equal(pack.length, 18)
    for (const code of pack) assert.match(code, /^\[表情·.+\]$/)
    packs.push(pack)
    assert.equal(new Set(packs.flat()).size, packs.length * 18)
    await panel.locator('.sticker-choice:not([disabled])').first().click()
    await room.locator(`.mine .chat-sticker[data-code="${pack[0]}"]`).waitFor()
    await room.locator('.chat-send:not([disabled])').waitFor()
    assert.equal(await input.inputValue(), draft)
    sent.push(pack[0])
    assert.deepEqual(
      Array.from(await history(), (row) => row.body),
      sent,
    )
    await miniRoom.send(index, pack, 1)
    await room.locator(`.message:not(.mine) .chat-sticker[data-code="${pack[1]}"]`).waitFor()
    sent.push(pack[1])
    miniRoom.check(sent)
  }
  if (!(await panel.isVisible())) await toggle.click()
  await panel
    .locator('.stickers-tab')
    .nth(direct ? 0 : 1)
    .click()
  await page.waitForFunction(() => {
    const choices = document.querySelectorAll('.sticker-choice')
    return choices.length === 18 && [...choices].every((el) => el.querySelector('img')?.naturalWidth)
  })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label)
  await page.screenshot({ path: '.qa/stickers-' + label + '-panel.png', animations: 'disabled' })
  await toggle.click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await room.locator('.chat-bubble').count(), 0)
  assert.equal(await input.inputValue(), draft)
  await page.waitForFunction(() => {
    const images = document.querySelectorAll('.chat-sticker img')
    return images.length === 4 && [...images].every((img) => img.naturalWidth > 0)
  })
  await page.screenshot({ path: '.qa/stickers-' + label + '.png', animations: 'disabled' })
  miniRoom.close()
  miniRoom = undefined
  // A failed local image must fall back to its readable code without altering history.
  const missing = '**/room/static/stickers/a01.png'
  await page.route(missing, (route) => route.fulfill({ status: 404, body: '' }))
  await page.reload()
  await room.locator('.chat-bubble').filter({ hasText: sent[0] }).waitFor()
  await toggle.click()
  await panel.locator('.sticker-choice').first().locator('.missing').waitFor()
  await panel.locator('.sticker-choice').first().filter({ hasText: '今晚谁来' }).waitFor()
  await toggle.click()
  await page.unroute(missing)
  const unknown = '[表情·未来伙伴·未知款]'
  await reply(unknown, 'unknown')
  const text = room.locator('.chat-bubble').filter({ hasText: unknown })
  await text.waitFor()
  await page.reload()
  await text.waitFor()
  assert.deepEqual(await stickers.evaluateAll((items) => items.map((el) => el.dataset.code)), sent)

  const flagged = page.locator(`.chat-sticker[data-code="${sent[1]}"]`)
  await room.locator('.message-body').filter({ has: flagged }).locator('.report-message').click()
  await room.locator('.report-reason textarea').fill('测试移除单条表情')
  await room.locator('.report-confirm .chat-send:not([disabled])').click()
  await room.locator('.report-form').waitFor({ state: 'detached' })
  const { chatReports } = (await api('state', null, admin)).state
  assert.equal(chatReports.length, 1)
  assert.equal(chatReports[0].body, sent[1])
  await act(admin, 'resolveChatReport', { reportId: chatReports[0].id, remove: true })
  await room.locator('.chat-system').filter({ hasText: '该消息已移除' }).waitFor()
  assert.equal(await flagged.count(), 0)
  assert.equal(await stickers.count(), 3)
  const rows = await history()
  assert.equal(rows[1].removed, true)
  assert.ok(!JSON.stringify(rows).includes(sent[1]))
  // Drop the responses for a committed text and a sticker. Retrying either
  // must not change the other message's key or invalidate the text draft.
  const attempts = []
  await page.route(site.origin + '/api/action', async (route) => {
    const data = route.request().postDataJSON()
    if (data.type !== 'chat' || data.op !== 'send') return route.fallback()
    attempts.push(data)
    if (attempts.length > 2) return route.fallback()
    const response = await route.fetch()
    assert.equal(response.status(), 200)
    await route.fulfill({ status: 502, json: { error: '测试回执丢失' } })
  })
  const sendText = room.locator('.chat-send:not([disabled])')
  await input.fill(draft)
  await sendText.click()
  await room.locator('.mine .chat-bubble').filter({ hasText: draft }).waitFor()
  await sendText.waitFor()
  assert.equal(await input.inputValue(), draft)
  await page.setViewportSize(direct ? { width: 320, height: 568 } : { width: 1024, height: 320 })
  await toggle.click()
  await panel
    .locator('.stickers-tab')
    .nth(direct ? 0 : 1)
    .click()
  const last = panel.locator('.sticker-choice').last()
  await last.scrollIntoViewIfNeeded()
  const bounds = await last.boundingBox()
  assert.ok(
    bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height + 1,
    'Last sticker reachable ' + label,
  )
  await page.screenshot({ path: '.qa/stickers-' + label + '-compact.png', animations: 'disabled' })
  await last.click()
  const lastCode = packs[direct ? 0 : 1][17]
  await room.locator('.mine .chat-sticker[data-code="' + lastCode + '"]').waitFor()
  await sendText.waitFor()
  assert.equal(await input.inputValue(), draft)
  await toggle.click()
  await sendText.click()
  await page.waitForFunction(() => document.querySelector('.chat-compose textarea').value === '')
  await toggle.click()
  for (const n of [4, 5]) {
    const response = page.waitForResponse(
      (r) => r.url() === site.origin + '/api/action' && r.request().postDataJSON()?.op === 'send',
    )
    await last.click()
    assert.equal((await response).status(), 200)
    await panel.locator('.sticker-choice:not([disabled])').last().waitFor()
    assert.equal(attempts.length, n)
  }
  assert.deepEqual(
    attempts.map((a) => a.body),
    [draft, lastCode, draft, lastCode, lastCode],
  )
  assert.equal(attempts[0].clientId, attempts[2].clientId)
  assert.equal(attempts[1].clientId, attempts[3].clientId)
  assert.notEqual(attempts[3].clientId, attempts[4].clientId)
  assert.notEqual(attempts[0].clientId, attempts[1].clientId)
  assert.deepEqual(
    Array.from((await history()).slice(rows.length), (row) => row.body),
    [draft, lastCode, lastCode],
  )
  if (!direct) {
    const joinVersion = store.state.chats.find(
      (c) => c.kind === 'event' && c.targetId === entryId,
    ).joinVersion
    const stale = () =>
      store.chatRequest({ ...peer, op: 'send', joinVersion, clientId: 'delayed-sticker', body: lastCode })
    assert.ok(await store.act('leave', { entryId }))
    await assert.rejects(stale(), (e) => e.status === 403)
    assert.ok(await store.act('join', { entryId }))
    await assert.rejects(stale(), (e) => e.status === 409)
    assert.equal((await history()).length, 0)
    for (const key of ['Enter', 'Space']) {
      await page.goto(site.origin + '/#/pages/chat?kind=direct')
      const back = page.locator('.empty .secondary').filter({ hasText: '返回' })
      await back.waitFor()
      assert.equal(await back.getAttribute('tabindex'), '0')
      await back.press(key)
      await back.waitFor({ state: 'hidden' })
    }
  }
  await page.close()
  console.log(
    'PASS',
    label,
    'both compiled pickers, cross-client replies, both image fallbacks, reload, removal, compact layout, lost-ack retries and intentional repeat',
  )
}

try {
  mkdirSync('.qa', { recursive: true })
  const admin = await api('login', { invite: site.code, name: '测试管理员' })
  const join = async (name) => ({ name, invite: (await act(admin, 'invite')).invite })
  const user = await api('login', await join('云朵'))
  const { entryId } = await act(user, 'create', {
    kind: 'event',
    category: '兴趣生活',
    title: '周末一起逛植物园',
    body: '午后一起来散步',
    location: '南门集合',
    capacity: 12,
    images: [],
    startsAt: Date.now() + 86400000,
    deadline: Date.now() + 3600000,
  })
  assert.ok(entryId)
  mp = weixinFixture(site)
  assert.ok(await mp.store.login(await join('阿青')))
  assert.ok(await mp.store.act('join', { entryId }))
  const stop = Date.now() + 9000
  while (mp.store.syncStatus.value !== 'live') {
    assert.ok(Date.now() < stop, 'WeChat store connected')
    await sleep(60)
  }
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  await exercise(admin, user)
  assert.deepEqual(mp.errors, [])
  await exercise(admin, user, entryId)
  assert.deepEqual(errors, [])
  // The only rejected requests must be the two stale group sends above.
  assert.deepEqual(mp.errors, ['403 /api/action', '409 /api/action'])
} finally {
  miniRoom?.close()
  mp?.close()
  await browser?.close()
  await site.close()
}
