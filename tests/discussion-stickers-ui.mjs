// Disposable shared Worker, H5 UI and a web author. Never access a live community.
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { Response } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { webInvites, webMember } from './web-member-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const out = '.qa/discussion'
mkdirSync(out, { recursive: true })
let browser, store, page
const errors = []
const posted = []
const a = '[表情·见见·算我一个]'
const b = '[表情·DN·好耶]'
const art = (code) => '.discussion-sticker[data-code="' + code + '"]'
const visible = (sel) => page.locator(sel).first().waitFor()
const click = (sel) => page.locator(sel).first().click()
const editor = '.comment-composer'
const shown = '.stickers-panel:visible'
async function until(fn, label) {
  const end = Date.now() + 10000
  while (!fn()) {
    assert.ok(Date.now() < end, label)
    await sleep(30)
  }
}
async function visit(id) {
  await page.goto(site.origin + (id ? '/#/pages/detail?id=' + id : '/'))
  await page.reload()
  await visible(id ? editor : '.web-desk .post')
}
async function capture(name, section) {
  await page.locator('uni-toast').first().waitFor({ state: 'hidden' })
  await page
    .locator(section)
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await page.evaluate(() => document.fonts.ready)
  // uni-image's nested img is hidden even while its wrapper is visible.
  // Check the wrapper instead, and wait for all thumbnails to decode and paint.
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.discussion-sticker,.sticker-thumb,.pack-icon')].every(
      (el) => !el.getClientRects().length || el.querySelector('img')?.naturalWidth,
    ),
  )
  await page.evaluate(async () => {
    await Promise.all(
      [...document.querySelectorAll('.sticker-thumb img,.discussion-sticker img')].map((i) => i.decode()),
    )
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
  await page.mouse.move(1, 1)
  await page.locator('.button-hover:visible').first().waitFor({ state: 'hidden' })
  const clipped = await page.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        '.comment-composer,.quick-editor,.discussion,.sticker-preview,.stickers-tabs,.stickers-grid,.pending-sticker,.message-art,.send-row',
      ),
    ]
      .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.className),
  )
  assert.deepEqual(clipped, [], name)
  await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })
}
async function pick(code, pack, keyboard = false) {
  const before = posted.length
  if (!(await page.locator(shown).count())) await click('.comment-sticker-toggle')
  const panel = page.locator(shown)
  await panel.locator('.stickers-tab').nth(pack).click()
  const choices = panel.locator('.sticker-choice:visible')
  await choices.first().waitFor()
  assert.equal(await choices.count(), 18)
  const button = panel.locator('.sticker-choice[data-code="' + code + '"]')
  assert.equal(await button.getAttribute('aria-label'), '选择' + code)
  if (keyboard) await button.press('Enter')
  else await button.click()
  await visible('.pending-sticker ' + art(code) + ', .sticker-preview ' + art(code))
  assert.equal(posted.length, before, 'selecting a sticker must not publish a comment')
}
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const [authorInvite, invite] = await webInvites(site, 2)
  store = await webMember(site, { invite: authorInvite, name: '见见' })
  const create = async (type, data) =>
    (await store.act(type, { images: [], category: '兴趣生活', ...data })).entryId
  const topic = await create('createTopic', {
    kind: 'topic',
    topicType: 'help',
    title: '周五的读书会，谁能带个投影仪？',
    body: '想和大家分享几本新书，借用一台投影仪，周五晚八点前归还。',
  })
  const note = await create('create', {
    kind: 'note',
    title: '',
    body: '刚烤好一盘曲奇，在一楼厨房，欢迎来尝尝！',
  })
  const event = await create('create', {
    kind: 'event',
    title: '一起去西湖骑行',
    body: '傍晚集合，沿着湖边慢慢骑。',
    location: '创营南门',
    capacity: 12,
    startsAt: Date.now() + 86400000,
    deadline: Date.now() + 3600000,
  })
  assert.ok(topic && note && event)
  page = await browser.newPage({ viewport: { width: 1366, height: 905 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (err) => errors.push(err.message))
  let rejectNext = false
  await page.route('**/*', (route) => {
    const req = route.request()
    if (new URL(req.url()).origin !== site.origin) return route.abort()
    if (
      req.url() === site.origin + '/api/action' &&
      req.method() === 'POST' &&
      req.postDataJSON().type === 'comment'
    ) {
      posted.push(req.postDataJSON())
      if (rejectNext) {
        rejectNext = false
        return route.fulfill({ status: 409, json: { error: '模拟发送失败，请重试' } })
      }
    }
    return route.continue()
  })
  await page.routeWebSocket(
    (url) => url.href !== site.origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await page.goto(site.origin)
  await page.locator('.gate-code input').fill(invite)
  await page.locator('.gate-name input').fill('林沐')
  await click('.policy-consent')
  await click('.gate-submit')
  await visible('.web-desk .post')
  const inline = page.locator('.post .inline')
  await click('.post .action')
  await inline.locator('input').fill('😄'.repeat(500))
  assert.equal(await inline.locator('input').inputValue(), '😄'.repeat(500))
  await inline.locator('.send:not([disabled])').waitFor()
  await inline.locator('input').fill('我有一台，周五带过来！')
  await click('.comment-sticker-toggle')
  await visible(shown)
  await capture('quick-picker', '.inline')
  await pick(a, 0, true)
  await page.getByText('新鲜动态', { exact: true }).click()
  await page.getByText('社区话题', { exact: true }).click()
  await visible('.pending-sticker ' + art(a))
  assert.equal(await inline.locator('input').inputValue(), '我有一台，周五带过来！')
  await inline.locator('input').press('Enter')
  await visible('.inline .reply ' + art(a))
  await until(
    () => store.state.comments.some((c) => c.entryId === topic && c.body.endsWith(a)),
    'Web author receives quick comment',
  )
  assert.equal(posted.length, 1)
  assert.equal(posted[0].body, '我有一台，周五带过来！\n' + a)
  const reply = store.state.comments.find((c) => c.entryId === topic)
  const version = store.state.entries.find((e) => e.id === topic).topic.version
  assert.ok(await store.act('topicAccept', { entryId: topic, commentId: reply.id, version }))
  await visit(topic)
  await visible('.accepted-answer ' + art(a))
  await visible('.reply ' + art(a))
  const { commentId } = await store.act('comment', {
    entryId: topic,
    body: '谢谢你，周五见！\n' + b,
    replyTo: reply.id,
  })
  await visible('#comment-' + commentId + ' ' + art(b))
  assert.match(await page.locator('#comment-' + commentId + ' .quote').innerText(), /算我一个/)
  await capture('topic', '.discussion')
  console.log('PASS quick comment keyboard, tab draft, approved answer, author and browser reply round trip')

  await visit(event)
  const { commentId: question } = await store.act('comment', { entryId: event, body: '可以再带个朋友吗？' })
  await page
    .locator('#comment-' + question + ' .tools')
    .getByText('回复', { exact: true })
    .click()
  const field = page.locator('.comment textarea')
  await field.fill('我也来，门口见！')
  await click('.comment-sticker-toggle')
  await visible(shown)
  await capture('event-picker', '.discussion')
  await page.keyboard.press('Escape')
  await page.locator(shown).waitFor({ state: 'hidden' })
  await pick(a, 0)
  await pick(b, 1)
  await click('.remove-sticker')
  assert.equal(await field.inputValue(), '我也来，门口见！')
  await pick(b, 1)
  const withEmoji = '😄'.repeat(499 - [...b].length)
  await field.fill(withEmoji)
  assert.equal(await field.inputValue(), withEmoji)
  await visible('.send-row .send:not([disabled])')
  await field.fill(withEmoji + '😄')
  await visible('.count-exceeded')
  assert.ok((await page.locator('.send-row .send').getAttribute('disabled')) !== null)
  await field.fill('我也来，门口见！')
  await page.locator('.count-exceeded').first().waitFor({ state: 'hidden' })
  await visible('.send-row .send:not([disabled])')
  await capture('event-preview', '.discussion')
  rejectNext = true
  await field.press('Control+Enter')
  await visible('uni-toast')
  await visible('.sticker-preview ' + art(b))
  assert.equal(await field.inputValue(), '我也来，门口见！')
  await page.locator('uni-toast').waitFor({ state: 'hidden' })
  await click('.send-row .send')
  await visible('.reply ' + art(b))
  assert.equal(posted.length, 3)
  assert.deepEqual(posted[1], posted[2])
  assert.equal(posted[2].replyTo, question)
  await until(
    () => store.state.comments.some((c) => c.replyTo === question && c.body === '我也来，门口见！\n' + b),
    'Web author receives event reply',
  )
  await capture('event', '.discussion')
  console.log('PASS activity reply, preview, replace, remove, length, failed send, confirmed retry')
  await page.setViewportSize({ width: 375, height: 812 })
  await visit(note)
  await click('.comment-sticker-toggle')
  await page
    .locator(shown + ' .stickers-tab')
    .nth(1)
    .click()
  await capture('note-picker', '.discussion')
  await pick(b, 1)
  await page.setViewportSize({ width: 320, height: 700 })
  await capture('narrow', '.discussion')
  await click('.send-row .send')
  await visible('.reply ' + art(b))
  await until(
    () => store.state.comments.some((c) => c.entryId === note && c.body === b),
    'Web author receives sticker only',
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await visible('.reply ' + art(b))
  await capture('note', '.discussion')
  const unknown = '[表情·DN·https://example.invalid/x.png]'
  const response = await store.act('comment', { entryId: note, body: unknown })
  const message = page.locator('#comment-' + response.commentId + ' .message')
  await message.waitFor()
  assert.equal((await message.innerText()).trim(), unknown)
  assert.equal(await message.locator('uni-image').count(), 0)
  assert.equal(posted.length, 4)
  assert.deepEqual(errors, [])
  assert.deepEqual(store.errors, [])
  console.log('PASS 320 / 375 / 390 px note, standalone sticker, reload and unknown text fallback')
} catch (error) {
  await page?.screenshot({ path: out + '/failure.png' })
  throw error
} finally {
  await browser?.close()
  await store?.close()
  await site.close()
}
