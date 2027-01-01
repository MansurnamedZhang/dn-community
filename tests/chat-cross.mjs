// Isolated Worker, two real browser layouts and the compiled mini-program store.
// No real accounts, WeChat IDs, OS clipboard writes or production requests.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { watch } from 'vue'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite()
let browser, mp, web, phone
let stage = 'setup'
const errors = []
const api = async (path, token, data) => {
  const r = await fetch(site.origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Origin: site.origin,
      ...(token && { Authorization: 'Bearer ' + token }),
      'Content-Type': 'application/json',
    },
    body: data && JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
  })
  const out = await r.json()
  assert.equal(r.status, 200, out.error)
  return out
}
const act = (user, type, extra = {}) => api('action', user.token, { ...extra, type })
const until = async (test, label) => {
  const stop = Date.now() + 9000
  while (!(await test())) {
    assert.ok(Date.now() < stop, label)
    await sleep(60)
  }
}
const see = (p, css, str) =>
  p
    .locator(css)
    .filter(str ? { hasText: str } : {})
    .first()
    .waitFor({ state: 'visible' })
const nav = (p) => p.locator('.nav-item').filter({ hasText: '消息' }).click()
const room = (p, str) => p.locator('.chat-row').filter({ hasText: str }).first()
const bubble = (p, str) => see(p, '.chat-bubble', str)
const send = async (p, body) => {
  await p.locator('.chat-compose textarea').fill(body)
  // A pushed bubble can render before the preceding send finishes. Playwright
  // does not treat disabled on a custom uni-button like a native button.
  await p.locator('.chat-compose .chat-send:not([disabled])').click()
  await bubble(p, body)
}
async function checkCounter(page, width) {
  await page.setViewportSize({ width, height: 590 })
  const input = page.locator('.chat-compose textarea')
  const log = page.locator('.chat-log .uni-scroll-view-content')
  const counter = page.locator('.compose-help.counting')
  const draft = '行'.repeat(899)
  async function measure(position) {
    return log.evaluate(async (content, position) => {
      const scroller = content.parentElement
      if (position === 'bottom') scroller.scrollTop = scroller.scrollHeight
      if (position === 'history') scroller.scrollTop = 100
      // Allow the scroll event and the subsequent uni-app scroll-into-view update to settle.
      for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame)
      const box = scroller.getBoundingClientRect()
      const bubble = [...content.querySelectorAll('.chat-bubble')].at(-1).getBoundingClientRect()
      return {
        top: scroller.scrollTop,
        gap:
          Math.min(box.bottom, document.querySelector('.chat-compose').getBoundingClientRect().top) -
          bubble.bottom,
      }
    }, position)
  }
  await input.fill(draft)
  await counter.waitFor({ state: 'hidden' })
  const start = await measure('bottom')
  assert.ok(start.top > 200 && start.gap >= 0, width + ' px: scrollable group at bottom')
  await input.fill(draft + '程')
  await counter.waitFor()
  assert.match(await counter.innerText(), /900\s*\/\s*1000/)
  const bottom = await measure()
  assert.ok(bottom.gap >= 0, width + ' px: counter clipped the last bubble')
  console.log('PASS', width, 'px: bottom gap at 900 characters', Math.round(bottom.gap), 'px')
  await page.screenshot({ path: '.qa/chat-' + width + '-counter.png', animations: 'disabled' })
  const history = await measure('history')
  assert.ok(history.gap < -100, width + ' px: reading older messages')
  await input.fill(draft)
  await counter.waitFor({ state: 'hidden' })
  assert.equal((await measure()).top, history.top, width + ' px: hiding counter jumped out of history')
  await input.fill(draft + '程')
  await counter.waitFor()
  assert.equal((await measure()).top, history.top, width + ' px: showing counter jumped out of history')
  await input.fill('🌿'.repeat(450))
  await counter.waitFor({ state: 'hidden' })
  await input.fill('🌿'.repeat(1000))
  await counter.waitFor()
  assert.match(await counter.innerText(), /1000\s*\/\s*1000/)
  assert.equal(await page.locator('.chat-send').getAttribute('disabled'), null)
  await input.fill('行'.repeat(1001))
  // The counter is already visible at 1000. Wait for the next render before reading its text.
  await counter.locator('.over-limit').waitFor()
  assert.match(await counter.innerText(), /请删减 1 字/)
  assert.notEqual(await page.locator('.chat-send').getAttribute('disabled'), null)
  await input.fill('')
  await measure('bottom')
}
const shot = async (p, label) => {
  await p.evaluate(() => document.fonts.ready)
  const width = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
  assert.ok(width[0] <= width[1] + 1, 'horizontal overflow ' + label)
  await p.screenshot({ path: '.qa/chat-' + label + '.png' })
}
async function open(person, mobile) {
  const p = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 890 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => errors.push(e.message.slice(0, 90)))
  await p.route('**/*', (r) =>
    r
      .request()
      .url()
      .startsWith(site.origin + '/') || /^(data|blob):/.test(r.request().url())
      ? r.continue()
      : r.abort(),
  )
  await p.addInitScript(() => {
    const save = () => {
      document.documentElement.dataset.copied = 'ok'
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async () => save() },
      configurable: true,
    })
    document.execCommand = (command) => {
      if (command === 'copy') save()
      return true
    }
  })
  const { invite } = await act(person, 'deviceCode')
  await p.goto(site.origin)
  await p.locator('.login-mode').click()
  await p.locator('.web-code-mode').click()
  await p.locator('.gate-code input').fill(invite)
  await p.locator('.gate-submit').click()
  await see(p, '.sync-state.live')
  return p
}

