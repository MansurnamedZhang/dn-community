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
const confirmed = '.message.mine:not(.pending):not(.failed)'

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
  await page.locator('.web-code-mode').click()
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  return page
}

async function checkDelivery(page, history, before, pack, codes, draft) {
  const room = page.locator('.chat-room')
  const input = room.locator('.chat-compose textarea')
  const send = room.locator('.chat-send:not([disabled])')
  const toggle = room.locator('.stickers-toggle')
  const panel = room.locator('.stickers-panel:visible')
  const choices = panel.locator('.sticker-choice:visible:not([disabled])')
  const lastCode = codes.at(-1)
  const sticker = (state, code) => room.locator(`${state} .chat-sticker[data-code="${code}"]`)
  const bubble = (state, body) => room.locator(state + ' .chat-bubble').filter({ hasText: body })
  const openPack = async () => {
    if (!(await panel.isVisible())) await toggle.click()
    await panel.locator('.stickers-tab').nth(pack).click()
    await choices.last().waitFor()
    assert.equal(await choices.last().getAttribute('data-code'), lastCode)
  }
  const closePack = async () => {
    if (await panel.isVisible()) await toggle.click()
    await panel.waitFor({ state: 'hidden' })
  }
  const received = async () => Array.from((await history()).slice(before), (row) => row.body)
  const url = site.origin + '/api/action'
  const attempts = []
  const firstPair = Promise.withResolvers()
  const repeat = Promise.withResolvers()
  const lost = ['这条消息的回执在途中丢失', codes.at(-2)]
  const dropped = new Set()
  await page.route(url, async (route) => {
    const data = route.request().postDataJSON()
    if (data.type !== 'chat' || data.op !== 'send') return route.fallback()
    attempts.push(data)
    if (attempts.length <= 2) {
      await firstPair.promise
      return route.fulfill({ status: 502, json: { error: '测试发送前断网' } })
    }
    if (lost.includes(data.body) && !dropped.has(data.body)) {
      const response = await route.fetch({ maxRedirects: 0 })
      if (response.status() !== 200) return route.fulfill({ response })
      dropped.add(data.body)
      return route.fulfill({ status: 502, json: { error: '测试回执丢失' } })
    }
    if (attempts.length > 4) await repeat.promise
    return route.fallback()
  })

  // Keep the first request in flight so a disabled composer or a missing local row cannot pass.
  const nextDraft = '还有一条没写完的草稿'
  try {
    await input.fill(draft)
    await send.click()
    await bubble('.message.mine.pending', draft).waitFor()
    assert.equal(await input.inputValue(), '')
    await input.fill(nextDraft)
    await send.waitFor()
    await openPack()
    await choices.last().click()
    await sticker('.message.mine.pending', lastCode).waitFor()
    assert.equal(await room.locator('.message.mine.pending').count(), 2)
    assert.equal(await input.inputValue(), nextDraft)
  } finally {
    firstPair.resolve()
  }
  await closePack()
  const failed = room.locator('.message.mine.failed')
  const retryText = failed.filter({ hasText: draft }).locator('.retry-send')
  const retrySticker = failed
    .filter({ has: page.locator(`.chat-sticker[data-code="${lastCode}"]`) })
    .locator('.retry-send')
  await retryText.waitFor()
  await retrySticker.waitFor()
  await page.screenshot({
    path: '.qa/stickers-' + (pack ? 'desktop' : 'mobile') + '-retry.png',
    animations: 'disabled',
  })
  assert.deepEqual(await received(), [])
  await retryText.click()
  await bubble(confirmed, draft).waitFor()
  await retrySticker.click()
  await sticker(confirmed, lastCode).waitFor()
  assert.equal(await failed.count(), 0)
  assert.equal(await input.inputValue(), nextDraft)
  assert.deepEqual(
    attempts.map((a) => a.body),
    [draft, lastCode, draft, lastCode],
  )
  assert.equal(attempts[0].clientId, attempts[2].clientId)
  assert.equal(attempts[1].clientId, attempts[3].clientId)
  assert.notEqual(attempts[0].clientId, attempts[1].clientId)
  assert.deepEqual(await received(), [draft, lastCode])

  // Two intentional repeats before the first confirmation must get independent keys.
  try {
    await openPack()
    await choices.last().click()
    await choices.last().click()
    await sticker('.message.mine.pending', lastCode).nth(1).waitFor()
    assert.equal(await input.inputValue(), nextDraft)
    await closePack()
    await send.click()
    await bubble('.message.mine.pending', nextDraft).waitFor()
    assert.equal(await input.inputValue(), '')
  } finally {
    repeat.resolve()
  }
  await sticker(confirmed, lastCode).nth(2).waitFor()
  await bubble(confirmed, nextDraft).waitFor()
  const expected = [draft, lastCode, lastCode, lastCode, nextDraft]
  assert.deepEqual(
    attempts.slice(4).map((a) => a.body),
    expected.slice(2),
  )
  assert.equal(new Set(attempts.map((a) => a.clientId)).size, expected.length)
  assert.deepEqual(await received(), expected)

  // Both writes commit before the synthetic 502. Live history must reconcile each local row once.
  for (const body of lost) {
    const response = page.waitForResponse(
      (res) => res.url() === url && res.request().postDataJSON()?.body === body,
    )
    if (body === lost[0]) {
      await input.fill(body)
      await send.click()
    } else {
      await input.fill(nextDraft)
      await openPack()
      await choices.nth(codes.indexOf(body)).click()
      await closePack()
    }
    assert.equal((await response).status(), 502)
    const message = body === lost[0] ? bubble(confirmed, body) : sticker(confirmed, body)
    await message.waitFor()
    assert.equal(await message.count(), 1)
    assert.equal(await input.inputValue(), body === lost[0] ? '' : nextDraft)
    expected.push(body)
    assert.deepEqual(await received(), expected)
    assert.equal(new Set(attempts.filter((a) => a.body === body).map((a) => a.clientId)).size, 1)
  }
  assert.equal(await room.locator('.message.mine.pending, .message.mine.failed').count(), 0)
  await page.unroute(url)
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
  const panel = room.locator('.stickers-panel:visible')
  const choices = panel.locator('.sticker-choice:visible')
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
    await choices.first().waitFor()
    const pack = await choices.evaluateAll((items) => items.map((item) => item.dataset.code))
    assert.equal(pack.length, 18)
    for (const code of pack) assert.match(code, /^\[表情·.+\]$/)
    packs.push(pack)
    assert.equal(new Set(packs.flat()).size, packs.length * 18)
    await choices.first().click()
    await room.locator(`${confirmed} .chat-sticker[data-code="${pack[0]}"]`).waitFor()
    assert.equal(await input.inputValue(), draft)
    sent.push(pack[0])
    assert.deepEqual(
      Array.from(await history(), (row) => row.body),
      sent,
    )
    await miniRoom.check(sent)
    await miniRoom.send(index, pack, 1)
    await room.locator(`.message:not(.mine) .chat-sticker[data-code="${pack[1]}"]`).waitFor()
    sent.push(pack[1])
    await miniRoom.check(sent)
  }
  if (!(await panel.isVisible())) await toggle.click()
  await panel
    .locator('.stickers-tab')
    .nth(direct ? 0 : 1)
    .click()
  await page.waitForFunction(() => {
    const choices = [...document.querySelectorAll('.sticker-choice')].filter(
      (el) => el.getClientRects().length,
    )
    return choices.length === 18 && choices.every((el) => el.querySelector('img')?.naturalWidth)
  })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label)
  await page.screenshot({ path: '.qa/stickers-' + label + '-panel.png', animations: 'disabled' })
  // Switch tabs and reopen without replacing the decoded thumbnail elements.
  const thumb = await choices.first().locator('img').elementHandle()
  assert.ok(thumb)
  await panel
    .locator('.stickers-tab')
    .nth(direct ? 1 : 0)
    .click()
  await toggle.click()
  await panel.waitFor({ state: 'hidden' })
  await toggle.click()
  await panel
    .locator('.stickers-tab')
    .nth(direct ? 0 : 1)
    .click()
  assert.ok(
    await choices
      .first()
      .locator('img')
      .evaluate((img, old) => img === old && img.naturalWidth > 0, thumb),
  )
  await thumb.dispose()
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
  await choices.first().locator('.missing').waitFor()
  await choices.first().filter({ hasText: '今晚谁来' }).waitFor()
  await toggle.click()
  await page.unroute(missing)
  await toggle.click()
  await choices.first().locator('.sticker-thumb img').waitFor({ state: 'attached' })
  await page.waitForFunction(() => document.querySelector('.sticker-choice .sticker-thumb img')?.naturalWidth)
  assert.equal(await choices.first().locator('.missing').count(), 0)
  await toggle.click()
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
  const viewport = page.viewportSize()
  const pack = direct ? 0 : 1
  const lastCode = packs[pack].at(-1)
  await input.fill(draft)
  await page.setViewportSize(direct ? { width: 320, height: 568 } : { width: 1024, height: 320 })
  await toggle.click()
  await panel.locator('.stickers-tab').nth(pack).click()
  const last = choices.last()
  await last.scrollIntoViewIfNeeded()
  const bounds = await last.boundingBox()
  assert.ok(
    bounds && bounds.y >= 0 && bounds.y + bounds.height <= page.viewportSize().height + 1,
    'Last sticker reachable ' + label,
  )
  await page.screenshot({ path: '.qa/stickers-' + label + '-compact.png', animations: 'disabled' })
  await toggle.click()
  await panel.waitFor({ state: 'hidden' })
  await page.setViewportSize(viewport)
  await checkDelivery(page, history, rows.length, pack, packs[pack], draft)
  const beforeBurst = (await history()).length
  miniRoom = await weixinRoom(store, kind, peer.targetId)
  const code = packs[0][2]
  const expected = await miniRoom.burst(code, beforeBurst)
  await room.locator(`.message:not(.mine) .chat-sticker[data-code="${code}"]`).nth(1).waitFor()
  await room.locator('.message:not(.mine) .chat-bubble').filter({ hasText: expected[1] }).waitFor()
  assert.deepEqual(
    Array.from((await history()).slice(beforeBurst), (row) => row.body),
    expected,
  )
  miniRoom.close()
  miniRoom = undefined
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
    'both compiled pickers, cross-client replies, image fallbacks, reload, removal, compact layout, H5 and WeChat queues, retries, intentional repeats and lost-ack reconciliation',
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
