// Shared H5 and the compiled WeChat store use the same disposable, loopback-only Worker.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { exerciseEngagement } from './topic-journey.mjs'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite()
let browser, mp
const timeout = 8000
const post = (title, topicType) => ({
  kind: 'topic',
  category: '日常闲聊',
  title,
  body: '共享空间测试',
  topicType,
})
const find = (state, id) => state.entries.find((entry) => entry.id === id)
const unread = (state, id) => state.notices.filter((notice) => notice.entryId === id && !notice.read)

async function until(check, label) {
  const end = Date.now() + timeout
  while (!check()) {
    assert.ok(Date.now() < end, label)
    await sleep(25)
  }
}

try {
  mp = weixinFixture(site)
  const { store } = mp
  const { state } = store
  const errors = []
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(site.code)
  await page.locator('.gate-name input').fill('话题管理员')
  await page.locator('.policy-consent').click()
  const [login] = await Promise.all([
    page.waitForResponse(site.origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  const admin = await login.json()
  await page.locator('.sync-state.live').waitFor()
  async function web(type, data = {}) {
    const response = await page.request.post(site.origin + '/api/action', {
      headers: { Origin: site.origin, Authorization: 'Bearer ' + admin.token },
      data: { type, ...data },
      maxRedirects: 0,
      timeout,
    })
    const result = await response.json()
    assert.equal(response.status(), 200, result.error)
    return result
  }
  const { invite } = await web('invite')
  assert.ok(await store.login({ invite, name: '话题发起人' }))
  await until(() => store.syncStatus.value === 'live', 'MP connected')

  // Listen before writing. Only the H5 client's own live refresh can satisfy the check.
  async function fromMP(type, data, matches) {
    const [response, result] = await Promise.all([
      page.waitForResponse(
        async (res) =>
          res.url() === site.origin + '/api/state' && res.ok() && matches((await res.json()).state),
      ),
      store.act(type, data),
    ])
    assert.ok(result, type)
    return (await response.json()).state
  }
  async function publish(title, type, status) {
    const snapshot = await fromMP('createTopic', post(title, type), (s) =>
      s.entries.some((e) => e.title === title),
    )
    const entry = snapshot.entries.find((e) => e.title === title)
    assert.equal(entry.authorId, state.me.id)
    assert.equal(entry.topic.type, type)
    assert.equal(entry.topic.status, status)
    assert.equal(entry.topic.version, 0)
    assert.deepEqual(entry.topic.updates, [])
    assert.deepEqual(find(state, entry.id).topic, entry.topic)
    await page.locator('.post .subject').filter({ hasText: title }).waitFor()
    return { entryId: entry.id, snapshot }
  }

  const { entryId, snapshot } = await publish('借阅区灯泡损坏', 'feedback', 'pending')
  assert.equal(unread(snapshot, entryId).length, 1)
  assert.match(unread(snapshot, entryId)[0].text, /反馈/)
  assert.equal(unread(state, entryId).length, 0)
  const feedback = () => find(state, entryId).topic
  async function update(type, version, changes) {
    const { state: saved } = await web(type, { entryId, version, ...changes })
    await until(() => feedback().version === version + 1, 'MP missed ' + type + ' at version ' + version)
    assert.deepEqual(feedback(), find(saved, entryId).topic)
  }
  await update('topicPin', 0, { pinned: true })
  assert.ok(feedback().pinnedAt > 0)
  assert.equal(feedback().updates.length, 0)
  const progress = [
    { status: 'processing', note: '已联系维修员' },
    { status: 'processing', note: '下午到场检修' },
    { status: 'resolved', note: '已更换灯泡' },
  ]
  for (const [index, change] of progress.entries()) {
    const before = unread(state, entryId).length
    await update('topicProgress', index + 1, change)
    assert.equal(feedback().status, change.status)
    assert.ok(feedback().pinnedAt > 0)
    assert.equal(unread(state, entryId).length, before + 1)
  }
  assert.deepEqual(
    feedback().updates.map(({ actorId, status, note }) => ({ actorId, status, note })),
    progress.map((change) => ({ actorId: admin.state.me.id, ...change })),
  )
  await update('topicPin', progress.length + 1, { pinned: false })
  assert.equal(feedback().pinnedAt, undefined)
  assert.equal(feedback().updates.length, progress.length)
  console.log('PASS MP feedback, admin notification, pinning and live progress notices to author')

  for (const [title, type, initial, status] of [
    ['寻找遗失的书签', 'help', 'seeking', 'resolved'],
    ['招募读书会志愿者', 'recruit', 'recruiting', 'closed'],
  ]) {
    const { entryId } = await publish(title, type, initial)
    const saved = await fromMP(
      'topicProgress',
      { entryId, version: 0, status },
      (s) => find(s, entryId)?.topic?.version === 1,
    )
    const topic = find(saved, entryId).topic
    assert.equal(topic.status, status)
    assert.equal(topic.updates[0].actorId, state.me.id)
    assert.deepEqual(topic, find(state, entryId).topic)
  }
  console.log('PASS H5 receives MP author updates for help and recruitment')

  const discussion = await web('create', post('下期读什么书'))
  const id = discussion.entryId
  await until(() => find(state, id)?.authorId === admin.state.me.id, 'MP missed default discussion')
  const topic = find(state, id).topic
  assert.equal(topic?.type ?? 'discussion', 'discussion')
  assert.equal(topic?.status, undefined)
  const body = '推荐一本游记'
  const commented = await fromMP('comment', { entryId: id, body }, (s) =>
    s.comments.some((c) => c.entryId === id && c.authorId === state.me.id && c.body === body),
  )
  assert.equal(unread(commented, id).length, 1)
  assert.deepEqual(find(commented, id).topic, topic)
  await exerciseEngagement({ page, site, store, until, web, discussion: id, feedback: entryId })
  store.logout()
  await until(() => mp.events.includes('logout') && !mp.sockets.size && !mp.waits.size, 'MP logout')
  assert.equal(store.phase.value, 'login')
  for (const key of ['entries', 'notices', 'comments']) assert.equal(state[key].length, 0)
  assert.deepEqual(errors, [])
  assert.deepEqual(mp.errors, [])
  console.log('PASS default discussion, comment notice and logout cleanup')
} finally {
  mp?.close()
  await browser?.close()
  await site.close()
}
