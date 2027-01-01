// Shared H5 against a disposable Worker. No OS clipboard, native picker or remote services.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const origin = site.origin
const errors = []
const sender = '小桐'
const receiver = '青禾'
const outside = '未加入的露营小组'
const payNote = '收款说明仅限报名者'
const contact = '联络示例-paper-88'
const body = '内部正文只供成员阅读'
const location = '湖边工坊二层'
const source = 'source-marker-719'
let browser, stage

async function post(path, data, token) {
  const response = await fetch(origin + '/api/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  assert.equal(response.status, 200, result.error)
  return result
}
const act = (user, type, data) => post('action', { type, ...data }, user.token)
const link = ({ kind, id }) => origin + '/#/pages/share?kind=' + kind + '&id=' + id
const detail = ({ kind, id }) => '#/pages/' + (kind === 'listing' ? 'listing' : 'detail') + '?id=' + id
const show = (p, css, hasText) => p.locator(css).filter({ hasText }).first().waitFor()
const tap = (p, css) => p.locator(css + ':visible').click()
const isSend = (req) => {
  if (req.url() !== origin + '/api/action' || req.method() !== 'POST') return false
  const data = req.postDataJSON()
  return data.type === 'chat' && data.op === 'send'
}

async function open(mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 890 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await context.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await context.addInitScript((native) => {
    const copies = (window.shareCopies = [])
    const shares = (window.nativeShares = [])
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          copies.push(text)
        },
      },
    })
    const exec = document.execCommand.bind(document)
    document.execCommand = (cmd, ...args) => {
      if (cmd.toLowerCase() !== 'copy') return exec(cmd, ...args)
      const el = document.activeElement
      copies.push(el?.value?.slice(el.selectionStart, el.selectionEnd) ?? getSelection().toString())
      return true
    }
    Object.defineProperty(navigator, 'share', {
      value: native
        ? async (data) => {
            shares.push(data)
            throw new DOMException('Cancelled', 'AbortError')
          }
        : undefined,
    })
    Object.defineProperty(navigator, 'canShare', { value: native ? () => true : undefined })
  }, mobile)
  const p = await context.newPage()
  p.setDefaultTimeout(9000)
  p.on('pageerror', (error) => errors.push(error.message))
  const sends = []
  p.on('request', (req) => {
    if (isSend(req)) sends.push(req.postDataJSON())
  })
  return { p, mobile, sends, layout: mobile ? 'mobile' : 'desktop' }
}

async function shot(p, label, selector) {
  // Wait for the cover transition so screenshots show the actual card.
  if (await p.locator(selector + ':visible .cover-picture').count()) {
    await p
      .locator(selector + ':visible .cover-picture.ready')
      .first()
      .waitFor()
    await p.evaluate(async () =>
      Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      ),
    )
  }
  const box = await p.locator(selector + ':visible').boundingBox()
  assert.ok(box && box.x >= -1 && box.x + box.width <= p.viewportSize().width + 1, label)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), label)
  await p.screenshot({ path: '.qa/share-' + label + '.png' })
}

// Start a fresh document even when the next URL differs only by its hash.
async function visit(p, url) {
  assert.equal(new URL(url).origin, origin)
  await p.goto('about:blank')
  await p.goto(url, { waitUntil: 'domcontentloaded' })
}
async function arrived(p, item, from = 'share') {
  const path = detail(item)
  await p.waitForURL((url) => url.hash === path || url.hash === path + '&from=' + from + '&kind=' + item.kind)
  await show(p, item.kind === 'listing' ? '.listing-detail .listing-title' : '.detail .story', item.label)
}
async function home({ p, mobile }) {
  await tap(p, mobile ? '.share-home' : '.web-page-bar .back')
  await show(p, '.nav-item:visible')
  await show(p, '.sync-state.live:visible')
  assert.doesNotMatch(p.url(), /pages\/(share|detail|listing)/)
  await p.reload()
  await show(p, '.sync-state.live:visible')
  assert.doesNotMatch(p.url(), /pages\/(share|detail|listing)/)
}
async function enter(client, item, code, name, url = link(item)) {
  const { p, layout } = client
  stage = layout + (name ? ' invitation' : ' member login') + ' via ' + item.kind
  await visit(p, url)
  await signIn(client, item, code, name)
}
async function signIn(client, item, code, name) {
  const { p, layout } = client
  await show(p, '.gate .gate-submit')
  const before = await p.locator('body').textContent()
  for (const value of [item.label, sender, receiver, body, payNote, contact, location])
    assert.ok(!before.includes(value), 'private content rendered before login')
  assert.equal(await p.locator('.detail,.listing-detail,.share-trigger').count(), 0)
  await show(p, '.share-intro')
  if (!name) await shot(p, layout + '-gate', '.gate .entrance')
  await tap(p, name ? '.join-mode' : '.login-mode')
  if (!name) await tap(p, '.web-code-mode')
  await p.locator('.gate-code input').fill(code)
  if (name) await p.locator('.gate-name input').fill(name)
  if (name) await p.locator('.policy-consent').click()
  await tap(p, '.gate-submit')
  await arrived(p, item)
  await home(client)
}

