// Both HTTPS hosts are intercepted before DNS; only a disposable local Worker receives requests.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'
import jsQR from 'jsqr'
import sharp from 'sharp'
const worker = await runtimeSite()
const alias = 'https://alt.example.invalid',
  primary = 'https://web.example.invalid'
let browser
const startBrowser = () =>
  chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
const errors = []
async function open(origin) {
  const page = await browser.newPage({ viewport: { width: 1350, height: 920 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(14000)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.routeWebSocket('**/*', (ws) => ws.close())
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.origin !== origin) return route.abort()
    const headers = Object.fromEntries(
      Object.entries(req.headers()).filter(([key]) =>
        ['content-type', 'authorization', 'range'].includes(key),
      ),
    )
    if (req.headers().origin === origin) headers.origin = worker.origin
    try {
      const result = await fetch(worker.origin + url.pathname + url.search, {
        method: req.method(),
        body: req.postDataBuffer() || undefined,
        headers,
        redirect: 'manual',
      })
      const h = Object.fromEntries(result.headers)
      for (const k of ['content-encoding', 'content-length', 'transfer-encoding', 'connection']) delete h[k]
      return await route.fulfill({
        status: result.status,
        body: Buffer.from(await result.arrayBuffer()),
        headers: h,
      })
    } catch {
      return route.abort().catch(() => {})
    }
  })
  await page.goto(origin)
  return page
}
async function decodeVenue(page, host) {
  const qr = page.locator('.venue-qr .access-qr')
  await qr.locator('canvas').waitFor()
  const { data, info } = await sharp(await qr.screenshot())
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const result = jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data
  const prefix = host + '/#/pages/access?join='
  assert.ok(result?.startsWith(prefix) && /^[a-f0-9]{32}$/.test(result.slice(prefix.length)))
  return result.slice(prefix.length)
}
try {
  browser = await startBrowser()
  const p = await open(primary)
  await p.locator('.gate-code input').fill(worker.code)
  await p.locator('.gate-name input').fill('本地测试管理员')
  await p.locator('.policy-consent').click()
  await p.locator('.gate-submit').click()
  await p.locator('.nav-item').filter({ hasText: '我的' }).click()
  await p.locator('.management').click()
  await p.locator('.admin .tab').filter({ hasText: '现场入驻' }).click()
  await p.locator('.mode.review').click()
  await p.locator('.venue-label input').fill('前台入驻')
  await p.locator('.venue-limit input').fill('2')
  await p.locator('.venue-hours input').fill('3')
  await p.locator('.venue-create').click()
  await decodeVenue(p, alias)
  assert.equal(await p.locator('.venue-readers').count(), 0)
  assert.equal(await p.getByText('小程序内扫码', { exact: true }).count(), 0)
  console.log('PASS primary website renders a single venue QR pointing to the alias')
  await p.goto(primary)
  await p.locator('.nav-item').filter({ hasText: '我的' }).click()
  for (const site of [alias, primary]) {
    const pc = await open(site)
    await pc.locator('.login-mode').click()
    await pc.locator('.web-login input[type="password"]').waitFor()
    assert.equal(await pc.locator('.gate-code').count(), 0)
    await pc.locator('.web-code-mode').click()
    await pc.locator('.gate-code input').waitFor()
    await pc.locator('.pair-start').click()
    await pc.locator('input.pair-input').waitFor()
    assert.equal(await pc.locator('.pair-qr, .browser-login canvas').count(), 0)
    await p.bringToFront()
    await p.locator('.account .device-pair').click()
    const modal = p.locator('dialog.device-pair-dialog[open]')
    const code = (await modal.locator('.pair-code').innerText()).trim()
    assert.ok(/^\d{6}$/.test(code))
    await pc.bringToFront()
    await pc.locator('input.pair-input').fill(code)
    await pc.locator('.pair-submit').click()
    const pin = (await pc.locator('.pair-pin').innerText()).trim()
    await p.bringToFront()
    assert.ok(/^\d{4}$/.test(pin) && (await modal.locator('.pair-pin').innerText()).trim() === pin)
    assert.equal(await pc.locator('.nav-item').count(), 0)
    await modal.locator('.pair-approve').click()
    await modal.locator('.pair-dismiss').click()
    await pc.bringToFront()
    await pc.locator('.nav-item').filter({ hasText: '我的' }).click()
    await pc.locator('.account').getByText('本地测试管理员', { exact: true }).first().waitFor()
    assert.equal(new URL(pc.url()).origin, site)
    await pc.close()
  }
  console.log('PASS six-digit approval from the primary site signs in on the requesting origin only')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await worker.close()
}
