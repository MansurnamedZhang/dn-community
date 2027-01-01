// Run after build:web. All sessions and uploads live in the same disposable loopback database.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'
import { apiClient } from './post-video-fixture.mjs'

const server = createServer({ dbPath: ':memory:' })
const origin = await listenLoopback(server)
const api = apiClient(origin)
const out = '.qa/post-edit'
const errors = []
let browser

async function open(width, identity) {
  const page = await browser.newPage({
    viewport: { width, height: width < 600 ? 740 : 940 },
    isMobile: width < 600,
    hasTouch: width < 600,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(10000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('External request to ' + url.origin)
    return route.abort()
  })
  await page.routeWebSocket('**/*', (ws) => ws.close())
  await page.goto(origin)
  await page.locator('.post').first().waitFor()
  if (identity) {
    await page.locator('.nav-item').filter({ hasText: '我的' }).click()
    await page.getByText('切换身份 / 退出登录', { exact: true }).click()
    await page.locator('.uni-modal__btn_primary').click()
    await page.locator('.gate .choices').getByText(identity, { exact: true }).click()
    await page.locator('.post').first().waitFor()
  }
  return page
}

async function visit(page, route) {
  await page.goto(origin + '/#/pages/' + route)
  await page.reload()
}

async function capture(page, name, selector) {
  await page.locator('uni-toast').first().waitFor({ state: 'hidden' })
  await page.evaluate(() => document.fonts.ready)
  await page.locator(selector).scrollIntoViewIfNeeded()
  const clipped = await page.locator(selector).evaluate((el) => {
    const { left, right } = el.getBoundingClientRect()
    return left < -1 || right > innerWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1
  })
  await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })
  assert.equal(clipped, false, name + ' overflows the viewport')
}

async function save(page, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => r.url() === origin + '/api/action' && r.request().postDataJSON().type === 'editPost',
    ),
    page.locator('.composer .publish').click(),
  ])
  const result = await response.json()
  assert.equal(response.status(), status, result.error || 'editPost')
  return { command: response.request().postDataJSON(), state: result.state }
}