async function resumeAdmission(admin, item, mobile, earlier) {
  const client = await open(mobile)
  const { p, layout } = client
  stage = layout + ' resume admission through a share'
  const name = mobile ? '手机入驻伙伴' : '网页入驻伙伴'
  const identity = (op, fields) => act(admin, 'identity', { op, ...fields })
  const { ticket } = await identity('venueCreate', {
    label: '分享入驻',
    mode: 'review',
    limit: 1,
    hours: 3,
  })
  await visit(p, origin + '/#/pages/access?join=' + ticket)
  await p.locator('.venue-name input').fill(name)
  await p.locator('.venue-kind').filter({ hasText: '日常办公' }).click()
  await tap(p, '.policy-consent')
  await tap(p, '.venue-submit')
  await show(p, '.venue-pending')
  // A newer explicit share takes precedence over an older saved destination.
  if (earlier) {
    await visit(p, link(earlier))
    await tap(p, '.pending-application')
    await show(p, '.venue-pending', '自动打开原分享')
    await tap(p, '.access-home')
    await show(p, '.pending-application')
  }
  await visit(p, link(item))
  await show(p, '.share-intro')
  await tap(p, '.pending-application')
  await show(p, '.venue-pending')
  assert.equal(await p.locator('.share-intro').count(), 0, 'old share gate must leave the stack')
  assert.ok(!(await p.locator('body').textContent()).includes(item.label))
  if (mobile) {
    await tap(p, '.access-home')
    await show(p, '.pending-application')
    await p.reload()
    await tap(p, '.pending-application')
    await show(p, '.venue-pending', '自动打开原分享')
    assert.doesNotMatch(p.url(), /shareKind|shareId/)
  }
  const { applications } = await identity('venueList')
  const application = applications.find((row) => row.name === name)
  assert.ok(application)
  const offline = (route) => route.abort('internetdisconnected')
  if (!mobile) await p.route('**/api/state', offline)
  await identity('venueReview', { id: application.id, approve: true })
  if (!mobile) {
    await show(p, '.share-unavailable', '暂时无法打开分享')
    await p.unroute('**/api/state', offline)
    await tap(p, '.share-unavailable .primary')
  }
  await arrived(p, item)
  assert.equal(new URL(p.url()).hash, detail(item) + '&from=share&kind=' + item.kind)
  assert.equal(await p.locator('.access-page,.share-intro').count(), 0)
  await home(client)
  if (mobile) {
    assert.equal(await p.locator('.share-loading,.web-login,.gate-code,.access-page').count(), 0)
    await p.screenshot({ path: '.qa/share-approved-home.png', animations: 'disabled' })
  }
  await p.context().close()
}

