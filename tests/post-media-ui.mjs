// Local H5 build with an in-memory server. No system clipboard access.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'
import { clip } from './post-video-fixture.mjs'

const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const photo = readFileSync('src/static/art/coffee-thumb.png').toString('base64')
const sample = { name: 'sample.mp4', mime: 'video/mp4', bytes: clip.toString('base64') }
const shot = { name: 'photo.png', mime: 'image/png', bytes: photo }
const errors = []
const calls = []
const browser = await chromium.launch(
  process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
)
mkdirSync('.qa/media', { recursive: true })
let page
const get = (s) => page.locator(s).first()
const visible = async (s) => get(s).waitFor()
const click = async (s) => get(s).click()
const screen = async (n) => {
  await get('uni-toast').waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.screenshot({ path: '.qa/media/' + n + '.png', animations: 'disabled' })
}
const transfer = (items, drop = false, form = '.body textarea') =>
  page.evaluate(
    ({ items, drop, form }) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', '文字照常粘贴')
      for (const { bytes, name, mime } of items)
        dt.items.add(new File([Uint8Array.from(atob(bytes), (x) => x.charCodeAt(0))], name, { type: mime }))
      const opts = { bubbles: true, cancelable: true }
      const event = drop
        ? new DragEvent('drop', { ...opts, dataTransfer: dt })
        : new ClipboardEvent('paste', { ...opts, clipboardData: dt })
      return !document.querySelector(form).dispatchEvent(event)
    },
    { items, drop, form },
  )
try {
  page = await browser.newPage({ viewport: { width: 1366, height: 950 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9500)
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin || /^(data|blob):/.test(r.request().url())
      ? r.continue()
      : r.abort(),
  )
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.url().includes('&video=1')) calls.push(r.status())
  })
  await page.goto(origin)
  await click('.desktop-publish')
  await click('.kind-note')
  await get('.body textarea').fill('今天的小实验，欢迎试用。')
  await get('.media-heading').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await screen('input')
  const [picked] = await Promise.all([page.waitForEvent('filechooser'), click('.add-movie')])
  await picked.setFiles({ name: 'walk.mp4', mimeType: 'video/mp4', buffer: clip })
  await visible('.movie-preview')
  await click('.remove-video')
  assert.equal(await transfer([]), false)
  assert.equal(await transfer([shot]), true)
  await visible('.media-gallery .preview')
  assert.equal(await get('.body textarea').inputValue(), '今天的小实验，欢迎试用。')
  assert.equal(await transfer([sample], false, 'body'), true)
  await visible('.movie-preview .post-movie')
  await page.waitForFunction(() => document.querySelector('.movie-preview video')?.videoWidth > 0)
  await click('.kind-topic')
  await visible('.kind-topic.selected')
  await click('.kind-event')
  await visible('.kind-topic.selected')
  await get('.headline input').fill('来试试我做的短片')
  await get('uni-toast').waitFor({ state: 'hidden' })
  await get('.media-heading').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await screen('desktop')
  await transfer([sample])
  await get('.media-status').filter({ hasText: '限 1 段' }).waitFor()
  assert.equal(await page.locator('.movie-preview').count(), 1)
  await click('.remove-video')
  await get('.movie-preview').waitFor({ state: 'detached' })
  await transfer([sample], true, '.uploads')
  await visible('.movie-preview')
  await click('.preview-post')
  await visible('.post-preview .post-movie')
  await page.waitForFunction(() => document.querySelector('.post-preview video')?.videoWidth > 0)
  assert.equal(calls.length, 0)
  const [res] = await Promise.all([
    page.waitForResponse(
      (r) => r.url() === origin + '/api/action' && r.request().postDataJSON().type === 'createVideoPost',
    ),
    click('.composer .publish'),
  ])
  assert.equal(res.status(), 200)
  const data = await res.json(),
    saved = data.state.entries.find((e) => e.id === data.entryId)
  assert.ok(saved.video && saved.images.length === 1)
  await visible('.detail .clip .play')
  assert.equal(calls.length, 0)
  await click('.detail .clip .play')
  await page.waitForFunction(() => document.querySelector('.detail .clip video')?.currentTime > 0)
  assert.ok(calls.some((s) => s === 200 || s === 206))
  await get('.clip').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await screen('play')
  console.log(
    'PASS text stays native, pasted screenshot and MP4, one-video limit, remove, drop, switch, preview, publish, browser video decode and playback',
  )
  await page.setViewportSize({ width: 375, height: 840 })
  await page.goto(origin + '/')
  await page.reload()
  await page.getByText('社区话题', { exact: true }).click()
  await click('.post .clip .play')
  await page.waitForFunction(() => document.querySelector('.post .clip video')?.currentTime > 0)
  assert.ok(!page.url().includes('detail'))
  await click('.create:visible')
  await click('.kind-note')
  await page.evaluate((bytes) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async read() {
          const blob = new Blob([Uint8Array.from(atob(bytes), (x) => x.charCodeAt(0))], { type: 'image/png' })
          return [
            {
              types: ['text/plain', 'image/png'],
              getType: async (type) => {
                if (type !== 'image/png') throw Error('Read text')
                return blob
              },
            },
          ]
        },
      },
    })
  }, photo)
  await screen('mobile-input')
  await click('.paste-files')
  await visible('.media-gallery .preview')
  await transfer([sample])
  await visible('.movie-preview')
  await get('.media-heading').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await screen('mobile')
  await click('.remove-video')
  await transfer([shot, shot, shot])
  await get('.media-status').filter({ hasText: '最多' }).waitFor()
  assert.equal(await page.locator('.media-gallery .preview').count(), 3)
  for (let i = 0; i < 3; i++) await click('.media-gallery .discard')
  await transfer([{ ...sample, bytes: btoa('not a movie') }])
  await visible('.media-warn')
  assert.equal(await page.locator('.movie-preview').count(), 0)
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 1152
    canvas.height = 896
    const c = canvas.getContext('2d'),
      pixels = c.createImageData(canvas.width, canvas.height)
    for (let i = 0; i < pixels.data.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) pixels.data[i + ch] = Math.random() * 256
      pixels.data[i + 3] = 255
    }
    c.putImageData(pixels, 0, 0)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (blob.size <= 1.5 * 1024 * 1024) throw Error('bad compression fixture')
    const files = new DataTransfer()
    files.items.add(new File([blob], 'screenshot.png', { type: 'image/png' }))
    document
      .querySelector('.body textarea')
      .dispatchEvent(new ClipboardEvent('paste', { clipboardData: files, bubbles: true, cancelable: true }))
  })
  await get('.media-status').filter({ hasText: '本机压缩' }).waitFor()
  await visible('.media-gallery .preview')
  await click('.media-gallery .discard')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { read: () => Promise.reject(new Error('denied')) },
    })
  })
  await click('.paste-files')
  await get('.media-status').filter({ hasText: '无法读取' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS inline playback, narrow layout, button, permission denial, large screenshot compression, invalid video and upload limits',
  )
} finally {
  await browser.close()
  server.close()
}
