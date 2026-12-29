// Disposable shared Worker + real H5 UI + compiled MP store with local platform adapters.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'

const site = await runtimeSite()
const errors = []
const name = '跨端伙伴'
const timeout = 8000
const item = (page, selector, text) => page.locator(selector).filter({ hasText: text }).first()
const nav = (page, text) => item(page, '.nav-item', text).click()
const visible = (locator) => locator.waitFor({ state: 'visible' })
const tap = (page, text) => page.getByText(text, { exact: true }).first().click()
let browser, mp

async function register(code, user) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === site.origin ? route.continue() : route.abort(),
  )
  const liveUrl = site.origin.replace('http:', 'ws:') + '/api/live'
  await context.routeWebSocket(
    (url) => url.href !== liveUrl,
    (ws) => ws.close(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.message))
  const events = []
  page.on('websocket', (ws) => ws.on('framereceived', ({ payload }) => events.push(String(payload))))
  page.on('request', (req) => {
    if (req.url() === site.origin + '/api/state') events.push('read')
  })
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(code)
  await page.locator('.gate-name input').fill(user)
  await page.locator('.policy-consent').click()
  const [login] = await Promise.all([
    page.waitForResponse(site.origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  await visible(page.locator('.sync-state.live'))
  return { page, events, id: (await login.json()).state.me.id }
}

async function publish(page, kind, title) {
  await page.locator('.create:visible').click()
  await item(page, '.kind', kind).click()
  await page.locator('.headline input').fill(title)
  await page.locator('.body textarea').fill('欢迎带上你的书单。')
  if (kind === '活动') {
    await page.locator('.settings .field:not(.quota) input').first().fill('共享书吧')
    await page.locator('.quota input').fill('1')
  }
  await tap(page, '发布' + kind)
  await visible(item(page, '.detail .headline', title))
}

async function comment(page, body) {
  await page.locator('.comment textarea').fill(body)
  await page.locator('.discussion .send').click()
  await visible(item(page, '.reply .message', body))
}

async function until(predicate, message, end = Date.now() + timeout) {
  while (!predicate()) {
    assert.ok(Date.now() < end, message)
    await sleep(25)
  }
}

// A recipient must see a fresh WSS/HTTPS invalidation followed by a snapshot request.
// No navigation, explicit refresh or 30s fallback can stand in for the live update.
async function sync(label, recipients, action, frame = 'changed') {
  const cursors = recipients.map(({ events }) => events.length)
  const start = Date.now()
  await action()
  for (const [index, { events, httpsOnly }] of recipients.entries()) {
    const expected = httpsOnly && !frame.startsWith('https-') ? 'https-' + frame : frame
    await until(
      () => {
        const notification = events.indexOf(expected, cursors[index])
        return notification !== -1 && events.includes('read', notification + 1)
      },
      label + ' missing ' + expected + ' → read',
      start + timeout,
    )
  }
  const elapsed = Date.now() - start
  assert.ok(elapsed < timeout, label + ' exceeded 8s')
  console.log('PASS', label, elapsed, 'ms')
}

async function checkDeviceLoginAndWait(store) {
  const { invite } = await store.act('deviceCode')
  const call = async (path, token, data, extra = {}) =>
    fetch(site.origin + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(3500),
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
        ...extra,
      },
    })
  const signedIn = await call('login', null, { invite })
  assert.equal(signedIn.status, 200)
  const { token, state } = await signedIn.json()
  assert.equal(state.me.id, store.state.me.id)
  assert.equal((await call('login', null, { invite })).status, 400)
  const watch = (since) =>
    call('changes', token, undefined, {
      'X-DN-Client': 'weixin',
      Referer: 'https://servicewechat.com/' + site.appid + '/0/page-frame.html',
      'X-DN-Since': since,
    })
  const first = await (await watch('initial')).json()
  assert.deepEqual(Object.keys(first).sort(), ['changed', 'revision'])
  // No request is active while this private change happens.
  assert.ok(await store.act('read'))
  const second = await (await watch(first.revision)).json()
  assert.ok(second.changed && second.revision !== first.revision)
  const pending = watch(second.revision)
  await sleep(100)
  assert.equal((await call('logout', token, {})).status, 200)
  assert.equal((await pending).status, 401)
  assert.equal(store.syncStatus.value, 'live')
  console.log('PASS MP → web login, one-time code, private revision and revocation during HTTPS wait')
}