async function leaveShare(member, item) {
  stage = 'return to share after failed admission, leave signed-out gate and loading page'
  const { p } = await open(true)
  const failed =
    origin + '/#/pages/access?join=' + '0'.repeat(32) + '&shareKind=' + item.kind + '&shareId=' + item.id
  await visit(p, failed)
  await tap(p, '.access-share')
  await show(p, '.share-intro')
  assert.equal(p.url(), link(item))
  await tap(p, '.gate .share-exit')
  await show(p, '.gate-submit')
  await p.waitForURL((url) => !url.hash.includes('pages/share'))
  assert.equal(await p.locator('.share-intro').count(), 0)

  await visit(p, link(item))
  const release = Promise.withResolvers()
  await p.route('**/api/state', async (route) => {
    await release.promise
    await route.continue()
  })
  await tap(p, '.login-mode')
  await tap(p, '.web-code-mode')
  await p.locator('.gate-code input').fill((await act(member, 'deviceCode')).invite)
  await tap(p, '.gate-submit')
  await tap(p, '.share-loading .share-exit')
  await p.waitForURL((url) => !url.hash.includes('pages/share'))
  release.resolve()
  await show(p, '.sync-state.live:visible')
  await show(p, '.nav-item:visible')
  assert.doesNotMatch(p.url(), /pages\/(share|detail|listing)/)
  await p.context().close()
}

async function copy(client, item, secrets) {
  const { p, mobile, layout } = client
  stage = layout + ' external share ' + item.kind
  await visit(p, origin + '/?from=' + source + detail(item) + '&access=' + source)
  await tap(p, '.share-trigger')
  await show(p, '.share-sheet')
  if (item.kind === 'event') {
    await shot(p, layout + '-sheet', '.share-sheet')
    await tap(p, '.share-close')
    await p.locator('.share-sheet').waitFor({ state: 'hidden' })
    await tap(p, '.share-trigger')
  }
  if (mobile) {
    await tap(p, '.share-native')
    await p.waitForFunction(() => window.nativeShares.length > 0)
    const shares = await p.evaluate(() => window.nativeShares)
    assert.equal(shares.length, 1)
    assert.equal(shares[0].url, link(item))
    for (const secret of [item.label, ...secrets])
      assert.ok(!JSON.stringify(shares).includes(secret), 'native share leaked private fields')
    assert.deepEqual(await p.evaluate(() => window.shareCopies), [])
    if (!(await p.locator('.share-sheet').isVisible())) await tap(p, '.share-trigger')
  } else assert.equal(await p.locator('.share-native:visible').count(), 0)
  await tap(p, '.share-copy')
  await show(p, '.share-note', '已复制')
  await p.waitForFunction(() => window.shareCopies.length > 0)
  const copies = await p.evaluate(() => window.shareCopies)
  assert.deepEqual(copies, [link(item)])
  await visit(p, copies[0])
  await arrived(p, item)
  if (item.kind === 'event') {
    await Promise.all([p.waitForURL('about:blank', { waitUntil: 'commit' }), p.goBack()])
    assert.doesNotMatch(p.url(), /pages\/(share|detail|listing)/, 'browser back reopened the shared item')
  }
  if (item.kind === 'listing') await home(client)
}

async function feed(client, event, topic, listing) {
  const { p, mobile, layout } = client
  stage = layout + ' feed actions'
  await visit(p, origin)
  await show(p, '.sync-state.live')
  const nav = async (title) => p.locator('.nav-item:visible').filter({ hasText: title }).first().click()
  const trigger = async (button, label, keyboard = false) => {
    const before = p.url()
    if (keyboard) await button.press('Enter')
    else await button.click()
    await show(p, '.share-sheet .share-card', label)
    assert.equal(await p.locator('.share-sheet:visible').count(), 1)
    assert.equal(p.url(), before, 'sharing must not navigate into the card')
    await p.keyboard.press('Escape')
    await p.locator('.share-sheet').waitFor({ state: 'detached' })
  }
  if (mobile) await p.locator('.main-stream .mode').filter({ hasText: '社区话题' }).tap()
  const topicPost = p.locator('.post:visible').filter({ hasText: topic.label }).first()
  await topicPost.waitFor()
  await shot(p, layout + '-feed', '.post')
  await trigger(topicPost.locator('.share-trigger'), topic.label)
  await nav(mobile ? '活动' : '活动日历')
  const activity = p
    .locator(mobile ? '.board .event' : 'article')
    .filter({ hasText: event.label })
    .first()
  await trigger(activity.locator('.share-trigger'), event.label)
  if (mobile) await tap(p, '.showcase-link')
  else await nav('小橱窗')
  const row = p.locator('.listing-card').filter({ hasText: listing.label })
  await trigger(row.locator('.share-trigger'), listing.label, true)
  assert.equal(client.sends.length, 0)
}

