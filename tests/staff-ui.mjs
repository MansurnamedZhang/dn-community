// Fresh shared H5 Worker and isolated browser sessions for each viewport.
import assert from 'node:assert/strict'
import { Response } from 'miniflare'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const timeout = 10000
const ownerName = '湖畔社区负责人'
const memberName = '桂花巷周末读书会的伙伴'
const otherName = '隔壁手工社'
const errors = []

async function register(origin, mobile, invite, name) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 320, height: 720 } : { width: 1366, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  )
  await page.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await page.goto(origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-name input').fill(name)
  await page.locator('.policy-consent').click()
  const [response] = await Promise.all([
    page.waitForResponse(origin + '/api/login'),
    page.locator('.gate-submit').click(),
  ])
  assert.equal(response.status(), 200)
  await page.locator('.sync-state.live').waitFor()
  await page.locator('.nav-item').filter({ hasText: '我的' }).click()
  await page.locator('.account .my-showcase').waitFor()
  return { page, ...(await response.json()) }
}

async function api(origin, path, token, data, status = 200) {
  const response = await fetch(origin + '/api/' + path, {
    method: data ? 'POST' : 'GET',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(data),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  })
  assert.equal(response.status, status, data?.type ?? path)
  return response.json()
}

function checkRole(me, level) {
  assert.equal(me.active, true)
  assert.equal(me.role, level === 'member' ? 'member' : 'admin')
  assert.equal(me.management, level === 'member' ? undefined : level)
}

