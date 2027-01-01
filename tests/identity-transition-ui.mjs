// Test legacy profiles with a local Worker, and interrupted enrollment by
// restarting a real loopback SQLite service between submission and recovery.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { createServer } from '../server/app.mjs'
import { digest } from '../server/access.mjs'
import { login } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { identityAction } from '../server/identity.mjs'
import { seedData } from '../server/seed.mjs'
import { listenLoopback } from './loopback.mjs'
import { reviewSite } from '../scripts/review-local.mjs'

const site = await reviewSite()
const errors = []
let browser
async function open(width) {
  const page = await browser.newPage({
    viewport: { width, height: 812 },
    isMobile: width < 960,
    hasTouch: width < 960,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    return url.origin === site.origin || ['data:', 'blob:'].includes(url.protocol)
      ? route.continue()
      : route.abort()
  })
  await page.goto(site.origin)
  await page.locator('.gate-submit').waitFor()
  return page
}

async function legacy(confirm, direct = false) {
  let disabled = direct
  const page = await open(360)
  await page.locator('.login-mode').click()
  await page.locator('.web-code-mode').click()
  await page.locator('.gate-code input').fill(await site.issue())
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  let original
  let issued = 0
  await page.route('**/api/state', async (route) => {
    assert.equal(route.request().headers()['x-dn-avatars'], 'web-identity-v1')
    const auth = route.request().headers().authorization
    original ??= auth
    if (auth !== original) return route.continue()
    const response = await route.fetch()
    const {
      state: {
        me: { id, name, active, avatar },
      },
    } = await response.json()
    await route.fulfill({
      response,
      json: {
        state: { identityOnly: true, legacy: true, me: { id, name, active: !disabled && active, avatar } },
      },
    })
  })
  await page.route('**/api/action', async (route) => {
    const request = route.request()
    if (request.headers().authorization !== original || request.postDataJSON().type !== 'deviceCode')
      return route.continue()
    if (disabled) return route.fulfill({ status: 403, json: { error: '成员资格已停用' } })
    issued++
    const response = await route.fetch()
    const {
      invite,
      state: {
        me: { id, name, active, avatar },
      },
    } = await response.json()
    await route.fulfill({
      response,
      json: { invite, state: { identityOnly: true, me: { id, name, active, avatar } } },
    })
  })
  if (direct) {
    await page.goto(site.origin + '/?direct=1#/pages/access?join=' + 'a'.repeat(32))
    await page.getByText('当前成员身份已停用', { exact: true }).first().waitFor()
    assert.equal(await page.locator('.nav-item,.venue-submit,.legacy-confirm').count(), 0)
    disabled = false
    await page.getByText('刷新成员状态', { exact: true }).first().click()
  } else await page.reload()
  await page.locator('.legacy-confirm').waitFor()
  assert.ok((await page.locator('.legacy-access').innerText()).includes(site.reviewer.state.me.name))
  assert.equal(await page.locator('.nav-item').count(), 0)
  assert.equal(issued, 0)
  if (direct) {
    disabled = true
    await page.locator('.legacy-confirm').click()
    await page.getByText('当前成员身份已停用', { exact: true }).first().waitFor()
    disabled = false
    await page.getByText('刷新成员状态', { exact: true }).first().click()
    await page.locator('.legacy-confirm').waitFor()
    assert.equal(issued, 0)
  }
  const logout = page.waitForResponse((r) => r.url() === site.origin + '/api/logout')
  await page.locator(confirm ? '.legacy-confirm' : '.legacy-exit').click()
  assert.equal((await logout).status(), 200)
  assert.equal(issued, confirm ? 1 : 0)
  if (confirm && direct) {
    await page.locator('.venue-joined').waitFor()
    await page.goto(site.origin)
  }
  await page.locator(confirm ? '.sync-state.live' : '.gate-submit').waitFor()
  await page.reload()
  if (confirm) {
    await page.locator('.nav-item').filter({ hasText: '我的' }).click()
    await page.getByText(site.reviewer.state.me.name, { exact: true }).first().waitFor()
  } else {
    await page.locator('.gate-submit').waitFor()
    assert.equal(await page.locator('.legacy-confirm,.nav-item').count(), 0)
  }
  await page.close()
}

