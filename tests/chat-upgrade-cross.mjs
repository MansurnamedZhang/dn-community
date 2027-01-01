// Two independent browser sessions backed by a fresh loopback-only shared Worker.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'
import { openWeixinChat } from './stickers-weixin.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const errors = []
let browser, desktop, phone, mp, mpRoom
let stage = 'seed'

async function api(path, user, payload) {
  const response = await fetch(site.origin + '/api/' + path, {
    method: payload ? 'POST' : 'GET',
    headers: {
      Origin: site.origin,
      'Content-Type': 'application/json',
      ...(user && { Authorization: 'Bearer ' + user.token }),
    },
    body: payload && JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  })
  const result = await response.json()
  assert.equal(response.status, 200, result.error)
  return result
}
const act = (user, type, fields) => api('action', user, { type, ...fields })
const chat = async (user, room, op, fields) => (await act(user, 'chat', { ...room, op, ...fields })).chat
async function summary(user, room) {
  const { state } = await api('state', user)
  return state.chats.find((c) => c.kind === room.kind && c.targetId === room.targetId)
}
async function until(test, label) {
  const deadline = Date.now() + 9000
  while (!(await test())) {
    assert.ok(Date.now() < deadline, label)
    await sleep(75)
  }
}
const named = (page, selector, hasText) => page.locator(selector).filter({ hasText })
const inbox = (page) => named(page, '.nav-item', '消息')
const composer = (page) => page.locator('.chat-compose textarea:visible')
const message = (page, text) =>
  page.locator('.message:not(.pending)').filter({ has: named(page, '.chat-bubble', text) })

async function open(user, mobile) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 360, height: 800 } : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 100)))
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(site.origin + '/') || /^(data|blob):/.test(route.request().url())
      ? route.continue()
      : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.origin !== site.origin.replace(/^http/, 'ws'),
    (socket) => socket.close(),
  )
  const { invite } = await act(user, 'deviceCode')
  await page.goto(site.origin)
  await page.locator('.login-mode').click()
  await page.locator('.web-code-mode').click()
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  await inbox(page).click()
  return page
}

async function shot(page, name) {
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name)
  await page.screenshot({ path: '.qa/chat-upgrade-' + name + '.png', animations: 'disabled' })
}

async function checkInbox(page) {
  const columns = page.locator('.inbox .columns')
  const chats = columns.locator('.conversations')
  const notices = columns.locator('.notifications')
  await Promise.all([chats.waitFor(), notices.waitFor()])
  assert.equal(await page.locator('.inbox-tabs').count(), 0)
  const [a, b] = await Promise.all([chats.boundingBox(), notices.boundingBox()])
  assert.ok(a && b && a.width && a.height && b.width && b.height, 'both inbox panels are visible')
  if (page === phone) {
    assert.ok(a.y + a.height <= b.y + 1, 'mobile conversations must be above notifications')
    assert.ok(a.x < b.x + b.width && b.x < a.x + a.width, 'mobile panels must share a column')
  } else {
    assert.ok(a.x + a.width <= b.x + 1, 'desktop conversations must be left of notifications')
    assert.ok(a.y < b.y + b.height && b.y < a.y + a.height, 'desktop panels must share a row')
  }
}

async function send(page, text) {
  await composer(page).fill(text)
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url() === site.origin + '/api/action' &&
        ['send', 'sendContext'].includes(r.request().postDataJSON()?.op),
    ),
    page.locator('.chat-compose .chat-send:visible:not([disabled])').click(),
  ])
  assert.equal(response.status(), 200)
  await message(page, text).waitFor()
  const input = response.request().postDataJSON()
  assert.equal(input.body, text)
  return input
}