async function send(client, item, group, target, targetId) {
  const { p, sends, layout } = client
  stage = layout + ' share to ' + (group ? 'event group' : 'member')
  await visit(p, origin + '/' + detail(item))
  await arrived(p, item)
  await tap(p, '.share-trigger')
  await tap(p, group ? '.share-group' : '.share-direct')
  const search = p.locator('.share-search input')
  const options = p.locator('.share-recipient:visible')
  await show(p, '.share-recipient', target)
  assert.equal(await options.filter({ hasText: group ? outside : sender }).count(), 0)
  await options.filter({ hasText: target }).click()
  await show(p, '.share-confirm', target)
  await search.fill('不存在的候选项')
  await options.first().waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.share-confirm').filter({ hasText: target }).count(), 0)
  await search.fill(target.slice(0, 2))
  await show(p, '.share-recipient', target)
  assert.equal(await options.count(), 1)
  await shot(p, layout + '-picker', '.share-sheet')
  await options.click()
  await show(p, '.share-confirm', target)
  await shot(p, layout + '-confirm', '.share-sheet')
  assert.equal(sends.length, 0, 'sent before confirmation')
  const [response] = await Promise.all([
    p.waitForResponse((res) => isSend(res.request())),
    tap(p, '.share-send'),
  ])
  assert.equal(response.status(), 200)
  await p.locator('.share-sheet').waitFor({ state: 'hidden' })
  assert.equal(sends.length, 1)
  assert.equal(sends[0].kind, group ? 'event' : 'direct')
  assert.equal(sends[0].targetId, targetId)
  assert.ok(sends[0].body.endsWith(link(item)))
  if (group) assert.ok(Number.isInteger(sends[0].joinVersion))
  for (const value of [item.label, body, payNote, contact, source])
    assert.ok(!JSON.stringify(sends).includes(value))
}

async function receive({ p, layout }, room, item) {
  stage = layout + ' receive ' + item.kind
  await visit(p, origin)
  await show(p, '.sync-state.live')
  await p.locator('.nav-item:visible').filter({ hasText: '消息' }).click()
  await p.locator('.chat-row:visible').filter({ hasText: room }).click()
  const card = '.chat-room .share-card'
  await show(p, card, item.label)
  await shot(p, layout + '-card', card)
  await tap(p, card)
  await arrived(p, item, 'card')
  assert.equal(new URL(p.url()).hash, detail(item) + '&from=card&kind=' + item.kind)
  assert.equal(await p.locator('.share-home').count(), 0)
  await p.goBack()
  await show(p, card + ':visible', item.label)
}

async function retryAfterLostResponse({ p, sends }, item, recipient) {
  stage = 'retry a committed share after response loss'
  await visit(p, origin + '/' + detail(item))
  await arrived(p, item)
  await tap(p, '.share-trigger')
  await tap(p, '.share-direct')
  await p.locator('.share-recipient').filter({ hasText: receiver }).click()
  const initial = sends.length
  // Let the local Worker commit the message, then lose only its reply.
  let committed
  await p.route(
    origin + '/api/action',
    async (route) => {
      if (!isSend(route.request())) return route.continue()
      const response = await route.fetch({ maxRedirects: 0 })
      committed = (await response.json()).chat?.id
      await response.dispose()
      await route.abort('failed')
    },
    { times: 1 },
  )
  await show(p, '.share-confirm', receiver)
  await Promise.all([p.waitForEvent('requestfailed', isSend), tap(p, '.share-send')])
  assert.ok(Number.isInteger(committed))
  await show(p, '.share-error', '网络连接失败')
  const [retry] = await Promise.all([
    p.waitForResponse((res) => isSend(res.request())),
    tap(p, '.share-send'),
  ])
  assert.equal((await retry.json()).chat.id, committed)
  assert.equal(sends.length, initial + 2)
  assert.equal(sends[initial].targetId, recipient)
  assert.deepEqual(sends[initial + 1], sends[initial])
  await p.locator('.share-sheet').waitFor({ state: 'hidden' })
}