async function interruptedEnrollment(failHint = false) {
  const file = join(import.meta.dirname, 'identity-enroll-' + randomUUID() + '.sqlite')
  const page = await open(375)
  let server
  const start = () => listenLoopback((server = createServer({ dbPath: file })))
  const stop = async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve))
  }
  try {
    const sql = openDatabase(file, seedData)
    let ticket
    try {
      const admin = login(sql, { demo: 'admin' })
      ticket = identityAction(
        sql,
        'Bearer ' + admin.token,
        {
          op: 'venueCreate',
          mode: 'dynamic',
          label: '原入驻点',
          limit: 1,
          hours: 1,
        },
        { memberRoute: true },
      ).ticket
    } finally {
      sql.close()
    }
    let origin = await start()
    let accepted
    let reclaimed = 0
    let latestState
    // Serve the shared build through its regular local asset server. Only API
    // calls go to the restartable backend. No simulated successful responses.
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const { authorization } = request.headers()
      const headers = { Origin: origin, 'Content-Type': 'application/json' }
      if (authorization) headers.Authorization = authorization
      // Forward only headers in the domestic website's Nginx allowlist.
      if (request.headers()['x-dn-avatars']) headers['x-dn-avatars'] = request.headers()['x-dn-avatars']
      const body = request.postData() ?? undefined
      const response = await fetch(origin + path, {
        method: request.method(),
        headers,
        body,
        redirect: 'error',
      })
      const json = await response.json()
      // A navigation may discard Chrome's previous response body. Keep
      // the actual loopback response before forwarding it to this page.
      if (path === '/api/state') latestState = json.state
      const op = body && JSON.parse(body).op
      if (op === 'venueJoin') {
        assert.equal(response.status, 200)
        assert.equal(json.status, 'joined')
        assert.equal(accepted, undefined)
        accepted = json
        if (failHint) return route.fulfill({ status: response.status, json })
        await stop()
        const old = openDatabase(file, seedData)
        try {
          old.run('DELETE FROM session_scopes WHERE hash=?', digest(accepted.token))
        } finally {
          old.close()
        }
        origin = await start()
        return route.abort('connectionfailed')
      }
      if (op === 'venuePoll') {
        assert.equal(response.status, 200)
        if (!failHint) {
          assert.equal(json.state.legacy, true)
          assert.equal(json.state.identityOnly, true)
        }
        assert.equal(json.token, accepted.token)
        reclaimed++
      }
      return route.fulfill({ status: response.status, json })
    })
    await page.goto(site.origin + '/?enroll=1#/pages/access?join=' + ticket)
    const name = '原入驻者'
    await page.locator('.venue-name input').fill(name)
    await page.getByText('短期体验', { exact: true }).first().click()
    await page.locator('.policy-consent').click()
    if (failHint) {
      await page.evaluate(() => {
        const original = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (key === 'dn-had-member') {
            Storage.prototype.setItem = original
            window.hintRejected = true
            throw new DOMException('Storage full', 'QuotaExceededError')
          }
          return original.call(this, key, value)
        }
      })
    }
    await page.locator('.venue-submit').click()
    if (failHint) {
      await page.locator('.venue-joined').filter({ hasText: name }).waitFor()
      assert.ok(await page.evaluate(() => window.hintRejected))
      assert.equal(reclaimed, 1)
      await page.reload()
      await page.locator('.venue-joined').filter({ hasText: name }).waitFor()
      assert.equal(latestState.me.id, accepted.state.me.id)
      return
    }
    await page.locator('.legacy-confirm').waitFor()
    assert.equal(reclaimed, 1)
    assert.equal(await page.locator('.nav-item,.venue-joined').count(), 0)
    await page.reload()
    await page.locator('.legacy-confirm').click()
    await page.locator('.venue-joined').filter({ hasText: name }).waitFor()
    latestState = undefined
    await page.reload()
    await page.locator('.venue-joined').filter({ hasText: name }).waitFor()
    assert.equal(latestState.me.id, accepted.state.me.id)
    assert.equal(latestState.identityOnly, undefined)
    assert.equal(reclaimed, 1)
  } finally {
    await page.close()
    await stop()
    rmSync(file, { force: true })
  }
}