try {
  mp = weixinFixture(site)
  const { store } = mp
  const { state } = store
  const idle = () => !mp.sockets.size && !mp.waits.size
  const subscribed = () => mp.waits.size === 1 && store.syncStatus.value === 'live'
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const host = await register(site.code, '读书会发起人')
  const admin = host.page
  await nav(admin, '我的')
  await admin.locator('.management').click()
  await tap(admin, '生成邀请码')
  const member = await register((await admin.locator('.invitation .code').innerText()).trim(), name)
  const web = member.page
  async function pair() {
    await nav(web, '我的')
    await web.locator('.device-generate').click()
    const invite = (await web.locator('.device-code').innerText()).trim()
    assert.ok(await store.login({ invite }), 'MP device login failed')
    await until(() => store.syncStatus.value === 'live', 'MP did not connect')
    if (mp.httpsOnly) await until(subscribed, 'MP did not subscribe over HTTPS')
    else assert.equal(mp.sockets.size, 1, 'Direct MP login must prefer WSS')
    assert.equal(state.me.id, member.id)
    assert.notEqual(state.me.id, host.id)
    await nav(web, '社区')
  }
  await pair()
  await admin.goBack()
  await nav(admin, '社区')
  const entry = (title) => state.entries.find((e) => e.title === title)
  const webTitle = '网页书单'
  const mpTitle = '小程序书单'
  await sync('web → MP topic', [mp], async () => {
    await publish(web, '话题', webTitle)
    await until(() => entry(webTitle)?.authorId === member.id, 'MP missing web topic')
  })
  const entryId = entry(webTitle).id
  const reply = '我会带一本散文集'
  await sync('MP → web comment', [member], async () => {
    assert.ok(await store.act('comment', { entryId, body: reply }))
    await visible(item(web, '.reply .message', reply))
  })
  const answer = '欢迎分享读后感'
  await sync('web → MP comment', [mp], async () => {
    await comment(web, answer)
    await until(
      () =>
        state.comments.some((c) => c.entryId === entryId && c.body === answer && c.authorId === member.id),
      'MP missing web comment',
    )
  })
  await web.goBack()
  await visible(item(web, '.post', webTitle))
  const image = readFileSync('src/static/art/mark.png')
  await sync('MP → web topic', [member], async () => {
    assert.ok(
      await store.act('create', {
        kind: 'topic',
        category: '兴趣生活',
        title: mpTitle,
        body: '交换读书笔记',
        images: ['data:image/png;base64,' + image.toString('base64')],
      }),
    )
    await visible(item(web, '.post', mpTitle))
  })
  const signed = entry(mpTitle).images[0]
  assert.ok((await mp.loadImage(signed)).equals(image), 'MP signed image content mismatch')
  console.log('PASS MP signed image URL and bytes')
  await item(web, '.post .subject', mpTitle).click()
  if (mp.httpsOnly) await until(subscribed, 'No HTTPS request to pause')
  const beforeHide = mp.events.length
  store.setForeground(false)
  await until(idle, 'MP subscription stayed open in background')
  if (mp.httpsOnly) assert.ok(mp.events.includes('https-abort', beforeHide), 'MP did not abort on hide')
  const cursor = mp.events.length
  const missed = '后台期间新增的评论'
  const hasMissed = () => state.comments.some((c) => c.entryId === entry(mpTitle)?.id && c.body === missed)
  await comment(web, missed)
  assert.equal(hasMissed(), false)
  assert.equal(mp.events.length, cursor)
  await sync(
    'MP resume catches up',
    [mp],
    async () => {
      store.setForeground(true)
      await until(() => store.syncStatus.value === 'live' && hasMissed(), 'MP missed background changes')
    },
    'ready',
  )

  await web.goBack()
  await nav(web, '活动')
  const event = '周末读书会'
  const eventCard = item(web, '.board .event', event)
  await sync('host → web + MP event', [member, mp], async () => {
    await publish(admin, '活动', event)
    await visible(eventCard)
    await until(() => entry(event)?.authorId === host.id, 'MP missing event')
  })
  await eventCard.click()
  await visible(web.locator('.schedule .join'))
  const eventId = entry(event).id
  for (const fromMP of [true, false]) {
    for (const join of [true, false]) {
      const action = join ? 'join' : 'leave'
      await sync(
        (fromMP ? 'MP → web' : 'web → MP') + ' + host ' + action,
        [fromMP ? member : mp, host],
        async () => {
          if (fromMP) assert.ok(await store.act(action, { entryId: eventId }))
          else {
            await tap(web, join ? '立即报名' : '退出报名')
            if (!join) await web.locator('.uni-modal__btn_primary').click()
          }
          await visible(item(web, '.schedule .join', join ? '退出报名' : '立即报名'))
          await visible(item(admin, '.schedule .tag', join ? '已满员' : '报名中'))
          await until(() => entry(event)?.attendees.includes(member.id) === join, 'MP signup state mismatch')
          assert.deepEqual([...entry(event).attendees], join ? [member.id] : [])
        },
      )
    }
  }

  await Promise.all([web.goBack(), admin.goBack()])
  await checkDeviceLoginAndWait(store)
  // Force the direct build through fallback. The HTTPS-only build must never attempt a socket.
  const write = store.act('read')
  const queuedRead = store.refresh(true)
  store.setForeground(false)
  assert.ok(await write)
  assert.equal(await queuedRead, false, 'queued read must not fire in background')
  await until(idle, 'Subscription stayed open after hiding MP during a write')
  if (!mp.httpsOnly) mp.blockSockets(true)
  const beforeResume = mp.events.length
  store.setForeground(true)
  await until(
    () => subscribed() && mp.events.includes('https-ready', beforeResume),
    'HTTPS did not subscribe',
  )
  if (!mp.httpsOnly) assert.ok(mp.events.includes('socket-attempt', beforeResume))
  await nav(web, '社区')
  const backupTitle = '临时只有 HTTPS 的书单'
  await sync(
    mp.httpsOnly ? 'HTTPS-only notification after resume' : 'HTTPS notification while socket unavailable',
    [mp],
    async () => {
      await publish(web, '话题', backupTitle)
      await until(() => entry(backupTitle)?.authorId === member.id, 'MP missing HTTPS notification')
    },
    'https-changed',
  )
  if (!mp.httpsOnly) {
    mp.blockSockets(false)
    await until(
      () => mp.sockets.size && !mp.waits.size && mp.events.includes('ready', beforeResume),
      'MP did not switch back to WSS',
    )
  }
  await web.goBack()
  if (mp.httpsOnly) await until(subscribed, 'No HTTPS request before logout')
  const beforeLogout = mp.events.length
  store.logout()
  await until(
    () => store.phase.value === 'login' && idle() && mp.events.includes('logout', beforeLogout),
    'MP did not sign out',
  )
  if (mp.httpsOnly) assert.ok(mp.events.includes('https-abort', beforeLogout), 'MP did not abort on logout')
  assert.equal(state.entries.length, 0)
  await pair()
  await nav(admin, '我的')
  await admin.locator('.management').click()
  await item(admin, '.member', name).getByText('停用', { exact: true }).click()
  await sync(
    'suspension after MP re-login',
    [member, mp],
    async () => {
      await admin.locator('.uni-modal__btn_primary').click()
      await visible(web.getByText('当前成员身份已停用', { exact: true }))
      await until(() => state.me.id === member.id && !state.me.active && idle(), 'MP retained access')
      assert.equal(state.entries.length, 0)
      assert.equal(state.comments.length, 0)
    },
    'revoked',
  )
  assert.equal(mp.events.filter((event) => event === 'https-revoked').length, mp.httpsOnly ? 1 : 0)
  if (mp.httpsOnly) assert.ok(!mp.events.includes('socket-attempt'), 'HTTPS-only MP attempted WSS')
  assert.deepEqual([...errors, ...mp.errors], [])
  console.log(
    'PASS',
    mp.httpsOnly ? 'HTTPS-only MP without socket attempts' : 'WSS-first MP with HTTPS fallback',
  )
} catch (error) {
  const details = [error.stack, ...errors, ...(mp?.errors || [])].join('\n')
  console.error(details.replace(/[a-f0-9]{12,}/gi, '[private]').slice(0, 1500))
  process.exitCode = 1
} finally {
  mp?.close()
  await browser?.close()
  await site.close()
}