async function leaveDuringSend({ p }, item, host, guest, event) {
  stage = 'group membership lost in transit'
  await visit(p, origin + '/' + detail(item))
  await arrived(p, item)
  await tap(p, '.share-trigger')
  await tap(p, '.share-group')
  await p.locator('.share-recipient').filter({ hasText: event.label }).click()
  await p.route(
    origin + '/api/action',
    async (route) => {
      if (isSend(route.request())) await act(guest, 'leave', { entryId: event.id })
      await route.continue()
    },
    { times: 1 },
  )
  const [response] = await Promise.all([
    p.waitForResponse((res) => isSend(res.request())),
    tap(p, '.share-send'),
  ])
  assert.equal(response.status(), 403)
  await show(p, '.share-error')
  await show(p, '.share-send[disabled]')
  const { chat } = await act(host, 'chat', { kind: 'event', op: 'list', targetId: event.id })
  assert.equal(chat.messages.length, 0)
}

try {
  stage = 'fixtures'
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  mkdirSync('.qa', { recursive: true })
  const admin = await post('login', { invite: site.code, name: '示例管理员' })
  const invite = async () => (await act(admin, 'invite')).invite
  const a = await post('login', { invite: await invite(), name: sender })
  const b = await post('login', { invite: await invite(), name: receiver })
  const create = async (user, kind, fields) => {
    const { entryId } = await act(user, kind === 'listing' ? 'createListing' : 'create', {
      category: '日常闲聊',
      body,
      ...(kind !== 'listing' && { kind }),
      ...fields,
    })
    return { kind, id: entryId, label: fields.title || body }
  }
  const schedule = { location, startsAt: Date.now() + 86400000, deadline: Date.now() + 3600000, capacity: 12 }
  await create(admin, 'event', { ...schedule, title: outside })
  const event = await create(a, 'event', { ...schedule, title: '周末植物拓印课', feeFen: 1200, payNote })
  await act(b, 'join', { entryId: event.id, agreeFeeFen: 1200 })
  const topic = await create(a, 'topic', { title: '一起聊聊植物染色' })
  const note = await create(a, 'note', {})
  const listing = await create(b, 'listing', {
    title: '手作拓印布袋',
    category: '闲置',
    priceFen: 500,
    contact,
  })
  const secrets = [body, location, payNote, contact, source, sender, receiver, a.token, b.token, site.code]
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const desktop = await open(false)
  const phone = await open(true)
  const migrated = await post('login', { invite: await invite(), name: '网页回跳测试' })
  const username = 'shared_reader'
  const password = randomBytes(12).toString('hex')
  const { backup } = await act(migrated, 'webAccount', { op: 'setup', username, password })
  for (const mobile of [false, true]) {
    const { p } = await open(mobile)
    stage = 'shared link via ' + (mobile ? 'backup recovery' : 'independent web login')
    const target = mobile ? topic : event
    await visit(p, link(target))
    await show(p, '.share-intro')
    assert.ok(!(await p.locator('body').innerText()).includes(target.label))
    await tap(p, '.login-mode')
    if (mobile) {
      await tap(p, '.web-forgot')
      await p.locator('.web-recovery-code').fill(backup)
      await p.locator('.web-new-password').fill(password + '-new')
      await p.locator('.web-confirm-password').fill(password + '-new')
      await tap(p, '.web-recover-submit')
      await tap(p, '.uni-modal__btn_primary')
    } else {
      await p.locator('.web-username').fill(username)
      await p.locator('.web-password').fill(password)
      await tap(p, '.web-login-submit')
    }
    await arrived(p, target)
    await p.context().close()
  }
  console.log('PASS password sign-in and recovery both resume the original private share')
  const newcomer = await open(true)
  await enter(desktop, event, (await act(a, 'deviceCode')).invite)
  await enter(phone, topic, (await act(b, 'deviceCode')).invite)
  await enter(newcomer, listing, await invite(), '山野新伙伴')
  await newcomer.p.context().close()
  await resumeAdmission(admin, topic, true, listing)
  await resumeAdmission(admin, listing, false)
  await leaveShare(a, topic)
  console.log(
    'PASS pending admission to original share, offline retry and return to community on both layouts',
  )
  // A 401 while reloading the final detail route must retain the original target.
  const expiredCode = (await act(a, 'deviceCode')).invite
  await desktop.p.goto('about:blank')
  await desktop.p.route(
    '**/api/state',
    (route) => route.fulfill({ status: 401, json: { error: '登录已过期' } }),
    { times: 1 },
  )
  await enter(desktop, event, expiredCode, undefined, origin + '/' + detail(event) + '&from=share&kind=event')
  console.log(
    'PASS signed-out gate, login and invitation return to content, back to community without replay',
  )
  for (const client of [desktop, phone]) {
    await feed(client, event, topic, listing)
    for (const item of [event, topic, note, listing]) await copy(client, item, secrets)
    assert.equal(client.sends.length, 0)
  }
  console.log('PASS canonical links and signed-in opens for four kinds on both layouts, native cancellation')
  await send(desktop, topic, false, receiver, b.state.me.id)
  await receive(phone, sender, topic)
  stage = 'removed chat card'
  await act(a, 'remove', { entryId: topic.id })
  await show(phone.p, '.chat-room .share-card.unavailable')
  assert.ok(!(await phone.p.locator('.chat-room .share-card.unavailable').innerText()).includes(topic.label))
  await send(phone, listing, true, event.label, event.id)
  await receive(desktop, event.label, listing)
  console.log('PASS recipient filtering, explicit sends, direct and group cards, removal in the open room')
  stage = 'expired session while opening a chat card'
  const cardCode = (await act(a, 'deviceCode')).invite
  const expire = async (route) => {
    if (!desktop.p.url().includes('#/pages/listing?')) return route.continue()
    await route.fulfill({ status: 401, json: { error: '登录已过期' } })
  }
  await desktop.p.route(origin + '/api/state', expire)
  await tap(desktop.p, '.chat-room .share-card')
  await show(desktop.p, '.share-intro')
  await desktop.p.unroute(origin + '/api/state', expire)
  await signIn(desktop, listing, cardCode)
  console.log('PASS session expiry on chat card opens the same listing after login')
  stage = 'same-name destination check'
  const repeat = await create(a, 'event', { ...schedule, title: event.label })
  await act(b, 'join', { entryId: repeat.id })
  await visit(phone.p, origin + '/' + detail(note))
  await arrived(phone.p, note)
  await tap(phone.p, '.share-trigger')
  await tap(phone.p, '.share-group')
  const codes = phone.p.locator('.share-recipient .recipient-code')
  await codes.nth(1).waitFor()
  const [one, two] = await codes.allTextContents()
  assert.notEqual(one, two)
  await codes.first().click()
  await show(phone.p, '.share-confirm .recipient-code', one)
  await tap(phone.p, '.share-close')
  assert.equal(phone.sends.length, 1)
  console.log('PASS same-name groups remain distinct in picker and final confirmation')
  for (const client of [desktop, phone]) {
    for (const item of [topic, { kind: 'event', id: 'bad%2Fid' }, { ...event, kind: 'topic' }]) {
      stage = client.layout + ' unavailable ' + item.kind
      await visit(client.p, link(item))
      await show(client.p, '.share-unavailable')
      assert.equal(await client.p.locator('.detail:visible,.listing-detail:visible').count(), 0)
    }
    assert.equal(client.sends.length, 1)
  }
  console.log('PASS deleted, malformed and wrong-kind links safely unavailable on both layouts')
  await retryAfterLostResponse(desktop, note, b.state.me.id)
  const temporary = await create(a, 'event', { ...schedule, title: '仅用于检验退群的活动' })
  await act(b, 'join', { entryId: temporary.id })
  await leaveDuringSend(phone, note, a, b, temporary)
  assert.deepEqual(errors, [])
  console.log('PASS retry after lost reply stays idempotent and leaving before send blocks the group card')
} catch (error) {
  console.error(
    'Failure at',
    stage,
    errors.slice(0, 2),
    String(error.stack)
      .replace(/[a-f0-9]{12,}/gi, '[private]')
      .slice(0, 750),
  )
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