async function delayedPair(scenario) {
  const page = await open(1300)
  const pending = Promise.withResolvers()
  const release = Promise.withResolvers()
  await page.route('**/api/login', async (route) => {
    const request = route.request()
    if (request.postDataJSON().op !== 'pairPoll') return route.continue()
    const response = await route.fetch()
    const result = await response.json()
    if (result.token) {
      pending.resolve(result.token)
      await release.promise
    }
    await route.fulfill({ response })
  })
  const issue = (op, fields) => site.action(site.reviewer, 'identity', { op, ...fields })
  const { code, grant, status } = await issue('pairCodeCreate')
  assert.ok(status === 'waiting' && grant && /^\d{6}$/.test(code))
  await page.locator('.pair-start').click()
  await page.locator('input.pair-input').fill(code)
  const started = page.waitForResponse(
    (r) => r.url() === site.origin + '/api/login' && r.request().postDataJSON().op === 'pairStart',
  )
  await page.locator('.pair-submit').click()
  const response = await started
  const request = response.request().postDataJSON()
  assert.ok(request.mode === 'digits' && request.code === code)
  const pin = await page.locator('.pair-pin').innerText()
  assert.ok(/^\d{4}$/.test(pin) && pin === (await response.json()).pin)
  assert.equal(await page.locator('.pair-qr,.pair-code').count(), 0)
  const pair = await issue('pairCodeStatus', { grant })
  assert.ok(pair.status === 'pending' && pair.proof && pair.pin === pin && pair.device === '电脑浏览器')
  const decision = await issue('pairCodeDecision', { grant, proof: pair.proof, approve: true })
  assert.equal(decision.status, 'approved')
  let deadline
  try {
    const unused = await Promise.race([
      pending.promise,
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('六位码授权响应超时')), 10000)
      }),
    ])
    if (scenario === 'background') {
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      release.resolve()
      await page.locator('.web-desk').waitFor()
      await page.evaluate(() => {
        delete document.hidden
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.reload()
      await page.locator('.sync-state.live').waitFor()
      return
    }
    if (scenario === 'cancel') {
      await page.locator('.pair-close').click()
      await page.locator('.gate-submit').waitFor()
    } else if (scenario === 'read') {
      await page.evaluate(() => {
        const original = Storage.prototype.getItem
        Storage.prototype.getItem = function (key) {
          const value = original.call(this, key)
          if (key === 'dn-hz-shared-session-v1' && value) {
            Storage.prototype.getItem = original
            throw new DOMException('Storage disabled', 'SecurityError')
          }
          return value
        }
      })
    } else {
      await page.evaluate((target) => {
        const original = Storage.prototype.setItem
        Storage.prototype.setItem = function (key, value) {
          if (key === target) throw new DOMException('Storage full', 'QuotaExceededError')
          original.call(this, key, value)
        }
      }, scenario)
    }
    const logout = page.waitForResponse((r) => r.url() === site.origin + '/api/logout')
    release.resolve()
    assert.equal((await logout).status(), 200)
    const res = await fetch(site.origin + '/api/state', {
      headers: { Authorization: 'Bearer ' + unused },
      redirect: 'error',
    })
    assert.equal(res.status, 401)
    assert.equal(await page.locator('.nav-item,.web-desk').count(), 0)
    if (scenario !== 'cancel') {
      await page.locator('.pair-refresh').waitFor()
      assert.ok(await page.evaluate(() => !localStorage.getItem('dn-hz-shared-session-v1')))
      await page.reload()
      await page.locator('.gate-submit').waitFor()
    }
  } finally {
    clearTimeout(deadline)
    release.resolve()
    await page.close()
  }
}

async function deviceCodeWriteFailure() {
  const page = await open(375)
  try {
    await page.locator('.login-mode').click()
    await page.locator('.web-code-mode').click()
    await page.locator('.gate-code input').fill(await site.issue())
    await page.evaluate(() => {
      const original = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key === 'dn-hz-shared-session-v1') throw new DOMException('Storage full', 'QuotaExceededError')
        original.call(this, key, value)
      }
    })
    const [login, logout] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === site.origin + '/api/login' && !!r.request().postDataJSON().invite,
      ),
      page.waitForResponse((r) => r.url() === site.origin + '/api/logout'),
      page.locator('.gate-submit').click(),
    ])
    assert.equal(logout.status(), 200)
    const { token } = await login.json()
    assert.ok(token)
    const res = await fetch(site.origin + '/api/state', {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
    })
    assert.equal(res.status, 401)
    await page.reload()
    await page.locator('.gate-submit').waitFor()
  } finally {
    await page.close()
  }
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  await legacy(true)
  await legacy(false)
  await legacy(true, true)
  console.log('PASS 从入驻码启动时正确显示停用状态，恢复后可确认身份，无需重新申请')
  console.log('PASS 未分类旧会话需本人确认，可恢复原账号或退出，刷新不会重新申请')
  await interruptedEnrollment()
  console.log('PASS 真实 SQLite 入驻成功后断网，模拟旧库重启，网页凭回执重领并确认原账号')
  await interruptedEnrollment(true)
  console.log('PASS 入驻时登录提示存储失败，保留回执并重领同一账号')
  await delayedPair('cancel')
  await delayedPair('background')
  await delayedPair('read')
  await delayedPair('dn-hz-shared-session-v1')
  await delayedPair('dn-had-member')
  await deviceCodeWriteFailure()
  assert.deepEqual(errors, [])
  console.log('PASS 取消或存储失败时回收已签发的网页会话，暂时切后台仍保留在途登录')
} finally {
  await browser?.close()
  await site.close()
}