try {
  mkdirSync('.qa', { recursive: true })
  const admin = await api('login', null, { invite: site.code, name: '测试管理员' })
  const join = async (name) => api('login', null, { invite: (await act(admin, 'invite')).invite, name })
  const host = await join('云朵')
  const guest = await join('阿青')
  const title = '周末沿湖散步'
  const { entryId } = await act(host, 'create', {
    kind: 'event',
    category: '兴趣生活',
    title,
    body: '从北门出发，一起走到湖边。',
    location: '公园北门',
    capacity: 12,
    images: [],
    startsAt: Math.floor((Date.now() + 8 * 3600000) / 86400000) * 86400000 + 30 * 3600000,
    deadline: Date.now() + 3600000,
  })
  await act(guest, 'join', { entryId })
  const comment = await act(guest, 'comment', { entryId, body: '能一起拍照吗？' })
  await act(host, 'comment', { entryId, replyTo: comment.commentId, body: '可以，沿路一起拍照吧。' })
  const group = { kind: 'event', targetId: entryId }
  const direct = { kind: 'direct', targetId: host.state.me.id }
  const question = '北门有停车位吗？'
  const dm = '相机我带上啦。'
  const original = await chat(guest, group, 'send', { body: question, clientId: 'group-question' })
  await chat(host, { kind: 'direct', targetId: guest.state.me.id }, 'send', {
    body: dm,
    clientId: 'direct-camera',
  })
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  desktop = await open(host, false)
  phone = await open(guest, true)

  stage = 'stacked mobile inbox and side-by-side desktop inbox'
  const rows = phone.locator('.inbox .conversation:visible')
  const groupRow = rows.filter({ hasText: title })
  const dmRow = rows.filter({ hasText: dm })
  const dot = inbox(phone).locator('.red-dot')
  const badge = phone.locator('.conversations .filter-total')
  const noticeBadge = phone.locator('.notifications .filter-total')
  const filter = (text) => named(phone, '.conversations .filter-tab', text).click()
  await dmRow.locator('.chat-unread').waitFor()
  await phone.locator('.inbox .messages').waitFor()
  await checkInbox(phone)
  await checkInbox(desktop)
  const unseen = await phone.locator('.notifications .notice.unseen').count()
  assert.ok(unseen >= 2)
  assert.equal(Number(await noticeBadge.innerText()), unseen)
  assert.equal(Number(await badge.innerText()), 1)
  await shot(desktop, 'desktop-inbox')
  await shot(phone, 'phone-notices')
  const notice = phone.locator('.inbox .notice.unseen').filter({ hasText: '沿路一起拍照' })
  const welcome = phone.locator('.inbox .notice.unseen').filter({ hasText: '欢迎加入' })
  await welcome.waitFor()
  let failedOnce = false
  const failNotice = (route) => {
    if (!failedOnce && route.request().postDataJSON()?.type === 'readNotice') {
      failedOnce = true
      return route.fulfill({ status: 503, json: { error: '模拟断网' } })
    }
    return route.fallback()
  }
  await phone.route('**/api/action', failNotice)
  await welcome.click()
  await until(() => failedOnce, 'notification read failure')
  await phone.unroute('**/api/action', failNotice)
  const failureToast = phone.getByText('模拟断网', { exact: true }).first()
  await failureToast.waitFor()
  await failureToast.waitFor({ state: 'hidden' })
  await welcome.waitFor()
  let singleReads = 0
  const countReads = (r) => {
    if (r.url() === site.origin + '/api/action' && r.postDataJSON()?.type === 'readNotice') singleReads++
  }
  phone.on('request', countReads)
  await notice.evaluate((el) => {
    el.click()
    el.click()
  })
  await phone.locator('.group-chat:visible').first().waitFor()
  await until(
    async () =>
      (await api('state', guest)).state.notices.some(
        (n) => n.entryId === entryId && n.read && n.text.includes('沿路一起拍照'),
      ),
    'notification click persisted',
  )
  await phone.goBack()
  await welcome.waitFor()
  await notice.waitFor({ state: 'hidden' })
  await checkInbox(phone)
  phone.off('request', countReads)
  assert.equal(singleReads, 1, 'double click should only read once')
  assert.equal(Number(await noticeBadge.innerText()), unseen - 1)
  await phone.locator('.inbox .read').click()
  await phone.locator('.inbox .read').waitFor({ state: 'hidden' })
  await noticeBadge.waitFor({ state: 'hidden' })
  await dmRow.locator('.chat-unread').waitFor()
  assert.equal((await badge.innerText()).trim(), '1')
  assert.ok(await phone.locator('.inbox .messages').isVisible())
  assert.equal((await summary(guest, direct)).unread, 1)
  const search = phone.locator('.chat-search input')
  const toggleSearch = phone.locator('.conversations .chat-search-toggle')
  await toggleSearch.click()
  await search.fill('沿湖')
  await dmRow.waitFor({ state: 'hidden' })
  await groupRow.waitFor()
  await checkInbox(phone)
  await phone.locator('.chat-search .clear').click()
  await dmRow.waitFor()
  await toggleSearch.click()
  await search.waitFor({ state: 'hidden' })
  await filter('活动群')
  await dmRow.waitFor({ state: 'hidden' })
  await groupRow.waitFor()
  for (const option of ['私聊', '未读']) {
    await filter(option)
    await dmRow.waitFor()
    await groupRow.waitFor({ state: 'hidden' })
  }
  await filter('全部')
  await groupRow.waitFor()
  await checkInbox(phone)
  assert.match(await rows.first().innerText(), /相机/)
  console.log('PASS stacked phone and paired desktop panels, independent unread, search and four filters')

  stage = 'first direct draft without a server conversation'
  await phone.locator('.inbox .new-chat').click()
  await named(phone, '.chat-person', '测试管理员').click()
  await phone.locator('.exchange-open').waitFor()
  const firstDraft = '第一次联系，先写到这里'
  await composer(phone).fill(firstDraft)
  await phone.goBack()
  const unsent = rows.filter({ hasText: firstDraft })
  await unsent.locator('.draft').waitFor()
  assert.equal(await unsent.locator('.chat-more').count(), 0)
  assert.equal(await summary(guest, { kind: 'direct', targetId: admin.state.me.id }), undefined)
  await toggleSearch.click()
  await search.fill('第一次联系')
  await unsent.locator('.chat-row').click()
  await phone.locator('.exchange-open').waitFor()
  await until(async () => (await composer(phone).inputValue()) === firstDraft, 'first direct draft restored')
  await composer(phone).fill('')
  await phone.goBack()
  await toggleSearch.waitFor()
  if (await search.isVisible()) await toggleSearch.click()
  await dmRow.waitFor()
  await unsent.waitFor({ state: 'hidden' })
  console.log(
    'PASS single notice, failed read recovery, deep link, first unsent private draft without a server room',
  )

  stage = 'first unsent message still reachable from inbox'
  await phone.locator('.inbox .new-chat').click()
  await named(phone, '.chat-person', '测试管理员').click()
  await phone.locator('.exchange-open').waitFor()
  const greeting = '你好，想报名下一次的活动'
  const failFirst = (route) =>
    route.request().postDataJSON()?.op === 'send'
      ? route.fulfill({ status: 503, json: { error: '模拟服务暂时不可用' } })
      : route.fallback()
  await phone.route('**/api/action', failFirst)
  await composer(phone).fill(greeting)
  await phone.locator('.chat-compose .chat-send').click()
  await phone.locator('.retry-send').waitFor()
  await phone.unroute('**/api/action', failFirst)
  await phone.goBack()
  await named(phone, '.conversation .chat-row', '有待发送的消息').click()
  await phone.locator('.retry-send').click()
  await phone.locator('.message.mine:not(.pending):not(.failed)').filter({ hasText: greeting }).waitFor()
  const accepted = await chat(admin, { kind: 'direct', targetId: guest.state.me.id }, 'list')
  assert.equal(accepted.messages.length, 1)
  assert.equal(accepted.messages[0].body, greeting)
  await phone.goBack()
  await named(phone, '.conversation .chat-row', greeting).waitFor()
  assert.equal(await named(phone, '.conversation', '有待发送的消息').count(), 0)
  console.log('PASS failed first direct message remains reachable and retries exactly once')

  stage = 'pin, mute and mark read'
  async function action(row, button) {
    await row.locator('.chat-more').click()
    await row.locator('.chat-actions .' + button).click()
    await row.locator('.chat-actions').waitFor({ state: 'hidden' })
  }
  await action(dmRow, 'read-chat')
  await dmRow.locator('.chat-unread').waitFor({ state: 'hidden' })
  await dot.waitFor({ state: 'hidden' })
  assert.equal((await summary(guest, direct)).unread, 0)
  await action(groupRow, 'pin-chat')
  await rows.first().filter({ hasText: title }).waitFor()
  await action(groupRow, 'mute-chat')
  await groupRow.locator('.flags').filter({ hasText: '免打扰' }).waitFor()
  const prefs = await summary(guest, group)
  assert.ok(prefs.pinned && prefs.muted, 'pin and mute persisted together')
  const other = await summary(host, group)
  assert.ok(!other.pinned && !other.muted, 'preferences leaked to another user')

  stage = 'muted delivery and mention'
  await named(desktop, '.inbox .chat-row', title).click()
  await message(desktop, question).waitFor()
  assert.equal(await desktop.locator('.chat-rail').count(), 0)
  const update = '明天下午两点集合。'
  await send(desktop, update)
  await groupRow.filter({ hasText: update }).waitFor()
  await groupRow.locator('.chat-unread.quiet').waitFor()
  const first = await summary(guest, group)
  assert.equal(first.unread, 1)
  assert.equal(first.mentions ?? 0, 0)
  assert.equal(first.firstUnreadId, first.lastId)
  assert.equal(await dot.isVisible(), false, 'muted message raised a navigation alert')
  assert.equal(await badge.isVisible(), false)
  await filter('未读')
  await groupRow.waitFor()
  await dmRow.waitFor({ state: 'hidden' })
  await filter('全部')
  const answer = '有的，在北门东侧。'
  await message(desktop, question).locator('.reply-message').click()
  await named(desktop, '.roster-entry', '阿青').locator('.mention-member').click()
  await named(desktop, '.reply-chip', question).waitFor()
  await named(desktop, '.mention-chip', '阿青').waitFor()
  await desktop.mouse.move(10, 10)
  await shot(desktop, 'desktop-compose')
  const sent = await send(desktop, answer)
  assert.equal(sent.replyTo, original.id)
  assert.equal(sent.mentionId, guest.state.me.id)
  await dot.waitFor()
  await groupRow.filter({ hasText: answer }).waitFor()
  await groupRow.locator('.mention').filter({ hasText: '@我' }).waitFor()
  assert.equal((await badge.innerText()).trim(), '1')
  assert.equal((await groupRow.locator('.chat-unread:not(.quiet)').innerText()).trim(), '2')
  const unread = await summary(guest, group)
  assert.equal(unread.unread, 2)
  assert.equal(unread.mentions, 1)
  assert.equal(unread.firstUnreadId, first.lastId)
  assert.equal(unread.muted, true)
  const last = (await chat(guest, group, 'list')).messages.at(-1)
  assert.equal(last.mentionId, guest.state.me.id)
  assert.deepEqual(last.reply, { id: original.id, senderId: guest.state.me.id, body: question })
  await checkInbox(phone)
  await shot(phone, 'phone-inbox')
  console.log('PASS per-user pin and mute, muted unread, mention alert and stored structured reply')

  stage = 'unread divider, receipt and plain-text draft'
  await groupRow.locator('.chat-row').click()
  const received = message(phone, answer)
  await received.locator('.message-mention.me').waitFor()
  await received.locator('.message-quote').filter({ hasText: question }).waitFor()
  await phone.locator('.unread-divider + #chat-row-' + first.lastId).waitFor()
  await shot(phone, 'phone-room')
  await until(async () => !(await summary(guest, group)).unread, 'room read receipt')
  const read = await summary(guest, group)
  assert.ok(!read.firstUnreadId && !read.mentions)
  await phone.locator('.prefs-toggle').click()
  await phone.locator('.pref-pin[aria-pressed="true"]').waitFor()
  await phone.locator('.pref-mute[aria-pressed="true"]').waitFor()
  await phone.locator('.prefs-toggle').click()
  await received.locator('.reply-message').click()
  await phone.locator('.members-toggle').click()
  await named(phone, '.roster-entry', '云朵').locator('.mention-member').click()
  await phone.locator('.reply-chip').waitFor()
  await phone.locator('.mention-chip').waitFor()
  await phone.setViewportSize({ width: 320, height: 568 })
  await shot(phone, 'phone-narrow-compose')
  for (const selector of ['.cancel-reply', '.cancel-mention', '.chat-compose .chat-send']) {
    const rect = await phone.locator(selector).boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 321 && rect.y + rect.height <= 569, selector)
  }
  await phone.setViewportSize({ width: 360, height: 800 })
  const draft = '我会提前十分钟到。'
  await composer(phone).fill(draft)
  await phone.goBack()
  await groupRow.locator('.draft').waitFor()
  await groupRow.filter({ hasText: draft }).waitFor()
  await dot.waitFor({ state: 'hidden' })
  assert.equal(
    await phone.evaluate((s) => JSON.stringify([localStorage, sessionStorage]).includes(s), draft),
    false,
    'draft persisted to web storage',
  )
  await groupRow.locator('.chat-row').click()
  await received.waitFor()
  assert.equal(await composer(phone).inputValue(), draft)
  assert.equal(await phone.locator('.reply-chip, .mention-chip, .unread-divider').count(), 0)
  const resumed = await send(phone, draft)
  assert.ok(!resumed.replyTo && !resumed.mentionId)
  await message(desktop, draft).waitFor()
  console.log('PASS unread divider, live read receipt and plain text only on return')

  stage = 'desktop standalone rooms via inbox'
  const local = '群聊里的未发送记录'
  await composer(desktop).fill(local)
  await desktop.goBack()
  await checkInbox(desktop)
  const desktopGroup = named(desktop, '.inbox .chat-row', title)
  await desktopGroup.locator('.draft').waitFor()
  await desktopGroup.filter({ hasText: local }).waitFor()
  await named(desktop, '.inbox .chat-row', dm).click()
  await message(desktop, dm).waitFor()
  assert.equal(await desktop.locator('.chat-rail').count(), 0)
  assert.equal(await composer(desktop).inputValue(), '')
  assert.equal(await message(desktop, question).count(), 0)
  await shot(desktop, 'desktop-direct')
  await desktop.goBack()
  await checkInbox(desktop)
  await desktopGroup.click()
  await message(desktop, draft).waitFor()
  assert.equal(await desktop.locator('.chat-rail').count(), 0)
  assert.equal(await composer(desktop).inputValue(), local)
  await shot(desktop, 'desktop-group')
  await desktop.reload()
  await message(desktop, draft).waitFor()
  assert.equal(await composer(desktop).inputValue(), '', 'draft survived a full reload')
  console.log('PASS standalone desktop rooms via inbox, isolated in-memory drafts and reload reset')

  stage = 'unread and reference across history pages'
  await phone.goBack()
  // Leave a failed local bubble behind. While this room is closed, a full
  // page can arrive ahead of it, so the first rendered row can have a negative ID.
  await dmRow.locator('.chat-row').click()
  await message(phone, dm).waitFor()
  await phone.route('**/api/action', failFirst)
  await composer(phone).fill('稍后再发的私聊')
  await phone.locator('.chat-compose .chat-send').click()
  await phone.locator('.retry-send').waitFor()
  await phone.unroute('**/api/action', failFirst)
  await phone.goBack()
  await checkInbox(phone)
  const toGuest = { kind: 'direct', targetId: guest.state.me.id }
  const start = await chat(host, toGuest, 'send', { body: '请从北门入园', clientId: 'first-not-seen' })
  for (let i = 0; i < 30; i++) {
    await chat(host, toGuest, 'send', { body: '线路备忘 ' + (i + 1), clientId: 'route-note-' + i })
  }
  await chat(host, toGuest, 'sendContext', {
    body: '入口确认',
    clientId: 'check-entrance',
    replyTo: start.id,
  })
  await rows.filter({ hasText: '入口确认' }).locator('.chat-row').click()
  await phone.locator('.chat-item').first().locator('.retry-send').waitFor()
  const jump = phone.locator('.unread-jump')
  await jump.waitFor()
  await jump.click()
  const highlighted = phone.locator('#chat-row-' + start.id + '.highlighted')
  await highlighted.waitFor()
  const position = await phone.locator('#first-unread').boundingBox()
  const stream = await phone.locator('.chat-log').boundingBox()
  assert.ok(position && stream && position.y >= stream.y - 2 && position.y < stream.y + stream.height)
  await phone.locator('.chat-jump').click()
  await phone.locator('.message-quote:visible').filter({ hasText: '请从北门入园' }).click()
  await highlighted.waitFor()
  console.log('PASS cross-page unread and reply jump, return to latest')

  stage = 'compiled WeChat group → browser and rejoining'
  mp = weixinFixture(site)
  const { store } = mp
  assert.ok(await store.login({ invite: (await act(guest, 'deviceCode')).invite }))
  const current = () => store.state.chats.find((room) => room.kind === 'event' && room.targetId === entryId)
  await until(() => store.syncStatus.value === 'live', 'compiled store connected')
  assert.ok(current().pinned && current().muted)
  mpRoom = await openWeixinChat(store, 'event', entryId)
  const { room, chat: binding, attempts, confirmations } = mpRoom
  const tap = (element, data = room()) => data[binding(element, 'bindtap')]()
  const type = (value) => room()[binding('compose-input', 'bindinput')]({ detail: { value } })
  const rendered = () => room()[binding('chat-item', 'wx:for')]
  const quoted = rendered().find((row) => Object.values(row).includes(answer))
  assert.ok(quoted?.[binding('message-quote', 'wx:if')], 'Web quote visible in WeChat')
  tap('reply-message', quoted)
  assert.ok(room()[binding('reply-chip', 'wx:if')])
  tap('members-toggle')
  const hostRow = room()[binding('roster-entry', 'wx:for')].find(
    (row) => row[binding('mention-member', 'aria-label')] === '@提醒云朵',
  )
  assert.ok(hostRow)
  tap('mention-member', hostRow)
  assert.ok(room()[binding('mention-chip', 'wx:if')])
  const fromMini = '好的，我会在北门等你。'
  type(fromMini)
  mpRoom.submit()
  await until(() => confirmations.length === 1, 'compiled WeChat reply confirmed')
  assert.equal(attempts.length, 1)
  assert.equal(attempts[0].replyTo, last.id)
  assert.equal(attempts[0].mentionId, host.state.me.id)
  const onWeb = message(desktop, fromMini)
  await onWeb.locator('.message-mention.me').waitFor()
  await onWeb.locator('.message-quote').filter({ hasText: answer }).waitFor()
  tap('prefs-toggle')
  tap('pref-mute')
  await until(() => !current().muted, 'unmute from WeChat')
  await until(async () => !(await summary(guest, group)).muted, 'unmute synced')
  const previous = { ...current() }
  type('退群前的未发送文字')
  mpRoom.close()
  mpRoom = undefined
  assert.ok(store.chatDraft(previous))
  assert.ok(await store.act('leave', { entryId }))
  assert.equal(store.chatDraft(previous), '')
  assert.ok(await store.act('join', { entryId }))
  assert.notEqual(current().joinVersion, previous.joinVersion)
  assert.ok(!current().pinned && !store.chatDraft(current()))
  const clean = await store.chatRequest({ ...group, op: 'list' })
  assert.equal(clean.messages.length, 0)
  assert.deepEqual(mp.errors, [])
  console.log(
    'PASS compiled WeChat group selection, structured reply, directed alert, preference sync and draft isolation on rejoin',
  )

  stage = 'mobile conversation list expansion'
  await phone.goBack()
  await checkInbox(phone)
  for (const peer of [admin, await join('小叶'), await join('青禾')]) {
    await chat(peer, toGuest, 'send', { body: '周末一起去散步吧。', clientId: 'weekend-invite' })
  }
  const expand = named(phone, '.conversations .show-all', /查看全部\s*5\s*个会话/)
  await expand.waitFor()
  assert.equal(await rows.count(), 4)
  await expand.click()
  const collapse = named(phone, '.conversations .show-all', '收起')
  await collapse.waitFor()
  assert.equal(await rows.count(), 5)
  await checkInbox(phone)
  await collapse.click()
  await expand.waitFor()
  assert.equal(await rows.count(), 4)
  await checkInbox(phone)
  assert.deepEqual(errors, [])
  console.log('PASS mobile four-row preview, expand all five and collapse without hiding notifications')
  stage = 'narrow inbox with blacklist'
  const hidden = await join('临时成员')
  await act(guest, 'blockMember', { memberId: hidden.state.me.id, blocked: true })
  await phone.setViewportSize({ width: 320, height: 568 })
  await phone.locator('.conversations .blacklist').waitFor()
  await checkInbox(phone)
  await shot(phone, 'phone-narrow-inbox')
  assert.ok(
    await phone.locator('.conversations .filters').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'mobile conversation filters overflow',
  )
  await toggleSearch.click()
  await search.fill('沿湖')
  await groupRow.waitFor()
  await checkInbox(phone)
  await shot(phone, 'phone-narrow-search')
  assert.deepEqual(errors, [])
  console.log('PASS 320px mobile composer and inbox, blacklist, counters and search')
} catch (error) {
  for (const [page, label] of [
    [desktop, 'desktop'],
    [phone, 'phone'],
  ]) {
    if (page) await page.screenshot({ path: '.qa/chat-upgrade-fail-' + label + '.png' }).catch(() => {})
  }
  console.error(
    'Failure at',
    stage,
    errors.slice(0, 2),
    String(error.stack)
      .replace(/[a-f0-9]{12,}/gi, '[private]')
      .slice(0, 900),
  )
  process.exitCode = 1
} finally {
  mpRoom?.close()
  mp?.close()
  await browser?.close()
  await site.close()
}