try {
  mkdirSync('.qa', { recursive: true })
  const admin = await api('login', null, { invite: site.code, name: '测试管理员' })
  const join = async (name) => api('login', null, { invite: (await act(admin, 'invite')).invite, name })
  const a = await join('云朵'),
    b = await join('阿青')
  const aid = a.state.me.id,
    bid = b.state.me.id
  await act(b, 'profile', {
    name: '阿青',
    avatar: 4,
    tags: ['徒步'],
    offer: '',
    seek: '',
    bio: '喜欢徒步，也喜欢摄影。',
  })
  await act(a, 'profile', {
    name: '云朵',
    avatar: 2,
    tags: ['阅读'],
    offer: '',
    seek: '',
    bio: '周末一起去走走吧。',
  })
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  web = await open(a, false)
  phone = await open(b, true)
  mp = weixinFixture(site)
  const { store } = mp
  assert.ok(await store.login({ invite: (await act(b, 'deviceCode')).invite }))
  await until(() => store.syncStatus.value === 'live', 'mini-program live connection')
  const title = '周末一起逛植物园'
  stage = 'auto group'
  const tomorrow = Math.floor((Date.now() + 8 * 3600000) / 86400000) * 86400000 + 30 * 3600000
  const { entryId, state } = await act(a, 'create', {
    kind: 'event',
    category: '兴趣生活',
    title,
    body: '午后一起来散步',
    location: '南门集合',
    capacity: 12,
    images: [],
    startsAt: tomorrow,
    deadline: Date.now() + 3600000,
  })
  assert.ok(state.chats.some((c) => c.targetId === entryId && c.memberCount === 1))
  await until(() => store.state.entries.some((e) => e.id === entryId), 'activity synced to mini-program')
  assert.ok(!store.state.chats.length)
  assert.ok(await store.act('join', { entryId }))
  const group = { kind: 'event', targetId: entryId }
  const dm = { kind: 'direct', targetId: aid }
  const thread = (t) => store.state.chats.find((c) => c.kind === t.kind && c.targetId === t.targetId)
  assert.equal(thread(group).memberCount, 2)
  stage = 'empty-room rejoin while chat is hidden'
  await nav(phone)
  await room(phone, title).click()
  await see(phone, '.chat-send')
  await phone.locator('.chat-compose textarea').fill('仅属于首次入群的草稿')
  await phone.locator('.room-target').click()
  await see(phone, '.group-chat')
  await phone.goBack()
  await see(phone, '.chat-send')
  assert.equal(await phone.locator('.chat-compose textarea').inputValue(), '仅属于首次入群的草稿')
  await phone.locator('.room-target').click()
  await see(phone, '.group-chat')
  const firstMembership = thread(group).joinVersion
  const resume = Promise.withResolvers()
  const holdRejoin = async (route) => {
    await resume.promise
    return route.fallback()
  }
  await phone.route('**/api/state', holdRejoin)
  try {
    assert.ok(await store.act('leave', { entryId }))
    assert.ok(await store.act('join', { entryId }))
    assert.equal(thread(group).since, 0)
    assert.ok(thread(group).joinVersion > firstMembership)
  } finally {
    resume.resolve()
  }
  await phone.waitForResponse(async (resp) => {
    if (!resp.url().endsWith('/api/state')) return false
    const body = await resp.json()
    return body.state.chats.some((c) => c.targetId === entryId && c.joinVersion > firstMembership)
  })
  await phone.unroute('**/api/state', holdRejoin)
  await phone.goBack()
  await see(phone, '.chat-send')
  assert.equal(await phone.locator('.chat-compose textarea').inputValue(), '')
  await phone.goto(site.origin)
  await see(phone, '.sync-state.live')
  console.log('PASS empty-room rejoin discards hidden draft even when leave snapshot is skipped')
  stage = 'auto group'
  await nav(web)
  await room(web, title).click()
  await see(web, '.chat-room .chat-send')
  const outgoing = web.waitForRequest(
    (req) => req.url().endsWith('/api/action') && req.postDataJSON()?.op === 'send',
  )
  await send(web, '明天下午两点南门见，记得带水。')
  assert.equal(
    (await outgoing).postDataJSON().joinVersion,
    0,
    'organizer sends include the membership version',
  )
  await until(() => thread(group)?.unread === 1, 'group unread on MP')
  const history = await store.chatRequest({ ...group, op: 'list' })
  assert.equal(history.messages[0].body, '明天下午两点南门见，记得带水。')
  await store.chatRequest({ ...group, op: 'read', through: history.lastId })
  let reads = 0
  const disruptRead = (route) => {
    const data = route.request().postDataJSON()
    if (data.op === 'read' && data.through === 2 && ++reads === 1)
      return route.fulfill({ status: 503, json: { error: '测试暂不可用' } })
    return route.fallback()
  }
  await web.route('**/api/action', disruptRead)
  await store.chatRequest({ ...group, op: 'send', body: '收到，我会提前十分钟到。', clientId: 'group-msg-1' })
  await bubble(web, '收到，我会提前十分钟到。')
  await until(async () => !(await api('state', a.token)).state.chats[0].unread, 'group read marker')
  assert.ok(reads >= 2, 'retry interrupted read receipt at bottom')
  await web.unroute('**/api/action', disruptRead)
  await shot(web, 'group-desktop')
  await nav(phone)
  await room(phone, title).click()
  await bubble(phone, '收到，我会提前十分钟到。')
  await shot(phone, 'group-mobile')
  await phone.locator('.room-target').first().click()
  await see(phone, '.group-chat')
  await phone.locator('.group-chat').click()
  await bubble(phone, '收到，我会提前十分钟到。')
  console.log('PASS group auto join, live WebSocket and compiled WeChat client, read, event deep link')
  stage = 'start private chat'
  await web.goBack()
  await see(web, '.new-chat')
  await web.locator('.new-chat').click()
  await web.locator('.chat-picker input').fill('阿青')
  await web.locator('.chat-person').filter({ hasText: '阿青' }).click()
  await see(web, '.exchange-open')
  await send(web, '你好，想一起找几个周末徒步搭子。')
  await until(() => thread(dm)?.unread === 1, 'direct unread on MP')
  await phone.goto(site.origin)
  await see(phone, '.sync-state.live')
  await nav(phone)
  await see(phone, '.chat-row .chat-unread')
  await shot(phone, 'inbox-mobile')
  await room(phone, '云朵').click()
  await bubble(phone, '你好，想一起找几个周末徒步搭子。')
  await until(() => thread(dm)?.unread === 0, 'read sync back to MP')
  await store.chatRequest({ ...dm, op: 'send', body: '可以呀，周六在创营见！', clientId: 'direct-reply-1' })
  await bubble(web, '可以呀，周六在创营见！')
  await bubble(phone, '可以呀，周六在创营见！')
  await shot(phone, 'direct-mobile')
  await phone.locator('.room-target').first().click()
  await see(phone, '.direct-chat')
  await phone.locator('.direct-chat').click()
  await bubble(phone, '可以呀，周六在创营见！')
  console.log('PASS direct initiation, private thread, membership profile, inbox and multi-device unread')
  stage = 'consent'
  const watcher = async (since, signal) =>
    fetch(site.origin + '/api/changes', {
      headers: {
        Authorization: 'Bearer ' + admin.token,
        'X-DN-Client': 'weixin',
        'X-DN-Since': since,
        Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
      },
      signal,
    })
  const initial = await (await watcher('initial')).json()
  const controller = new AbortController()
  const watched = (async () => {
    try {
      while (!controller.signal.aborted) {
        const response = await watcher(initial.revision, controller.signal)
        assert.equal(response.status, 200)
        const update = await response.json()
        assert.equal(update.changed, false, 'administrator got notified of private changes')
        assert.equal(update.revision, initial.revision)
      }
    } catch (error) {
      if (!controller.signal.aborted || error.name !== 'AbortError') return error
    }
  })()
  const exchange = async (p, value) => {
    await p.locator('.exchange-open').click()
    await p.locator('.exchange-input input').fill(value)
    await p.locator('.exchange-submit').click()
    await p.locator('.exchange-dialog').waitFor({ state: 'detached' })
  }
  await exchange(web, 'Example_A_01')
  await see(phone, '.exchange-open', '查看邀请')
  assert.ok(!(await phone.locator('body').innerText()).includes('Example_A_01'))
  await shot(phone, 'exchange-invite')
  await exchange(phone, 'Example_B_02')
  await see(web, '.exchange-open', '查看微信号')
  await web.locator('.exchange-open').click()
  await see(web, '.exchange-number', 'Example_B_02')
  await web.locator('.exchange-copy').click()
  await web.waitForFunction(() => document.documentElement.dataset.copied === 'ok')
  await phone.locator('.exchange-open').click()
  await see(phone, '.exchange-number', 'Example_A_01')
  await shot(phone, 'exchange-approved')
  let blocked = 0
  const disruptList = (route) => {
    if (route.request().postDataJSON().op === 'list' && ++blocked === 1)
      return route.fulfill({ status: 503, json: { error: '测试暂不可用' } })
    return route.fallback()
  }
  await web.route('**/api/action', disruptList)
  await phone.locator('.exchange-close').click()
  await phone.locator('.exchange-withdraw').click()
  await phone.locator('.uni-modal__btn_primary').click()
  await see(web, '.retry')
  assert.equal(await web.locator('.exchange-number,.exchange-copy').count(), 0)
  await see(web, '.exchange-open', '交换微信')
  assert.ok(blocked >= 2)
  await web.unroute('**/api/action', disruptList)
  assert.equal(await web.locator('.exchange-number').count(), 0)
  assert.ok(!JSON.stringify(store.state).includes('Example_'))
  controller.abort()
  const watcherError = await watched
  if (watcherError) throw watcherError
  const finalCheck = await (await watcher('initial')).json()
  assert.equal(finalCheck.revision, initial.revision, 'private messages changed an unrelated revision')
  assert.deepEqual((await api('state', admin.token)).state.chats, [])
  console.log('PASS independent consent, simulated copy, revoke while visible and admin HTTPS isolation')
  stage = 'report a single direct message and remove it from open history'
  const flagged = '单条举报测试消息'
  await send(web, flagged)
  await send(web, '无关后续消息')
  await bubble(phone, '无关后续消息')
  await phone.locator('.message-body').filter({ hasText: flagged }).locator('.report-message').click()
  await phone.locator('.report-reason textarea').fill('疑似广告')
  await shot(phone, 'report')
  await phone.locator('.report-confirm .chat-send:not([disabled])').click()
  await phone.locator('.report-form').waitFor({ state: 'detached' })
  const moderation = (await api('state', admin.token)).state
  assert.equal(moderation.chatReports.length, 1)
  assert.equal(moderation.chatReports[0].body, flagged)
  assert.doesNotMatch(JSON.stringify(moderation), /无关后续消息|Example_A_01|Example_B_02/)
  const desk = await open(admin, false)
  try {
    await desk.goto(site.origin + '/#/pages/admin')
    await desk.locator('.admin .tab').filter({ hasText: '举报处理' }).click()
    await see(desk, '.chat-report', flagged)
    await shot(desk, 'moderation')
    await desk.locator('.chat-report .danger').click()
    await desk.locator('.uni-modal__btn_primary').click()
    await see(desk, '.reports.empty')
  } finally {
    await desk.close()
  }
  for (const page of [web, phone]) {
    await see(page, '.chat-system', '该消息已移除')
    await bubble(page, '无关后续消息')
    assert.equal(await page.locator('.chat-bubble').filter({ hasText: flagged }).count(), 0)
  }
  const reportedId = moderation.chatReports[0].messageId
  await until(() => thread(dm)?.removedIds?.includes(reportedId), 'MP stale history invalidation')
  const moderated = await store.chatRequest({ ...dm, op: 'list' })
  assert.equal(moderated.messages.find((m) => m.id === reportedId)?.removed, true)
  assert.ok(!JSON.stringify(moderated).includes(flagged))
  console.log('PASS single-message report, admin removal and live redaction on web and WeChat store')
  stage = 'block while the peer is viewing an accepted exchange'
  await exchange(web, 'Example_A_03')
  await see(phone, '.exchange-open', '查看邀请')
  await exchange(phone, 'Example_B_04')
  await see(web, '.exchange-open', '查看微信号')
  await web.locator('.exchange-open').click()
  await see(web, '.exchange-number', 'Example_B_04')
  await phone.locator('.room-heading .chat-block').click()
  await phone.locator('.uni-modal__btn_primary').click()
  await see(phone, '.room-state', '你已拉黑')
  await see(web, '.room-state', '无法私聊')
  assert.equal(await web.locator('.exchange-number,.chat-bubble,.chat-send').count(), 0)
  await until(() => store.state.blockedIds.includes(aid) && !thread(dm), 'MP hides blocked conversation')
  assert.equal(thread(group).memberCount, 2)
  await phone.goto(site.origin)
  await see(phone, '.sync-state.live')
  await nav(phone)
  await phone.locator('.blacklist').click()
  await see(phone, '.blocked-list .chat-block')
  await shot(phone, 'blacklist')
  await phone.locator('.blocked-list .chat-block').click()
  await phone.locator('.uni-modal__btn_primary').click()
  await see(web, '.exchange-open', '交换微信')
  await until(
    () => !store.state.blockedIds.includes(aid) && !!thread(dm),
    'MP restores unblocked conversation',
  )
  assert.equal((await store.chatRequest({ ...dm, op: 'list' })).exchange, undefined)
  console.log('PASS block closes live reveal, preserves group and allows unblocking from the inbox')
  stage = 'membership boundary'
  await phone.goto(site.origin)
  await see(phone, '.sync-state.live')
  await nav(phone)
  await room(phone, title).click()
  await bubble(phone, '收到，我会提前十分钟到。')
  await phone.locator('.chat-compose textarea').fill('退出后清除本草稿')
  await phone.locator('.room-target').first().click()
  await see(phone, '.group-chat')
  assert.ok(await store.act('leave', { entryId }))
  await phone.locator('.group-chat').waitFor({ state: 'detached' })
  await phone.goBack()
  await see(phone, '.room-state .state-note', '已报名')
  assert.equal(await phone.locator('.chat-send').count(), 0)
  assert.equal(await phone.locator('.chat-bubble').count(), 0)
  assert.ok(await store.act('join', { entryId }))
  await see(phone, '.chat-send')
  assert.equal(await phone.locator('.chat-compose textarea').inputValue(), '')
  assert.equal((await store.chatRequest({ ...group, op: 'list' })).messages.length, 0)
  await web.goto(site.origin)
  await see(web, '.sync-state.live')
  await nav(web)
  await see(web, '.chat-row', '阿青')
  await shot(web, 'inbox-desktop')
  stage = 'replace attendee with unchanged count'
  const third = await join('小叶')
  await act(admin, 'join', { entryId })
  await phone.locator('.members-toggle').click()
  await see(phone, '.roster-user', '测试管理员')
  const release = Promise.withResolvers()
  const holdSnapshot = async (route) => {
    await release.promise
    return route.fallback()
  }
  await phone.route('**/api/state', holdSnapshot)
  try {
    await act(admin, 'leave', { entryId })
    await act(third, 'join', { entryId })
  } finally {
    release.resolve()
  }
  await see(phone, '.roster-user', '小叶')
  assert.equal(await phone.locator('.roster-user').filter({ hasText: '测试管理员' }).count(), 0)
  await phone.unroute('**/api/state', holdSnapshot)
  console.log('PASS roster refresh with equal member counts and unchanged message position')
  stage = 'scrollback after rejoining'
  await phone.goto(site.origin)
  await see(phone, '.sync-state.live')
  for (let i = 0; i < 32; i++)
    await act(a, 'chat', { ...group, op: 'send', body: '行程更新第' + i + '条', clientId: 'trip-note-' + i })
  await nav(phone)
  await room(phone, title).click()
  await bubble(phone, '行程更新第31条')
  assert.equal(await phone.locator('.chat-bubble').count(), 30)
  await phone.locator('.earlier').click()
  await bubble(phone, '行程更新第0条')
  assert.equal(await phone.locator('.chat-bubble').count(), 32)
  assert.equal(await phone.locator('.earlier').count(), 0)
  const rejoinedVersion = thread(group).joinVersion
  assert.ok(rejoinedVersion > firstMembership)
  const rejoinedSend = phone.waitForRequest(
    (req) => req.url().endsWith('/api/action') && req.postDataJSON()?.op === 'send',
  )
  await send(phone, '我也会到南门集合。')
  assert.equal((await rejoinedSend).postDataJSON().joinVersion, rejoinedVersion)
  console.log('PASS paged history stops at current signup and new sends carry the rejoin version')
  stage = 'mobile group counter'
  for (const width of [320, 390]) await checkCounter(phone, width)
  await phone.setViewportSize({ width: 390, height: 844 })
  console.log('PASS mobile group chat follows bottom and preserves history across 899/900 characters')
  stage = 'change identity with a live page'
  let immediate
  const stop = watch(
    () => store.state.me.id,
    (next) => {
      if (next === aid)
        immediate = store.chatRequest({ kind: 'direct', targetId: bid, op: 'list' }).catch(() => null)
    },
    { flush: 'sync' },
  )
  assert.ok(await store.login({ invite: (await act(a, 'deviceCode')).invite }))
  stop()
  assert.ok(
    (await immediate)?.messages.some((m) => m.body.includes('周末徒步搭子')),
    'first request uses switched identity',
  )
  console.log('PASS same-tick identity switch, interrupted read retry and revocation during list failure')
  stage = 'shared gateway limits'
  const lookup = { kind: 'direct', targetId: aid, op: 'list' }
  const batch = async (who, n) => {
    for (let i = 0; i < n; i += 10)
      await Promise.all(Array.from({ length: 10 }, () => act(who, 'chat', lookup)))
  }
  await batch(third, 360)
  await assert.rejects(act(third, 'chat', lookup), /操作过于频繁/)
  await batch(admin, 260)
  await act(third, 'chat', { ...group, op: 'read', through: 2 })
  await act(third, 'chat', { ...group, op: 'send', clientId: 'from-other', body: '明天见' })
  console.log('PASS separate list, read and write quotas for members on one gateway')
  assert.deepEqual(errors, [])
  assert.deepEqual(mp.errors, [])
  console.log('PASS group read revoked on leave and empty history after rejoining; no page errors')
} catch (e) {
  for (const [p, label] of [
    [web, 'desk'],
    [phone, 'phone'],
  ])
    if (p) await p.screenshot({ path: '.qa/chat-fail-' + label + '.png' }).catch(() => {})
  console.error(
    'Failure at',
    stage,
    errors.slice(0, 2),
    String(e.stack)
      .replace(/[a-f0-9]{12,}/gi, '[private]')
      .slice(0, 700),
  )
  process.exitCode = 1
} finally {
  mp?.close()
  await browser?.close()
  await site.close()
}
