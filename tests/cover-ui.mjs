// Built H5 client and disposable loopback Worker. All accounts and uploads are temporary.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { chromium } from 'playwright-core'
import { runtimeSite } from './runtime.mjs'

let browser, stage, width
const coffee = readFileSync(new URL('../src/static/art/coffee.png', import.meta.url))
const landscape = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="840">
  <defs><linearGradient id="sky" x2="1" y2="0.7">
    <stop stop-color="#488fba"/><stop offset="1" stop-color="#ffdfae"/>
  </linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#sky)"/>
  <circle cx="1100" cy="250" r="155" fill="#fdefa1"/>
  <path d="M0 490L580 230L1500 580V840H0Z" fill="#40887b"/>
  <path d="M0 740L1500 455V840H0Z" fill="#285462"/>
</svg>`)
  .render()
  .asPng()
const data = (png) => 'data:image/png;base64,' + png.toString('base64')
const pathname = (url) => url.split('?')[0]
const titles = {
  first: '远山摄影展',
  local: '社区咖啡会',
  next: '山水写生课',
  tail: '林间读书会',
  product: '山水画册',
  denied: '手作书签',
}

function photo(state, title) {
  const item = [...state.entries, ...state.listings].find((row) => row.title === title)
  const original = item.images[0]
  const id = pathname(original).split('/').at(-1)
  const meta = state.imageMeta[id]
  if (title === titles.local) assert.equal(meta.art, 'coffee')
  else {
    assert.deepEqual([meta.width, meta.height], [1500, 840])
    assert.ok(!meta.art && meta.preview && meta.thumb && meta.placeholder)
  }
  return { ...meta, original, item }
}

async function seed(site) {
  stage = 'seed local events and listings'
  async function post(path, body, token) {
    const res = await fetch(site.origin + '/api/' + path, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Connection: 'close',
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(body),
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const { token } = await post('login', { invite: site.code, name: '合成图片发布者' })
  const action = (type, fields) => post('action', { type, ...fields }, token)
  const tomorrow = Date.now() + 86400000
  for (let i = 0; i <= 13; i++) {
    stage = 'publish event ' + (i + 1)
    const title = { 0: titles.first, 1: titles.local, 2: titles.next, 13: titles.tail }[i]
    await action('create', {
      kind: 'event',
      title: title || '社区交流场次 ' + i,
      category: '兴趣生活',
      location: '临时展厅',
      startsAt: tomorrow + i * 60000,
      deadline: tomorrow - 3600000,
      capacity: 10,
      images: title ? [data(title === titles.local ? coffee : landscape)] : [],
    })
  }
  for (const [i, title] of [titles.product, titles.denied].entries()) {
    stage = 'publish listing ' + (i + 1)
    await action('createListing', {
      title,
      category: '产品',
      priceFen: 2300,
      body: '本地测试样品',
      contact: '临时联络号',
      images: [data(landscape)],
    })
  }
  stage = 'prepare viewer invitation'
  const { invite, state } = await action('invite')
  const product = photo(state, titles.product)
  return {
    invite,
    retry: pathname(product.thumb),
    deny: pathname(photo(state, titles.denied).thumb),
    hide: () =>
      action('listingStatus', {
        entryId: product.item.id,
        updatedAt: product.item.updatedAt,
        status: 'hidden',
      }),
  }
}

async function checkImage(frame, dimensions, asset) {
  const node = frame.locator('.cover-picture.ready')
  await node.locator('img').waitFor({ state: 'attached' })
  const info = await node.evaluate((picture) => {
    const img = picture.querySelector('img')
    const style = getComputedStyle(picture.firstElementChild)
    return {
      size: [img.naturalWidth, img.naturalHeight],
      src: img.src,
      covered: style.backgroundSize === 'cover' && style.backgroundImage.includes(img.src),
    }
  })
  assert.deepEqual(info.size, dimensions)
  assert.ok(info.covered)
  assert.ok(asset ? new URL(info.src).pathname === '/static/art/' + asset : info.src.startsWith('blob:'))
  return info.src
}

// The phone's text-only swiper must not start any event downloads, even when swiped.
async function checkMobileSlides(page) {
  const slides = page.locator('.feature .slides')
  const selected = slides.locator('.poster[tabindex="0"]')
  const box = await slides.boundingBox()
  assert.ok(box && box.height >= 44 && box.height < 60)
  const cdp = await page.context().newCDPSession(page)
  try {
    for (const [index, title] of [titles.first, titles.local, titles.next].entries()) {
      if (index) {
        for (let i = 0; i <= 10; i++) {
          await cdp.send('Input.dispatchTouchEvent', {
            type: i ? 'touchMove' : 'touchStart',
            touchPoints: [{ x: box.x + box.width * (0.85 - 0.07 * i), y: box.y + box.height / 2 }],
          })
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
      await selected.locator('.event-title').filter({ hasText: title }).waitFor()
      await page.waitForFunction(
        (poster) => {
          const viewport = poster.closest('.slides').getBoundingClientRect()
          const current = poster.getBoundingClientRect()
          return Math.abs(current.x - viewport.x) < 1 && Math.abs(current.width - viewport.width) < 1
        },
        await selected.elementHandle(),
      )
    }
    assert.equal(await slides.locator('.cover-picture').count(), 0)
  } finally {
    await cdp.detach()
  }
}

async function exercise(site, fixture, mobile) {
  const context = await browser.newContext({
    viewport: { width, height: mobile ? 844 : 900 },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
  })
  const requests = []
  const backgrounds = []
  const count = (path) => requests.filter((request) => request === path).length
  const releaseState = Promise.withResolvers()
  const sequence = []
  let deniedOnce = false
  let persistent = false
  let refreshes = 0
  await context.route('**/*', async (route, request) => {
    const url = new URL(request.url())
    if (url.origin !== site.origin) return route.abort()
    if (url.pathname.includes('studio-window') || url.pathname === '/static/art/lake.png')
      backgrounds.push(url.pathname)
    if (url.pathname === '/api/state' && deniedOnce) {
      refreshes++
      if (persistent && refreshes > 1) return route.abort()
      await releaseState.promise
    }
    if (url.pathname.startsWith('/api/images/')) {
      const path = url.pathname + url.search
      requests.push(path)
      if (url.pathname === fixture.deny) {
        sequence.push('thumbnail')
        if (!deniedOnce || persistent) {
          deniedOnce = true
          return route.fulfill({ status: 403, body: '' })
        }
      }
      if (url.pathname === fixture.retry && count(path) === 1) return route.fulfill({ status: 503, body: '' })
    }
    return route.continue()
  })
  await context.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  const page = await context.newPage()
  let errors = 0
  page.on('pageerror', () => errors++)
  page.on('response', (response) => {
    const path = new URL(response.url()).pathname
    if (path === fixture.deny) sequence.push('thumbnail ' + response.status())
    if (path === '/api/state' && deniedOnce) sequence.push('state ' + response.status())
  })
  page.setDefaultTimeout(8000)
  const nav = (name) => page.locator('.nav-item').filter({ hasText: name }).click()
  const listings = () => (mobile ? page.locator('.showcase-link').click() : nav('小橱窗'))
  const event = (title) => page.locator('.board .event').filter({ hasText: title })
  const card = (title) => page.locator('.listing-card').filter({ hasText: title })
  const poster = (index) => page.locator('.spotlight .scene').nth(index)
  const firstLine = page
    .locator('.feature .poster[tabindex="0"] .event-title')
    .filter({ hasText: titles.first })
  // The shared CSP permits blob: as an image source, not as a fetch destination.
  const readable = (blob) =>
    page.evaluate((url) => {
      const image = new Image()
      image.src = url
      return image.decode().then(
        () => true,
        () => false,
      )
    }, blob)
  try {
    stage = 'viewer login'
    await page.goto(site.origin, { waitUntil: 'domcontentloaded' })
    await page.locator(mobile ? '.gate-lake' : '.gate-studio').evaluate((img) => img.decode())
    assert.equal(backgrounds.length, 1)
    if (mobile) assert.match(backgrounds[0], /studio-window-1080-.*\.webp$/)
    else assert.match(backgrounds[0], /studio-window-560-.*\.webp$/)
    if (mobile) await page.locator('.gate .join-mode').click()
    await page.locator('.gate-code input').fill(fixture.invite)
    await page.locator('.gate-name input').fill('合成图片观众')
    await page.locator('.policy-consent').click()
    const [response] = await Promise.all([
      page.waitForResponse(site.origin + '/api/login'),
      page.locator('.gate-submit').click(),
    ])
    const { state } = await response.json()
    assert.equal(state.me.role, 'member')
    const { first, next, tail, product, denied } = Object.fromEntries(
      Object.entries(titles).map(([name, title]) => [name, photo(state, title)]),
    )
    await page.locator('.sync-state.live').waitFor()
    let firstBlob, firstMs
    if (mobile) {
      stage = 'swipe the text-only event banner without fetching covers'
      await firstLine.waitFor()
      await checkMobileSlides(page)
      assert.deepEqual(requests, [])

      stage = 'high-DPI event previews and uncropped packaged source'
      const start = performance.now()
      await nav('活动')
      firstBlob = await checkImage(event(titles.first), [960, 538])
      firstMs = Math.round(performance.now() - start)
      await checkImage(event(titles.local), [1080, 420], 'coffee.png')
      await checkImage(event(titles.next), [960, 538])
      assert.equal(count(first.preview), 1)
      assert.equal(count(next.preview), 1)
      assert.equal(count(first.thumb) + count(next.thumb), 0)
    } else {
      const start = performance.now()
      stage = 'first preview and both adjacent slides'
      firstBlob = await checkImage(poster(0), [960, 538])
      firstMs = Math.round(performance.now() - start)
      await checkImage(poster(1), [1080, 420], 'coffee.png')
      await checkImage(poster(2), [960, 538])
      assert.equal(count(first.preview), 1)
      assert.equal(count(next.preview), 1)

      stage = 'switch to the preloaded coffee illustration'
      await page.locator('.carousel .slide').nth(1).click()
      await page.waitForFunction(
        (slide) => {
          const viewport = slide.closest('.slides, .spotlight').getBoundingClientRect()
          const box = slide.getBoundingClientRect()
          return box.width > 0 && Math.abs(box.x - viewport.x) < 1 && Math.abs(box.width - viewport.width) < 1
        },
        await poster(1).elementHandle(),
      )
      await checkImage(poster(1), [1080, 420], 'coffee.png')
      await page.locator('.hero-title').filter({ hasText: titles.local }).waitFor()

      stage = 'event thumbnails and lazy loading'
      await nav('活动')
      await checkImage(event(titles.first), [360, 202])
      await checkImage(event(titles.local), [328, 328], 'coffee-thumb.png')
      await checkImage(event(titles.next), [360, 202])
      assert.equal(count(first.thumb), 1)
      assert.equal(count(next.thumb), 1)
    }
    stage = 'lazy-load the distant event only when scrolled into view'
    const last = event(titles.tail)
    assert.ok((await last.boundingBox()).y > page.viewportSize().height + 450)
    const tailPath = mobile ? tail.preview : tail.thumb
    assert.equal(count(tail.preview) + count(tail.thumb), 0)
    await last.scrollIntoViewIfNeeded()
    await checkImage(last, mobile ? [960, 538] : [360, 202])
    assert.equal(count(tailPath), 1)

    stage = 'denied thumbnail triggers a fresh state request'
    const [refresh] = await Promise.all([
      page.waitForRequest((req) => deniedOnce && req.url() === site.origin + '/api/state'),
      listings(),
    ])
    stage = 'no fallback before the snapshot grants access again'
    const blob = await checkImage(card(titles.product), [360, 202])
    await card(titles.denied).locator('.listing-placeholder').waitFor()
    assert.deepEqual(sequence, ['thumbnail', 'thumbnail 403'])
    assert.equal(count(product.thumb), 2)
    assert.equal(count(denied.thumb), 1)
    assert.equal(count(denied.preview), 0)
    assert.equal(count(denied.original), 0)
    stage = 'only the refreshed viewer snapshot can restore the thumbnail'
    const refreshed = page.waitForResponse((res) => res.request() === refresh)
    releaseState.resolve()
    const snapshot = await refreshed
    assert.equal(snapshot.status(), 200)
    assert.ok(photo((await snapshot.json()).state, titles.denied).thumb === denied.thumb)
    await checkImage(card(titles.denied), [360, 202])
    assert.deepEqual(sequence, ['thumbnail', 'thumbnail 403', 'state 200', 'thumbnail', 'thumbnail 200'])
    assert.equal(refreshes, 1)
    assert.equal(count(denied.thumb), 2)
    assert.equal(count(denied.preview), 0)
    assert.equal(count(denied.original), 0)
    const box = await card(titles.product).locator('.cover').boundingBox()
    assert.ok(Math.abs(box.height - box.width * 0.76) < 2)

    stage = 'unlisting removes card and revokes all renditions'
    assert.ok(await readable(blob))
    await fixture.hide()
    await card(titles.product).waitFor({ state: 'detached' })
    assert.equal(await readable(blob), false)
    for (const url of [product.original, product.preview, product.thumb]) {
      const res = await fetch(site.origin + url, { redirect: 'error' })
      assert.equal(res.status, 404)
      await res.body?.cancel()
    }

    stage = 'return to home without repeated image requests'
    const before = requests.length
    const back = performance.now()
    await nav('社区')
    if (mobile) {
      await firstLine.waitFor()
      await nav('活动')
      assert.equal(await checkImage(event(titles.first), [960, 538]), firstBlob)
      await nav('社区')
      await firstLine.waitFor()
    } else {
      assert.equal(await checkImage(poster(0), [960, 538]), firstBlob)
      await checkImage(poster(2), [960, 538])
      await checkImage(page.locator('.plan').filter({ hasText: titles.first }), [360, 202])
    }
    const backMs = Math.round(performance.now() - back)
    assert.equal(requests.length, before)
    // Exact viewer signatures, with no original, packaged-art, or 403 fallback requests.
    const successful = [
      first.preview,
      next.preview,
      ...(mobile ? [] : [first.thumb, next.thumb]),
      tailPath,
      product.thumb,
      denied.thumb,
    ]
    const expected = [...successful, product.thumb, denied.thumb]
    assert.equal(requests.length, expected.length)
    assert.ok(expected.every((path) => count(path) === expected.filter((p) => p === path).length))
    assert.equal(errors, 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const bytes = await page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((r) => new URL(r.name).pathname.startsWith('/api/images/'))
        .reduce((sum, r) => sum + r.decodedBodySize, 0),
    )
    assert.ok(bytes > 0 && bytes < landscape.length * successful.length)
    const summary = {
      width,
      firstMs,
      backMs,
      originalBytesEach: landscape.length,
      renditionCount: successful.length,
      renditionBytesTotal: bytes,
      injectedFailures: 2,
      requests: before,
      repeat: requests.length - before,
    }

    // Restart the app to isolate its in-memory denial cooldown. The server still authorizes
    // this viewer, but the storage origin keeps rejecting exactly the same signed thumbnail.
    stage = 'persistent rejection permits just one automatic reconciliation'
    deniedOnce = false
    backgrounds.length = 0
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('.sync-state.live').waitFor()
    if (mobile) await firstLine.waitFor()
    else await checkImage(poster(0), [960, 538])
    assert.equal(backgrounds.length, 0, 'restoring a session must not request login artwork')
    sequence.length = 0
    refreshes = 0
    persistent = true
    const prior = count(denied.thumb)
    const [rejected] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url() === site.origin + denied.thumb &&
          res.status() === 403 &&
          count(denied.thumb) === prior + 2,
      ),
      listings(),
    ])
    await rejected.finished()
    await card(titles.denied).locator('.listing-placeholder').waitFor()
    // Include the normal 250 ms retry interval. The route guard above prevents runaway requests.
    await assert.rejects(page.waitForRequest(site.origin + '/api/state', { timeout: 650 }), {
      name: 'TimeoutError',
    })
    assert.deepEqual(sequence, ['thumbnail', 'thumbnail 403', 'state 200', 'thumbnail', 'thumbnail 403'])
    assert.equal(refreshes, 1)
    assert.equal(count(denied.thumb), prior + 2)
    assert.equal(count(denied.preview) + count(denied.original), 0)
    assert.equal(errors, 0)
    console.log('PASS covers', { ...summary, persistent403Refreshes: refreshes })
  } finally {
    releaseState.resolve()
    await page.goto('about:blank')
    await context.unrouteAll({ behavior: 'wait' })
    await context.close()
  }
}

try {
  stage = 'launch browser'
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
      '--no-proxy-server',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ],
  })
  for (width of [1280, 390]) {
    stage = 'loopback worker'
    const site = await runtimeSite()
    try {
      assert.equal(new URL(site.origin).hostname, '127.0.0.1')
      await exercise(site, await seed(site), width === 390)
    } finally {
      await site.close()
    }
  }
} catch (error) {
  // Never print request URLs, credentials, or page contents from Playwright exceptions.
  console.error(
    'FAIL covers',
    width,
    stage,
    error.name,
    String(error.cause?.code).match(/^[A-Z_]+$/)?.[0] || '',
    String(error.cause?.syscall).match(/^(connect|read|write)$/)?.[0] || '',
    String(error.stack).match(/cover-ui\.mjs:\d+:\d+/)?.[0] || '',
  )
  process.exitCode = 1
} finally {
  await browser?.close()
}