try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const author = await open(320)
  const admin = await open(1366, '管理员')
  const reader = await open(1366, '阿川')
  const login = async (demo) => (await api('login', { demo })).token
  const memberToken = await login('member')
  const adminToken = await login('admin')
  const readerToken = await login('other')
  const body = author.locator('.composer .body textarea')
  const headline = author.locator('.composer .headline input')
  const draft = '留给下周的动态草稿，今天暂不发布。'
  await visit(author, 'write?kind=note')
  await body.fill(draft)
  await author.locator('.save-post').click()
  await author.locator('.post-saved').filter({ hasText: draft }).waitFor()

  const photo = readFileSync('src/static/art/coffee-thumb.png')
  const progress = '已联系维修，下午到场检查。'
  const comment = '谢谢分享，已收到！'
  const topic = {
    kind: 'topic',
    category: '邻里互助',
    title: '共享厨房咖啡机无法启动',
    body: '早上按下开关，指示灯没有亮。',
  }
  const note = { kind: 'note', category: '兴趣生活', title: '', body: '今天在窗边读完了一本书。' }
  for (const original of [topic, note]) {
    const { kind } = original
    const isTopic = kind === 'topic'
    const create = isTopic
      ? {
          type: 'createTopic',
          topicType: 'feedback',
          images: ['data:image/png;base64,' + photo.toString('base64')],
        }
      : { type: 'create', images: [] }
    const { entryId } = await api('action', { ...create, ...original }, memberToken)
    const detail = 'detail?id=' + entryId
    const edit = 'write?kind=' + kind + '&id=' + entryId
    const item = (state) => state.entries.find((entry) => entry.id === entryId)
    if (isTopic) {
      await api(
        'action',
        { type: 'topicProgress', entryId, version: 0, status: 'processing', note: progress },
        adminToken,
      )
      await api('action', { type: 'topicPin', entryId, version: 1, pinned: true }, adminToken)
    }
    const before = item((await api('state', undefined, memberToken)).state)
    for (const [page, token] of [
      [admin, adminToken],
      [reader, readerToken],
    ]) {
      await visit(page, detail)
      await page.locator('.detail .copy').filter({ hasText: original.body }).waitFor()
      assert.equal(await page.locator('.detail .edit-post').count(), 0)
      await api(
        'action',
        { ...original, type: 'editPost', entryId, version: 0, body: '越权修改' },
        token,
        403,
      )
    }
    await visit(reader, edit)
    await reader.locator('.empty').filter({ hasText: '点此返回' }).waitFor()
    assert.equal(await reader.locator('.composer').count(), 0)

    await visit(author, detail)
    await author.locator('.detail .edit-post').waitFor()
    assert.equal(await author.locator('.detail .updated').count(), 0)
    await capture(author, kind + '-detail-320', '.detail .edit-post')
    await author.locator('.detail .edit-post').click()
    await author.locator('.composer .post-edit-info').waitFor()
    const [path, search] = new URL(author.url()).hash.split('?')
    assert.equal(path, '#/pages/write')
    const query = new URLSearchParams(search)
    assert.equal(query.get('kind'), kind)
    assert.equal(query.get('id'), entryId)
    const composer = author.locator('.composer')
    assert.equal(await composer.locator('.kinds, .topic-picker, .save-post, .restore-post').count(), 0)
    await author.waitForFunction(
      (text) => document.querySelector('.composer .body textarea')?.value === text,
      original.body,
    )
    assert.equal(await body.inputValue(), original.body)
    assert.equal(await author.locator('.composer .category.chosen').innerText(), original.category)
    if (isTopic) {
      await composer
        .locator('.post-edit-info')
        .filter({ hasText: /问题反馈.*处理中/ })
        .waitFor()
      assert.equal(await headline.inputValue(), original.title)
      await author.locator('.media-gallery .preview').waitFor()
    } else {
      assert.equal(await headline.count(), 0)
      await author.locator('.add-note-title').waitFor()
    }
    await capture(author, kind + '-editor-320', '.composer .post-edit-info')
    if (isTopic) {
      await author.setViewportSize({ width: 390, height: 844 })
      await capture(author, 'topic-editor-390', '.composer .post-edit-info')
      await author.setViewportSize({ width: 1366, height: 900 })
      await capture(author, 'topic-editor-1366', '.composer .post-edit-info')
      await author.setViewportSize({ width: 320, height: 740 })
    }
    const changed = {
      title: isTopic ? '共享厨房一号咖啡机无法启动' : '',
      category: '日常闲聊',
      body: isTopic ? '补充位置，在水池左侧。二号机仍可使用。' : '书放回了一楼书架，欢迎大家来借阅。',
    }
    if (isTopic) await headline.fill(changed.title)
    await body.fill(changed.body)
    await author.locator('.composer .category').filter({ hasText: changed.category }).click()
    // Interactions posted while the author is typing must survive the content update.
    await api('action', { type: 'like', entryId }, readerToken)
    const { commentId } = await api('action', { type: 'comment', entryId, body: comment }, readerToken)
    const { command, state } = await save(author)
    assert.equal(command.entryId, entryId)
    assert.equal(command.version, 0)
    assert.equal(command.kind, kind)
    const after = item(state)
    assert.equal(after.postVersion, 1)
    for (const key of ['authorId', 'kind', 'createdAt', 'topic'])
      assert.deepEqual(after[key], before[key], key)
    for (const [key, value] of Object.entries(changed)) assert.equal(after[key], value, key)
    assert.ok(after.editedAt)
    assert.deepEqual(after.likes, ['other'])
    assert.ok(state.comments.some((reply) => reply.id === commentId && reply.entryId === entryId))
    if (isTopic) {
      assert.equal(after.images.length, 1)
      assert.equal(after.images[0].split('?')[0], before.images[0].split('?')[0])
    }
    // The demo client polls every 30s. Reload the already-open second session for a fresh snapshot.
    await admin.reload()
    for (const page of [author, admin]) {
      await page.locator('.detail .updated').filter({ hasText: '已编辑' }).waitFor()
      await page.locator('.detail .copy').filter({ hasText: changed.body }).waitFor()
      await page.locator('.detail .reply .message').filter({ hasText: comment }).waitFor()
      await page
        .locator('.detail .action')
        .filter({ hasText: /点赞\s*1/ })
        .waitFor()
      if (isTopic) {
        await page.locator('.detail .headline').filter({ hasText: changed.title }).waitFor()
        await page.locator('.detail .topic-pinned').waitFor()
        await page.locator('.detail .progress-record').filter({ hasText: progress }).waitFor()
        await page.locator('.detail .gallery .photo').scrollIntoViewIfNeeded()
        await page.locator('.detail .gallery .photo.ready').waitFor()
      }
    }
    await capture(admin, kind + '-updated-1366', '.detail .updated')
    console.log(
      'PASS',
      kind,
      'author edit, non-author denial, preserved interactions and second-client reload',
    )

    if (!isTopic) {
      await author.locator('.detail .edit-post').click()
      const local = '这份手写修改应保留在编辑器中。'
      const remote = '另一台设备先保存了这份修改。'
      await body.fill(local)
      // Submit a real intervening write after the browser has fixed its version, before delivery.
      await author.route(
        origin + '/api/action',
        async (route) => {
          await api(
            'action',
            { ...changed, type: 'editPost', kind, entryId, version: 1, body: remote },
            memberToken,
          )
          await route.continue()
        },
        { times: 1 },
      )
      await save(author, 409)
      await author.locator('.post-edit-conflict').waitFor()
      assert.equal(await body.inputValue(), local)
      assert.equal(item((await api('state', undefined, memberToken)).state).body, remote)
      await capture(author, 'conflict-320', '.post-edit-conflict')
      assert.ok(await author.locator('.post-edit-conflict .copy-edit').isVisible())
    }
  }
  await visit(author, 'write?kind=note')
  await author.locator('.restore-post').click()
  await author.waitForFunction(
    (text) => document.querySelector('.composer .body textarea')?.value === text,
    draft,
  )
  assert.equal(await body.inputValue(), draft)
  assert.deepEqual(errors, [])
  console.log('PASS stale edit rejected with text retained and original new-post draft recoverable')
} finally {
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
}