async function checkLayout(page, stage) {
  const overflow = await page
    .locator(
      '.directory, .member-tools, .statuses, .member, .member-name, .staff-id, .directory uni-button, .uni-modal, .uni-modal__bd',
    )
    .evaluateAll((nodes) =>
      [document.documentElement, ...nodes]
        .filter((el) => {
          const { left, right, width } = el.getBoundingClientRect()
          return width && (left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
        })
        .map((el) => el.className || el.tagName),
    )
  assert.deepEqual(overflow, [], stage + ' horizontal overflow')
}

async function openDirectory(page) {
  await page.locator('.account .management').filter({ hasText: '社区管理' }).click()
  await page.locator('.admin .tab.selected').filter({ hasText: '成员管理' }).waitFor()
}

async function exercise(mobile) {
  const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
  const { origin } = site
  const layout = mobile ? '320px' : 'desktop'
  try {
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    const owner = await register(origin, mobile, site.code, ownerName)
    checkRole(owner.state.me, 'owner')
    const invite = async () => (await api(origin, 'action', owner.token, { type: 'invite' })).invite
    const member = await register(origin, mobile, await invite(), memberName)
    const other = await api(origin, 'login', null, { name: otherName, invite: await invite() })
    checkRole(member.state.me, 'member')
    checkRole(other.state.me, 'member')
    const memberId = member.state.me.id
    const page = owner.page
    const peer = member.page
    assert.equal(await peer.locator('.account .management').count(), 0)
    await openDirectory(page)
    await page.locator('.staff-filter').filter({ hasText: '管理员设置' }).click()
    const rows = page.locator('.directory .member')
    const row = rows.filter({ hasText: memberName })
    const grant = row.locator('.staff-grant')
    const revoke = row.locator('.staff-revoke')
    await grant.waitFor()
    await rows.filter({ hasText: ownerName }).waitFor()
    await rows.filter({ hasText: otherName }).waitFor()
    assert.equal(await rows.filter({ hasText: ownerName }).locator('.staff-grant, .staff-revoke').count(), 0)
    await row
      .locator('.staff-id')
      .filter({ hasText: memberId.slice(-8) })
      .waitFor()
    await checkLayout(page, layout + ' owner directory')
    await page.locator('.directory .search input').fill(memberId)
    await rows.filter({ hasText: otherName }).waitFor({ state: 'detached' })
    await grant.waitFor()
    assert.equal(await rows.count(), 1)

    async function change(button, level, version) {
      await button.click()
      const modal = page.locator('.uni-modal').filter({ hasText: memberName }).filter({ hasText: memberId })
      await modal.waitFor()
      await checkLayout(page, layout + ' confirm ' + level)
      const [response] = await Promise.all([
        page.waitForResponse(
          (res) => res.url() === origin + '/api/action' && res.request().postDataJSON().type === 'setStaff',
        ),
        modal.locator('.uni-modal__btn_primary').click(),
      ])
      assert.deepEqual(response.request().postDataJSON(), { type: 'setStaff', memberId, level, version })
      assert.equal(response.status(), 200)
      checkRole((await response.json()).state.me, 'owner')
    }

    await grant.click()
    await page.locator('.uni-modal__btn_default').click()
    checkRole((await api(origin, 'state', member.token)).state.me, 'member')
    await peer.locator('.account .device-pair').click()
    const panel = peer.locator('dialog.device-pair-dialog[open]')
    await panel.locator('.pair-method-12').click()
    const generate = panel.locator('.device-generate')
    const code = panel.locator('.device-code')
    if (mobile) {
      // The old, already displayed device code must disappear on promotion.
      await generate.click()
      await code.waitFor()
      await change(grant, 'admin', 0)
      await code.waitFor({ state: 'detached' })
    } else {
      // The same response may legitimately carry both a new role and a new code.
      const pending = Promise.withResolvers()
      await peer.route(origin + '/api/action', (route) => {
        if (route.request().postDataJSON()?.type === 'deviceCode') pending.resolve(route)
        else return route.continue()
      })
      await generate.click()
      const request = await pending.promise
      await change(grant, 'admin', 0)
      await request.continue()
      await code.waitFor()
      assert.equal((await code.innerText()).trim().length, 12)
    }
    await panel.locator('.device-pair-close').click()
    await panel.waitFor({ state: 'hidden' })
    await revoke.waitFor()
    await row.locator('.badge-admin').waitFor()
    await checkLayout(page, layout + ' promoted member')

    // Keep the second browser on its original login through both live updates.
    await openDirectory(peer)
    checkRole((await api(origin, 'state', member.token)).state.me, 'admin')
    await peer.locator('.directory .member').filter({ hasText: otherName }).waitFor()
    assert.equal(await peer.locator('.staff-grant, .staff-revoke, .reissue').count(), 0)
    await peer.locator('.admin .invite .primary').click()
    await peer.locator('.admin .invite .code').waitFor()
    await peer.locator('.staff-filter').click()
    await peer.locator('.directory .member').filter({ hasText: otherName }).waitFor({ state: 'detached' })
    await peer.locator('.directory .member').filter({ hasText: memberName }).locator('.badge-admin').waitFor()
    assert.equal(await peer.locator('.staff-grant, .staff-revoke').count(), 0)
    await checkLayout(peer, layout + ' delegated admin')
    const grantOther = { type: 'setStaff', memberId: other.state.me.id, level: 'admin', version: 0 }
    await api(origin, 'action', member.token, grantOther, 403)
    checkRole((await api(origin, 'state', other.token)).state.me, 'member')

    await change(revoke, 'member', 1)
    await grant.waitFor()
    assert.equal(await row.locator('.badge-admin').count(), 0)
    await peer.locator('.admin').waitFor({ state: 'detached' })
    await peer.locator('.empty').filter({ hasText: '仅社区管理员可访问' }).click()
    await peer.locator('.account .my-showcase').waitFor()
    assert.equal(await peer.locator('.account .management').count(), 0)
    checkRole((await api(origin, 'state', member.token)).state.me, 'member')
    await api(origin, 'action', member.token, { type: 'invite' }, 403)
    await checkLayout(page, layout + ' revoked member')
    console.log('PASS', layout, 'owner grant, admin restrictions, live revocation, no horizontal overflow')
  } finally {
    await Promise.all(browser.contexts().map((context) => context.close()))
    await site.close()
  }
}

const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
try {
  await exercise(true)
  await exercise(false)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
