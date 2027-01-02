// A clean loopback Worker, the actual Java document loader and the APK's offline template.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { chromium } from 'playwright-core'
import { versionName } from '../scripts/android-version.mjs'
import { offlinePage } from '../scripts/site-art.mjs'
import { runtimeSite } from './runtime.mjs'

const run = promisify(execFile)
const jdk = (name) => join(process.env.JAVA_HOME, 'bin', name + (process.platform === 'win32' ? '.exe' : ''))
const work = await mkdtemp(join(tmpdir(), 'dn-android-shell-'))
let site, browser
try {
  await run(
    jdk('javac'),
    [
      '-encoding',
      'UTF-8',
      '-d',
      work,
      'android/app/src/main/java/org/example/yinglijian/CommunitySite.java',
      'tests/android/CommunitySiteTest.java',
    ],
    { windowsHide: true, timeout: 30000 },
  )
  site = await runtimeSite()
  const { origin } = site
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const html = await (await fetch(origin)).text()
  const { version } = await (await fetch(origin + '/version.json')).json()
  const { stdout: csp } = await run(
    jdk('java'),
    ['-ea', '-cp', work, 'org.example.yinglijian.CommunitySiteTest', origin, version],
    { windowsHide: true, timeout: 30000 },
  )
  assert.match(csp, /worker-src 'none'/)
  assert.ok(csp.includes(origin + '/assets/'))
  console.log('PASS native loader, allowed routes, redirects, invalid replies, recovery and local build')

  // A failure document has no community state. Reconnect retries the original URL only.
  const offline = offlinePage(true)
  const manifest = await readFile('android/app/src/main/AndroidManifest.xml', 'utf8')
  assert.match(manifest, /android:usesCleartextTraffic="false"/)
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  for (const auto of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android) Chrome/130.0 Mobile DNCommunityAndroid/' + versionName + ' DNOnline/1',
    })
    page.setDefaultTimeout(10000)
    const errors = []
    let documents = 0
    let probes = 0
    page.on('pageerror', (error) => errors.push(error.name))
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /Content Security Policy/i.test(msg.text())) errors.push('CSP')
    })
    await page.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin || url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) {
        errors.push('unexpected request')
        return route.abort()
      }
      if (req.resourceType() === 'document') {
        documents++
        if (documents === 1) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: offline })
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          headers: { 'Content-Security-Policy': csp, 'Cache-Control': 'no-store' },
          body: html,
        })
      }
      if (url.pathname === '/version.json') probes++
      return route.continue()
    })
    const url = origin + '/#/pages/index'
    await page.goto(url)
    await page.getByRole('heading', { name: '暂时连不上 DN营里见' }).waitFor()
    assert.equal(await page.locator('.dn-apk, #app').count(), 0)
    assert.equal(probes, 0)
    assert.equal(documents, 1)
    if (process.env.DN_SHELL_SHOTS && !auto) {
      await page.screenshot({ path: join(process.env.DN_SHELL_SHOTS, 'offline.png') })
    }
    await page.evaluate(() => localStorage.setItem('test-session-kept', 'yes'))
    await Promise.all([
      page.waitForRequest(origin + '/version.json'),
      auto
        ? page.evaluate(() => window.dispatchEvent(new Event('online')))
        : page.getByRole('link', { name: '重新连接' }).click(),
    ])
    await page.locator('.dn-apk .web-username').waitFor()
    assert.equal(page.url(), url)
    assert.equal(await page.evaluate(() => localStorage.getItem('test-session-kept')), 'yes')
    assert.equal(await page.locator('#dn-launch').count(), 0)
    assert.equal(documents, 2)
    assert.equal(probes, 1)
    assert.deepEqual(errors, [])
    await page.close()
    console.log(
      'PASS Android offline screen and',
      auto ? 'reconnect' : 'manual retry',
      'with original hash and storage',
    )
  }
} finally {
  await browser?.close()
  await site?.close()
  await rm(work, { recursive: true, force: true })
}
