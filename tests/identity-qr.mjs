// Legacy clients still create QR tickets. Decode a local fixture and use the
// actual compiled identity-only mini-program module, with local platform stubs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { effectScope, ref, unref, watch } from 'vue'
import { PhotonImage } from '@cf-wasm/photon'
import jsQR from 'jsqr'
import QRCode from 'qrcode'
import { chromium } from 'playwright-core'
import { loadWeixinStore } from './weixin-fixture.mjs'
import { reviewSite } from '../scripts/review-local.mjs'

const root = resolve(import.meta.dirname, '../.qa/mp-shared')
const read = (name) => readFileSync(resolve(root, name), 'utf8')
const site = await reviewSite()
assert.match(site.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const errors = []
const storage = new Map()
const calls = []
const scope = effectScope()
let clipboard, scanned, destination, component, unmount, browser
const uni = {
  getStorageSync: (key) => storage.get(key),
  setStorageSync: (key, value) => storage.set(key, value),
  removeStorageSync: (key) => storage.delete(key),
  setClipboardData: ({ data }) => {
    clipboard = data
  },
  showToast: ({ title }) => errors.push(title),
  navigateTo: ({ url }) => {
    destination = url
  },
  scanCode({ success, onlyFromCamera }) {
    assert.ok(onlyFromCamera)
    success({ result: scanned })
  },
  request({ url, method, header, data, success, fail }) {
    const parsed = new URL(url)
    assert.equal(parsed.protocol, 'https:')
    assert.equal(parsed.search + parsed.hash, '')
    const path = parsed.pathname.replace(/^\/dn-community/, '')
    assert.match(path, /^\/api\/(state|action|login|logout)$/)
    assert.equal(header['X-DN-Client'], 'weixin')
    assert.equal(header['X-DN-Avatars'], 'identity-v1')
    calls.push(data?.op ?? data?.type ?? path)
    fetch(site.origin + path, {
      method,
      headers: { ...header, Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html' },
      body: JSON.stringify(data),
      redirect: 'error',
    })
      .then(async (response) => {
        const body = await response.json()
        if (body.state) {
          assert.equal(body.state.identityOnly, true)
          assert.deepEqual(Object.keys(body.state).sort(), ['identityOnly', 'me'])
        }
        success?.({ statusCode: response.status, data: body })
      })
      .catch((error) => {
        errors.push(error.message)
        fail?.({ errMsg: '本机请求失败' })
      })
  },
}

async function newPhone() {
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(10500)
  await page.route('**/*', (r) => {
    const u = new URL(r.request().url())
    return u.origin === site.origin || ['data:', 'blob:'].includes(u.protocol) ? r.continue() : r.abort()
  })
  await page.goto(site.origin)
  await page.locator('.gate-code input').waitFor()
  return page
}

async function legacyLogin(op, fields) {
  const response = await fetch(site.origin + '/api/login', {
    method: 'POST',
    headers: { Origin: site.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'identity', op, ...fields }),
    redirect: 'error',
  })
  assert.equal(response.status, 200)
  return response.json()
}

async function scanLegacyQr(url) {
  const png = PhotonImage.new_from_byteslice(await QRCode.toBuffer(url, { errorCorrectionLevel: 'Q' }))
  try {
    const value = jsQR(new Uint8ClampedArray(png.get_raw_pixels()), png.get_width(), png.get_height())
    assert.ok(value?.data === url, '旧版登录二维码不可识别')
    return value.data
  } finally {
    png.free()
  }
}

try {
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const fixture = loadWeixinStore(root, uni)
  const { store } = fixture
  const api = fixture.loadIdentity()
  await store.refresh()
  assert.ok(await store.login({ invite: await site.issue() }))
  const original = store.state.me.id
  assert.equal(original, site.reviewer.state.me.id)
  store.setForeground(false)
  store.setForeground(true)
  await store.refresh()
  assert.deepEqual(Object.keys(store.state), ['me'])
  const pass = (value) => value
  const modules = {
    '../lib/store.js': store,
    '../lib/identity.js': api,
    '../common/vendor.js': {
      ref,
      unref,
      watch,
      defineComponent: pass,
      _export_sfc: pass,
      o: pass,
      p: pass,
      t: String,
      e: Object.assign,
      index: uni,
      onUnmounted: (fn) => {
        unmount = fn
      },
    },
  }
  runInNewContext(read('components/DeviceCode.js'), {
    wx: {
      createComponent: (c) => {
        component = c
      },
    },
    require: (key) => modules[key],
    setTimeout,
    clearTimeout,
  })
  const render = scope.run(() => component.setup({}))
  const buttons = read('components/DeviceCode.wxml').match(/<button\b[^>]+>/g)
  const tap = (css) => {
    const btn = buttons.find((tag) => tag.includes(css))
    const key = btn?.match(/bindtap="{{(\w+)}}"/)?.[1]
    assert.ok(key, css)
    return render()[key]()
  }
  await tap('website-copy')
  assert.equal(clipboard, api.webOrigin)
  assert.match(clipboard, /^https:\/\/[a-z0-9.-]+$/)
  await tap('device-generate')
  tap('device-copy')
  const code = clipboard
  assert.ok(/^[A-F0-9]{12}$/.test(code))
  // Logging in from another app on the same phone must not need a second camera.
  const phone = await newPhone()
  await phone.locator('.login-mode').click()
  await phone.locator('.mobile-login-tip').waitFor()
  await phone.locator('.web-code-mode').click()
  await phone.locator('.login-help').filter({ hasText: '我的 → 登录其他设备 → 12 位码' }).waitFor()
  await phone.screenshot({ path: '.qa/identity-web-login.png', animations: 'disabled' })
  await phone.locator('.gate-code input').fill(code.match(/.{4}/g).join(' '))
  await phone.locator('.gate-submit').click()
  await phone.locator('.nav-item').first().waitFor()
  assert.ok(!phone.url().includes(code))
  await phone.reload()
  await phone.locator('.nav-item').first().waitFor()
  await phone.locator('.nav-item').filter({ hasText: '我的' }).click()
  await phone.getByText(site.reviewer.state.me.name, { exact: true }).first().waitFor()
  const replay = await fetch(site.origin + '/api/login', {
    method: 'POST',
    body: JSON.stringify({ invite: code }),
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
  })
  assert.ok(replay.status >= 400 && replay.status < 500)
  assert.ok(!JSON.stringify([...storage]).includes(code))
  console.log('PASS 同手机小程序取码 → 手机网页登录 → 刷新仍在原账号，旧码不可重用')

  const { ticket, secret, pin } = await legacyLogin('pairStart', { device: '电脑浏览器' })
  assert.ok(/^[a-f0-9]{32}$/.test(ticket) && /^\d{4}$/.test(pin))
  // The configured origin is scanned as text only. All HTTP requests stay on loopback.
  scanned = await scanLegacyQr(api.webOrigin + '/#/pages/access?pair=' + ticket)
  await tap('device-scan')
  assert.ok(destination === '/pages/access?pair=' + ticket)
  const details = await api.identityRequest('pairInspect', { ticket })
  assert.ok(details.pin === pin && details.device === '电脑浏览器')
  assert.equal((await legacyLogin('pairPoll', { ticket, secret })).status, 'pending')
  await api.identityRequest('pairDecision', { ticket, approve: true })
  const paired = await legacyLogin('pairPoll', { ticket, secret })
  assert.equal(paired.status, 'approved')
  assert.ok(paired.token && paired.state.me.id === original && !paired.state.identityOnly)
  assert.ok(await store.refresh())
  assert.equal(store.state.me.id, original)
  assert.deepEqual(calls, [
    '/api/login',
    '/api/state',
    'deviceCode',
    'pairInspect',
    'pairDecision',
    '/api/state',
  ])
  assert.deepEqual(errors, [])
  console.log('PASS 旧版登录二维码本机生成与解码 → 小程序扫码、核对数字并授权 → 独立网页会话')
} finally {
  unmount?.()
  scope.stop()
  await browser?.close()
  await site.close()
}
