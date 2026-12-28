// Real H5 pages, disposable local Worker and synthetic images only.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Resvg } from '@resvg/resvg-js'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite()
let browser
let stage = 'launch'
let errors = 0
const portrait = [540, 960]
const landscape = [960, 540]
const cases = [
  { title: '湖边日落 · 竖幅', sizes: [portrait] },
  { title: '远山 · 横幅', sizes: [landscape] },
  { title: '湖畔三景', sizes: [portrait, [720, 720], landscape] },
]

// The inset frame and circular sun make cropping and stretching easy to spot in screenshots.
function photo([w, h], i) {
  const sky = w > h ? '#98d9de' : w < h ? '#f5b888' : '#bcb5df'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <rect width="100%" height="100%" fill="${sky}"/>
    <circle cx="65%" cy="30%" r="100" fill="#ffedb6"/>
    <path d="M0 ${h * 0.6} L${w * 0.27} ${h * 0.35} L${w} ${h * 0.7} V${h} H0Z" fill="#4f8391"/>
    <path d="M0 ${h * 0.72} L${w} ${h * 0.45} V${h} H0Z" fill="#285462"/>
    <rect y="73%" width="100%" height="27%" fill="#78bcb0"/>
    <rect x="3%" y="3%" width="94%" height="94%" fill="none" stroke="#fff" stroke-width="7"/>
  </svg>`
  return { name: i + '.png', mimeType: 'image/png', buffer: new Resvg(svg).render().asPng() }
}

async function open(mobile, storageState, images = {}) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
    storageState,
  })
  // Keep one handler for the entire context, including the transition from failure to retry.
  await context.route('**/*', async (route, request) => {
    const url = new URL(request.url())
    if (url.origin !== site.origin || url.pathname === images.block) return route.abort()
    if (url.pathname === images.delay && !images.pending) {
      images.pending = request
      images.start = Date.now()
      await images.release.promise
    }
    return route.continue()
  })
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', () => errors++)
  return page
}

async function close(page) {
  // Stop the app before draining handlers, so no requests can escape the loopback guard.
  await page.goto('about:blank')
  await page.context().unrouteAll({ behavior: 'wait' })
  await page.context().close()
}

async function ready(gallery, count) {
  // uni-image appends the img before Vue has consumed its load event and enabled preview.
  await gallery
    .locator('.photo:not(:has(.message)) uni-image img')
    .nth(count - 1)
    .waitFor({ state: 'attached' })
}

async function seed() {
  stage = 'local registration'
  const page = await open(false)
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  await page.locator('.gate-code input').fill(site.code)
  await page.locator('.gate-name input').fill('湖畔摄影社')
  await page.locator('.gate-submit').click()
  await page.locator('.sync-state.live').waitFor()
  let portraitPath
  for (const { title, sizes } of cases.toReversed()) {
    stage = 'publish ' + title
    await page.locator('.feed .compose').click()
    await page.locator('.headline input').fill(title)
    await page.locator('.body textarea').fill('周末去湖边散步，分享沿途的风景。')
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.locator('.add-photo').click(),
    ])
    await chooser.setFiles(sizes.map(photo))
    await page
      .locator('.uploads .preview')
      .nth(sizes.length - 1)
      .waitFor()
    await page.locator('.composer .publish').click()
    const gallery = page.locator('.detail .gallery')
    await ready(gallery, sizes.length)
    if (sizes[0] === portrait && sizes.length === 1)
      portraitPath = await gallery.locator('uni-image img').evaluate((img) => new URL(img.src).pathname)
    await page.goBack()
    await ready(page.locator('.post').filter({ hasText: title }), sizes.length)
  }
  const storageState = await page.context().storageState()
  await close(page)
  assert.ok(portraitPath.startsWith('/api/images/'))
  return { storageState, portraitPath }
}

async function checkGallery(page, gallery, sizes, detail, maxHeight) {
  const single = sizes.length === 1
  const cells = gallery.locator(single ? (detail ? '.hero' : '.photo.single') : '.photo')
  await ready(gallery, sizes.length)
  assert.equal(await cells.count(), sizes.length)
  const bounds = await gallery.boundingBox()
  assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= page.viewportSize().width + 1)
  let right = bounds.x
  for (const [i, [w, h]] of sizes.entries()) {
    const cell = cells.nth(i)
    const image = cell.locator('uni-image')
    await image.locator('img').waitFor({ state: 'attached' })
    const info = await image.evaluate((node) => {
      const img = node.querySelector('img')
      const style = getComputedStyle(node.firstElementChild)
      return {
        size: [img.naturalWidth, img.naturalHeight],
        loaded: style.backgroundImage.includes(img.src),
        fit: style.backgroundSize,
      }
    })
    assert.deepEqual(info.size, [w, h])
    assert.ok(info.loaded)
    assert.equal(info.fit, single ? 'contain' : 'cover')
    const box = await image.boundingBox()
    assert.ok(box.x >= right - 1 && box.x + box.width <= bounds.x + bounds.width + 1)
    right = box.x + box.width
    assert.ok(box.y >= bounds.y - 1 && box.y + box.height <= bounds.y + bounds.height + 1)
    if (single) {
      const available = detail ? bounds.width : Math.min(bounds.width, 500)
      assert.ok(Math.abs(box.width - (box.height * w) / h) <= 2)
      assert.ok(Math.abs(box.height - Math.min((available * h) / w, maxHeight)) <= 2)
    } else {
      assert.ok(box.width >= bounds.width * 0.28 && box.height >= 80)
      assert.ok(Math.abs(box.y - bounds.y) <= 1)
    }
  }
  // Check the selected image, including a non-first image in the three-photo swiper.
  const index = single ? 0 : 1
  await cells.nth(index).click()
  await page.waitForFunction(
    ([w, h]) =>
      [...document.querySelectorAll('#u-a-p img')].some((img) => {
        const rect = img.getBoundingClientRect()
        return (
          img.naturalWidth === w &&
          img.naturalHeight === h &&
          Math.abs(rect.x + rect.width / 2 - innerWidth / 2) < 2 &&
          Math.abs(rect.y + rect.height / 2 - innerHeight / 2) < 2 &&
          rect.height >= Math.min(h, innerHeight, (innerWidth * h) / w) - 2
        )
      }),
    sizes[index],
  )
  assert.equal(await page.locator('#u-a-p img').count(), sizes.length)
  await page.keyboard.press('Escape')
  await page.locator('#u-a-p img').first().waitFor({ state: 'detached' })
  assert.equal(await page.locator('.detail:visible').count(), detail ? 1 : 0)
}

async function exercise(mobile, { storageState, portraitPath }) {
  const layout = mobile ? 'mobile' : 'desktop'
  stage = layout + ' retry'
  const images = { block: portraitPath }
  const page = await open(mobile, storageState, images)
  const matches = (url) => url.origin === site.origin && url.pathname === portraitPath
  await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
  const retry = page.locator('.post .gallery .photo.failed')
  await retry.waitFor()
  assert.match(await retry.innerText(), /重试/)
  images.block = undefined
  await Promise.all([page.waitForResponse((r) => matches(new URL(r.url())) && r.ok()), retry.click()])
  await retry.waitFor({ state: 'detached' })
  for (const { title, sizes } of cases) {
    stage = layout + ' feed ' + title
    const post = page.locator('.post').filter({ hasText: title })
    await checkGallery(page, post.locator('.gallery'), sizes, false, mobile ? 420 : 440)
    stage = layout + ' detail ' + title
    await post.locator('.subject,.headline').click()
    await checkGallery(page, page.locator('.detail .gallery'), sizes, true, mobile ? 420 : 560)
    await page.goBack()
    await ready(post, sizes.length)
  }
  stage = layout + ' screenshot'
  await page.evaluate(() => window.scrollTo(0, 0))
  // After the 390×844 checks, keep the fixed mobile tab bar below the entire feed in the long screenshot.
  if (mobile)
    await page.setViewportSize({
      width: page.viewportSize().width,
      height: await page.evaluate(() => document.documentElement.scrollHeight),
    })
  assert.doesNotMatch(await page.locator('body').innerText(), /access=|\/api\/images\/|Bearer /)
  await page.screenshot({ path: '.qa/photo-' + layout + '.png', fullPage: true })
  assert.equal(errors, 0)
  console.log(
    'PASS',
    layout,
    page.viewportSize().width,
    'px, feed/detail, portrait, landscape, trio, preview, retry',
  )
  await close(page)
}

async function slowImage({ storageState, portraitPath }) {
  stage = 'slow portrait, original response'
  const images = { delay: portraitPath, release: Promise.withResolvers() }
  const page = await open(false, storageState, images)
  const gallery = page.locator('.post').filter({ hasText: cases[0].title }).locator('.gallery')
  try {
    await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
    await gallery.getByText('加载中…', { exact: true }).waitFor()
    const original = await gallery.locator('uni-image').elementHandle()
    await gallery.getByText('点击重试', { exact: true }).waitFor({ timeout: 15000 })
    assert.ok(images.pending)
    assert.equal(await gallery.locator('.photo.failed').count(), 0)
    await sleep(Math.max(0, 11100 - (Date.now() - images.start)))
    assert.ok(Date.now() - images.start >= 11000)
    // Do not click retry. The exact request held since initial render must still succeed.
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.request() === images.pending),
      images.release.resolve(),
    ])
    assert.equal(response.status(), 200)
    await ready(gallery, 1)
    assert.ok(
      await original.evaluate((node) => node.isConnected && node.querySelector('img')?.naturalWidth > 0),
    )
    await checkGallery(page, gallery, [portrait], false, 440)
    assert.equal(errors, 0)
    console.log('PASS 11s slow image, retry offered, original response displayed without a click')
  } finally {
    images.release.resolve()
    await close(page)
  }
}

try {
  assert.equal(new URL(site.origin).hostname, '127.0.0.1')
  mkdirSync('.qa', { recursive: true })
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const fixture = await seed()
  await exercise(false, fixture)
  await exercise(true, fixture)
  await slowImage(fixture)
} catch (error) {
  // Playwright messages can include signed image URLs or registration fields.
  console.error('FAIL', stage, String(error.stack).match(/photo-ui\.mjs:\d+:\d+/)?.[0] || '')
  process.exitCode = 1
} finally {
  await browser?.close()
  await site.close()
}
