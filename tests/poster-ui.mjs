// Disposable shared H5. Keep the exported PNGs and their expected QR payloads for independent decoding.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import jsQR from 'jsqr'
import { PhotonImage } from '@cf-wasm/photon'
import { runtimeSite } from './runtime.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const { origin } = site
const output = '.qa/posters/'
const links = {}
const errors = []
const authorName = '桐叶示例'
const memberName = '星河示例'
const body = '正文保密标记仅供成员阅读'
const editedIntro = '从磨豆到注水，一起找到喜欢的风味。'
const editedTopicIntro = '沿着北山街迎接日出，骑到茶园再喝一杯龙井。'
const editedLocation = '运河边的玻璃花房'
const progressNote = '进度保密标记仅供成员阅读'
const payNote = '收款保密标记请线下确认'
const contact = '联系保密标记-901'
const source = 'from-marker-720'
const privateEmail = 'guest@example.invalid'
const privateCode = 'private-328'
const secrets = [body, progressNote, payNote, contact].map((value) => value.slice(0, 4))
secrets.push(source, authorName, memberName, site.code, privateEmail, privateCode)
secrets.push('TESTTITLE', 'TESTRECOVER', 'TESTJOIN', 'TESTGROUP', 'TESTDOOR')
secrets.push('DEMO-FIELD', 'DEMO-KEY', 'AB12', 'CD34', 'EF56')
const link = ({ kind, id }) => origin + '/#/pages/share?kind=' + kind + '&id=' + id
const tap = (p, selector) => p.locator(selector + ':visible').click()
const theme = (name) => '.poster-theme[data-theme="' + name + '"]'
const fit = (mode) => '.poster-fit[data-fit="' + mode + '"]'
const preview = '.poster-preview img[src^="blob:"]'
const introField = 'textarea.poster-intro, .poster-intro textarea'
const locationField = 'input.poster-location, .poster-location input'
let browser

async function post(path, data, token) {
  const response = await fetch(origin + '/api/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  assert.equal(response.status, 200, result.error)
  return result
}
const act = (user, type, data) => post('action', { type, ...data }, user.token)

async function fixtures() {
  const admin = await post('login', { invite: site.code, name: '示例管理员' })
  const login = async (name) => post('login', { invite: (await act(admin, 'invite')).invite, name })
  const author = await login(authorName)
  const member = await login(memberName)
  secrets.push(author.token, member.token)
  async function create(kind, fields, extra = []) {
    const { entryId } = await act(author, kind === 'listing' ? 'createListing' : 'create', {
      category: '日常闲聊',
      body,
      ...(kind !== 'listing' && { kind }),
      ...fields,
      // Keep the expected public text in fields and store private markers in the real post.
      ...(fields.body && {
        ...(fields.location && {
          title: fields.title + ' 恢复码：TESTTITLE',
          location: fields.location + '\n门禁码\nTESTDOOR',
        }),
        body:
          '恢复码：\n“TESTRECOVER”\r\n邀请码\r\n\r\n【TESTJOIN TESTGROUP】\n' +
          '登录码：\n• DEMO-FIELD\n设备码：\n▪️ 「DEMO-KEY」\n入驻码：\n“🔹【AB12\nCD34\nEF56】”\n' +
          '邀请码：\n1、▶️ AB12CD34EF56\n' +
          '登录码：\n- [ ] AB12 CD34 EF56\n' +
          fields.body +
          '\n' +
          privateEmail +
          ' 口令：' +
          privateCode,
      }),
    })
    return { kind, id: entryId, title: fields.title, intro: fields.body, location: fields.location, extra }
  }
  const event = await create(
    'event',
    {
      title: '下班后的手冲咖啡课',
      category: '兴趣生活',
      body: '试喝两支产地豆，亲手冲一杯带着花果香的咖啡。',
      location: '运河创营 · 一楼咖啡吧',
      startsAt: Date.UTC(2099, 0, 7, 8),
      deadline: Date.UTC(2099, 0, 6),
      capacity: 12,
      feeFen: 1990,
      payNote,
    },
    ['2099.01.07', '周三', '16:00', '¥19.90/人', '12人'],
  )
  const feedback = await create(
    'topic',
    {
      title: '共享会议室，能提前预约吗？',
      body: '经常到了门口才发现会议室有人。能不能在社区日历里选时段，避免两个小组跑空？',
      category: '邻里互助',
      topicType: 'feedback',
    },
    ['邻里互助', '问题反馈', '待处理'],
  )
  const topic = await create(
    'topic',
    {
      title: '周日清晨，一起骑过龙井山',
      body: '从少年宫出发，沿湖慢骑到茶园，途中停下来吃碗片儿川。',
      category: '运动户外',
      topicType: 'recruit',
    },
    ['运动户外', '招募搭子', '招募中'],
  )
  for (const [version, status] of ['closed', 'recruiting'].entries())
    await act(author, 'topicProgress', { entryId: topic.id, version, status, note: progressNote })
  const longTopic = await create(
    'topic',
    { title: '临湖书会' + '春日读书分享活动'.repeat(7), body: '带一本最近读完的书，聊聊最喜欢的一页。' },
    ['日常闲聊', '日常讨论'],
  )
  const note = await create('note', {})
  const titledNote = await create('note', { title: '今天遇见了第一朵桂花' }, ['日常闲聊'])
  const listing = await create(
    'listing',
    { title: '手作印花帆布袋', category: '闲置', priceFen: 3250, contact },
    ['闲置', '¥32.50'],
  )
  return { admin, author, member, event, feedback, topic, longTopic, note, titledNote, listing }
}

async function open(user, mobile, scan) {
  const p = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1360, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    serviceWorkers: 'block',
    timezoneId: 'UTC',
  })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (error) => errors.push(error.message))
  p.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => {
      if (payload !== 'ping' && !/^\{"type":"auth","token":"[^"]+"\}$/.test(payload))
        errors.push('Unexpected outbound socket data')
    })
  })
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('External request to ' + url.origin)
    return route.abort()
  })
  await p.routeWebSocket(
    (url) => url.href !== origin.replace('http:', 'ws:') + '/api/live',
    (ws) => ws.close(),
  )
  await p.addInitScript((native) => {
    const text = (window.posterText = [])
    const fill = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (...args) {
      text.push(args[0])
      return fill.apply(this, args)
    }
    const blobs = (window.posterBlobs = new Map())
    const { createObjectURL, revokeObjectURL } = URL
    URL.createObjectURL = (blob) => {
      const url = createObjectURL(blob)
      blobs.set(url, blob)
      return url
    }
    URL.revokeObjectURL = (url) => {
      blobs.delete(url)
      revokeObjectURL(url)
    }
    // Intercept both clipboard paths and the native chooser without touching the host.
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copied = value
        },
      },
    })
    const exec = document.execCommand.bind(document)
    document.execCommand = (cmd, ...args) => {
      if (cmd.toLowerCase() !== 'copy') return exec(cmd, ...args)
      const el = document.activeElement
      window.copied = el?.value?.slice(el.selectionStart, el.selectionEnd) ?? getSelection().toString()
      return true
    }
    Object.defineProperty(navigator, 'canShare', { value: native ? () => true : undefined })
    Object.defineProperty(navigator, 'share', {
      value: native
        ? async (data) => {
            window.shared = data
          }
        : undefined,
    })
  }, mobile)
  await p.goto(scan?.url || origin)
  if (scan) {
    await p.locator('.share-intro').waitFor()
    assert.equal(await p.locator('.detail, .listing-detail').count(), 0)
    assert.ok(!(await p.locator('body').textContent()).includes(scan.item.title))
  }
  const register = scan?.register
  await tap(p, register ? '.join-mode' : '.login-mode')
  if (!register) await tap(p, '.web-code-mode')
  await p.locator('.gate-code input').fill((await act(user, register ? 'invite' : 'deviceCode')).invite)
  if (register) await p.locator('.gate-name input').fill('扫码新伙伴')
  if (register) await p.locator('.policy-consent').click()
  await tap(p, '.gate-submit')
  if (!scan) await p.locator('.sync-state.live:visible').first().waitFor()
  return p
}

async function visit(p, item) {
  await p.goto('about:blank')
  const page = item.kind === 'listing' ? 'listing' : 'detail'
  await p.goto(origin + '/?from=' + source + '#/pages/' + page + '?id=' + item.id + '&access=' + source)
  await tap(p, '.share-trigger')
}

const hasDetails = (item) => item.kind === 'event' || item.kind === 'topic'

async function render(
  p,
  item,
  {
    button = '.share-poster',
    selected = 'lake',
    summary = hasDetails(item),
    owner = true,
    intro = item.intro,
    location = item.location,
    edit,
    file,
    mode,
  } = {},
) {
  const old = await p.evaluate((selector) => {
    window.posterText.length = 0
    return document.querySelector(selector)?.src
  }, preview)
  if (file) await choose(p, file)
  else if (edit) await p.locator(edit).fill(edit === introField ? intro : location)
  else await tap(p, button)
  await p.locator('.poster-pane:visible').waitFor()
  await p.waitForFunction(
    ([selector, previous]) => {
      const img = document.querySelector(selector)
      return img && img.src !== previous && img.complete && img.naturalWidth > 0
    },
    [preview, old],
  )
  const img = p.locator(preview + ':visible')
  const result = await img.evaluate((node) => ({
    url: node.src,
    type: window.posterBlobs.get(node.src)?.type,
    w: node.naturalWidth,
    h: node.naturalHeight,
    text: window.posterText.join('').replace(/\s/g, ''),
  }))
  assert.deepEqual([result.type, result.w, result.h], ['image/png', 1080, 1440])
  assert.match(result.text, /DN营里见杭州创营OPC社区/)
  for (const secret of secrets) assert.ok(!result.text.includes(secret), 'private field on ' + item.kind)
  if (item.title) {
    const fields = summary
      ? [item.title, ...item.extra]
      : [item.title.slice(0, 4), ...item.extra.map((s) => s.replace('/人', ''))]
    for (const value of fields)
      assert.equal(result.text.includes(value), summary, item.kind + ' summary field ' + value)
  }
  const pressed = async (selector, available, active) => {
    const control = p.locator(selector + ':visible')
    if (available) assert.equal(await control.getAttribute('aria-pressed'), String(active), selector)
    else assert.equal(await control.count(), 0, selector)
  }
  const offered = hasDetails(item) || (owner && item.title)
  await pressed('.poster-summary', offered, summary)
  await pressed('.poster-invite', offered, !summary)
  for (const [key, selector, original, value, replacement] of [
    ['intro', introField, item.intro, intro, item.kind === 'topic' ? editedTopicIntro : editedIntro],
    ['location', locationField, item.location, location, editedLocation],
  ]) {
    const available = summary && !!original
    await pressed('.poster-toggle-' + key, available, !!value)
    if (available && value) {
      assert.equal(await p.locator(selector).inputValue(), value)
      assert.ok(result.text.includes(value.replace(/\s/g, '')), key + ' missing on ' + item.kind)
    }
    for (const candidate of [original, replacement]) {
      if (candidate && (!available || value !== candidate))
        assert.ok(!result.text.includes(candidate.slice(0, 4)), 'unexpected ' + key + ' on ' + item.kind)
    }
  }
  assert.equal(await p.locator('.poster-upload[aria-pressed="true"]').count(), mode ? 1 : 0)
  assert.equal(await p.locator(mode ? fit(mode) : theme(selected)).getAttribute('aria-pressed'), 'true')
  if (old) await released(p, old)
  return result.url
}

async function released(p, url) {
  await p.waitForFunction((src) => !window.posterBlobs.has(src), url)
}
async function closed(p, url) {
  await p.locator('.share-sheet').waitFor({ state: 'hidden' })
  await released(p, url)
}

async function save(p, item, label, checkPixels) {
  const name = item.kind + '-' + label + '.png'
  const src = await p.locator(preview).getAttribute('src')
  const [download] = await Promise.all([p.waitForEvent('download'), tap(p, '.poster-save')])
  assert.equal(download.url(), src, 'download must use the displayed preview')
  assert.match(download.suggestedFilename(), /\.png$/i)
  await download.saveAs(output + name)
  const bytes = readFileSync(output + name)
  assert.equal(bytes.subarray(0, 16).toString('hex'), '89504e470d0a1a0a0000000d49484452')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1080, 1440])
  await p.locator('.poster-save:visible:not([disabled]):not([aria-disabled="true"])').waitFor()
  const png = PhotonImage.new_from_byteslice(bytes)
  try {
    const data = new Uint8ClampedArray(png.get_raw_pixels())
    checkPixels?.(data)
    const decoded = jsQR(data, png.get_width(), png.get_height(), { inversionAttempts: 'dontInvert' })
    assert.equal(decoded?.data, link(item), 'QR payload: ' + name)
    links[name] = decoded.data
  } finally {
    png.free()
  }
  return bytes
}

// A fresh canvas can round an antialiased edge one shade differently.
// Compare decoded pixels. Every download still has to decode to the exact QR link.
function sameArtwork(a, b) {
  if (a.equals(b)) return true
  const expected = PhotonImage.new_from_byteslice(a)
  const actual = PhotonImage.new_from_byteslice(b)
  try {
    const x = expected.get_raw_pixels()
    const y = actual.get_raw_pixels()
    let changes = 0
    for (let i = 0; i < x.length; i++) {
      if (x[i] !== y[i] && (Math.abs(x[i] - y[i]) > 1 || ++changes > 256)) return false
    }
    return true
  } finally {
    expected.free()
    actual.free()
  }
}

async function capture(p, label) {
  const overflow = await p.evaluate(() => {
    const selectors =
      '.share-sheet,.poster-pane,.poster-controls,.poster-preview,.poster-preview img,.poster-theme,.poster-summary,.poster-invite,.poster-intro,.poster-location,.poster-toggle-intro,.poster-toggle-location,.poster-reset,.poster-save,.poster-share,.poster-upload,.poster-fit,.poster-remove'
    return [document.documentElement, ...document.querySelectorAll(selectors)]
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect()
        return width && (left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
      })
      .map((el) => el.className)
  })
  await p.screenshot({ path: output + 'ui-' + label + '.png', animations: 'disabled' })
  assert.deepEqual(overflow, [], label + ' overflow')
  if (['mobile', 'landscape', 'desktop-event', 'desktop-topic'].includes(label)) {
    const button = await p.locator('.poster-save').boundingBox()
    const height = p.viewportSize().height
    assert.ok(button && button.y >= 0 && button.y + button.height <= height, label + ' save offscreen')
  }
}

// Wide enough that a centered cover crop loses both end markers. Use Chromium's
// actual encoders so the chooser receives three different image formats.
async function stripes(p, type) {
  const mimeType = 'image/' + type
  const url = await p.evaluate((mime) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1800
    canvas.height = 300
    const ctx = canvas.getContext('2d')
    for (const [i, color] of ['#ff00ff', '#00ffff', '#ffff00'].entries()) {
      ctx.fillStyle = color
      ctx.fillRect(600 * i, 0, 600, 300)
    }
    return canvas.toDataURL(mime)
  }, mimeType)
  assert.ok(url.startsWith('data:' + mimeType + ';base64,'))
  return {
    name: 'local.' + (type === 'jpeg' ? 'jpg' : type),
    mimeType,
    buffer: Buffer.from(url.split(',')[1], 'base64'),
  }
}

function markers(mode) {
  return (pixels) => {
    let left = 0
    let center = 0
    let right = 0
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i]
      const g = pixels[i + 1]
      const b = pixels[i + 2]
      if (r > 200 && g < 50 && b > 200) left++
      if (r < 50 && g > 200 && b > 200) center++
      if (r > 200 && g > 200 && b < 50) right++
    }
    assert.ok(center > 10000, 'missing local image in exported PNG')
    assert.equal(left > 3000, mode === 'contain', 'left marker in ' + mode)
    assert.equal(right > 3000, mode === 'contain', 'right marker in ' + mode)
  }
}

async function choose(p, file, delayed = false) {
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), tap(p, '.poster-upload')])
  assert.equal(chooser.isMultiple(), false)
  if (delayed) {
    // A cloud-backed file may arrive after the picker restores focus.
    await chooser.element().evaluate(async (input) => {
      window.dispatchEvent(new Event('focus'))
      document.dispatchEvent(new PointerEvent('pointerdown'))
      await new Promise((resolve) => setTimeout(resolve, 900))
      if (!input.isConnected) throw Error('Picker closed on focus before file delivery')
    })
  }
  if (file) await chooser.setFiles(file)
  else await chooser.element().evaluate((input) => input.dispatchEvent(new Event('cancel')))
}

// Deliver a real export after a different sheet has opened. The late callback
// must dispose of its result without replacing the new default preview.
async function reopenDuringExport(p, item, src) {
  await p.evaluate(() => {
    const proto = HTMLCanvasElement.prototype
    const original = proto.toBlob
    proto.toBlob = function (done, ...args) {
      proto.toBlob = original
      original.call(
        this,
        (blob) => {
          window.finishExport = () => done(blob)
        },
        ...args,
      )
    }
  })
  await tap(p, fit('cover'))
  await p.waitForFunction(() => !!window.finishExport)
  await tap(p, '.share-close')
  await closed(p, src)
  await tap(p, '.share-trigger')
  const next = await render(p, item, { owner: false })
  await p.evaluate(() => window.finishExport())
  await p.waitForFunction(() => window.posterBlobs.size === 1)
  assert.equal(await p.locator(preview).getAttribute('src'), next)
  return next
}

async function localArt(p, item, owner) {
  await visit(p, item)
  await render(p, item, { owner })
  const writes = []
  const record = (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  }
  p.on('request', record)
  const label = owner ? 'narrow' : 'desktop'
  const builtins = owner ? ['tea', 'coffee', 'ride', 'rain', 'lotus', 'studio'] : ['tea']
  const gallery = []
  for (const selected of builtins) {
    await render(p, item, { owner, button: theme(selected), selected })
    if (owner) {
      const png = await save(p, item, selected)
      assert.ok(!gallery.some((other) => png.equals(other)), 'duplicate theme: ' + selected)
      gallery.push(png)
    }
  }
  await capture(p, label + '-themes')
  const invite = (options) => render(p, item, { owner, summary: false, ...options })
  await invite({ button: '.poster-invite', selected: builtins.at(-1) })
  const mode = 'contain'
  const file = await stripes(p, owner ? 'png' : 'webp')
  let src = await invite({ file, mode })
  await capture(p, label + '-local')
  await save(p, item, label + '-contain', markers(mode))
  if (owner) {
    await choose(p)
    assert.equal(await p.locator(preview).getAttribute('src'), src)
    await choose(p, file, true)
    await released(p, src)
    src = await p.locator(preview).getAttribute('src')
    for (const [buffer, hint] of [
      [Buffer.from('not an image'), /仅支持/],
      [file.buffer.subarray(0, 8), /读取失败/],
      [Buffer.alloc(12 * 1024 * 1024 + 1), /12\s*MB/],
    ]) {
      await choose(p, { ...file, buffer })
      await p.locator('.poster-feedback').filter({ hasText: hint }).waitFor()
      assert.equal(await p.locator(preview).getAttribute('src'), src)
      assert.ok(
        await p.locator('.poster-save').isEnabled(),
        'keep the last working poster after a failed replacement',
      )
    }
    await invite({ button: fit('cover'), mode: 'cover' })
    await save(p, item, 'cover', markers('cover'))
    await invite({ button: fit(mode), mode })
    await render(p, item, { button: '.poster-summary', summary: true, mode })
    await save(p, item, 'local-summary', markers(mode))
    await render(p, item, { button: '.poster-remove', selected: builtins.at(-1) })
    assert.ok(sameArtwork(await save(p, item, 'restored'), gallery.at(-1)), 'wrong restored artwork')
    await invite({ button: '.poster-invite', selected: builtins.at(-1) })
    await invite({ file, mode })
    await invite({ button: theme('coffee'), selected: 'coffee' })
    src = await invite({ file: await stripes(p, 'jpeg'), mode })
    await save(p, item, 'jpeg', markers(mode))
  } else src = await reopenDuringExport(p, item, src)
  await Promise.all([p.waitForEvent('filechooser'), tap(p, '.poster-upload')])
  await tap(p, '.share-close')
  await closed(p, src)
  assert.equal(await p.locator('input[type=file]').count(), 0, 'release pending picker on close')
  await p.waitForFunction(() => window.posterBlobs.size === 0)
  p.off('request', record)
  assert.deepEqual(writes, [], 'poster selection must stay local')
}

// A member can customize the poster without sending changes to the author or server.
async function memberDetails(p, item) {
  const writes = []
  const record = (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname)
  }
  p.on('request', record)
  const selected = item.kind === 'event' ? 'coffee' : 'ride'
  const draw = (options) => render(p, item, { owner: false, selected, ...options })
  await draw({ button: theme(selected) })
  const original = await save(p, item, 'member-' + selected)
  await capture(p, 'desktop-' + item.kind)
  await draw({ button: '.poster-invite', summary: false })
  await save(p, item, 'invite')
  await draw({ button: '.poster-summary' })
  const intro = item.kind === 'event' ? editedIntro : editedTopicIntro
  await draw({ edit: introField, intro })
  if (item.location) {
    const location = editedLocation
    await draw({ edit: locationField, intro, location })
    await save(p, item, 'edited')
    await draw({ button: '.poster-toggle-intro', intro: null, location })
    await draw({ button: '.poster-toggle-intro', intro, location })
    await draw({ button: '.poster-toggle-location', intro, location: null })
    await draw({ button: '.poster-toggle-intro', intro: null, location: null })
  } else {
    await draw({ button: '.poster-toggle-intro', intro: null })
  }
  await save(p, item, 'hidden')
  const src = await draw({ button: '.poster-reset' })
  assert.ok(sameArtwork(await save(p, item, 'reset'), original), 'reset must restore the original poster')
  p.off('request', record)
  assert.deepEqual(writes, [], 'poster edits must stay local')
  return src
}

try {
  assert.equal(new URL(origin).hostname, '127.0.0.1')
  mkdirSync(output, { recursive: true })
  const { admin, author, member, event, feedback, topic, longTopic, listing, note, titledNote } =
    await fixtures()
  browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' },
  )
  const phone = await open(author, true)
  const desktop = await open(member, false)
  await visit(phone, event)
  await render(phone, event)
  await capture(phone, 'mobile')
  const lake = await save(phone, event, 'lake')
  await render(phone, event, { button: theme('sunset'), selected: 'sunset' })
  const sunset = await save(phone, event, 'sunset')
  assert.ok(!lake.equals(sunset), 'theme did not change downloaded image')
  await render(phone, event, { button: '.poster-invite', summary: false, selected: 'sunset' })
  const invite = await save(phone, event, 'sunset-invite')
  assert.ok(!sunset.equals(invite), 'invitation did not change downloaded image')
  const url = await render(phone, event, { button: '.poster-summary', summary: true, selected: 'sunset' })
  const summary = await save(phone, event, 'summary')
  assert.ok(sameArtwork(sunset, summary), 'restoring summary changed the downloaded image')
  await tap(phone, '.poster-share')
  await phone.waitForFunction(() => window.shared)
  assert.deepEqual(
    await phone.evaluate(() => [
      Object.keys(window.shared),
      ...window.shared.files.map((f) => [f instanceof File, f.type, f.size]),
    ]),
    [['files'], [true, 'image/png', summary.length]],
  )
  await tap(phone, '.share-close')
  await closed(phone, url)
  await tap(phone, '.share-trigger')
  const reset = await render(phone, event)
  await tap(phone, '.share-back')
  await released(phone, reset)
  await tap(phone, '.share-copy')
  await phone.waitForFunction(() => window.copied)
  assert.equal(await phone.evaluate(() => window.copied), link(event))
  console.log('PASS mobile themes, author summary, native file payload, reset, back and copy')

  await phone.setViewportSize({ width: 844, height: 390 })
  await visit(phone, event)
  const landscape = await render(phone, event)
  await capture(phone, 'landscape')
  await phone.setViewportSize({ width: 740, height: 360 })
  await phone.locator(locationField).focus()
  // Emulate the visual viewport shrinking while the layout viewport stays fixed.
  await phone.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: 160, configurable: true })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await phone.waitForFunction((selector) => {
    const el = document.querySelector(selector)
    const { top, bottom, width } = el.getBoundingClientRect()
    return (
      top >= 0 &&
      bottom <= 160 &&
      document.elementFromPoint(el.getBoundingClientRect().left + width / 2, (top + bottom) / 2) === el
    )
  }, locationField)
  await phone.evaluate(() => {
    delete visualViewport.height
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await tap(phone, '.share-close')
  await closed(phone, landscape)
  await phone.setViewportSize({ width: 320, height: 700 })
  await localArt(phone, event, true)
  await localArt(desktop, event, false) // Member has not joined this event.
  await act(member, 'join', { entryId: event.id, agreeFeeFen: 1990 })
  console.log('PASS six new themes, local PNG/JPEG/WebP, fit, cancel, recovery and member privacy')
  for (const item of [longTopic, topic, titledNote, note, listing]) {
    await visit(phone, item)
    await render(phone, item)
    let src = await render(phone, item, { button: theme('night'), selected: 'night' })
    if (!hasDetails(item) && item.title)
      src = await render(phone, item, { button: '.poster-summary', summary: true, selected: 'night' })
    const label = item === longTopic ? 'long' : item === titledNote ? 'titled' : 'night'
    await save(phone, item, label)
    await capture(phone, 'narrow-' + item.kind + '-' + label)
    if (item === listing) {
      const { state } = await act(author, 'read')
      const row = state.listings.find((l) => l.id === listing.id)
      await phone.evaluate(() => {
        window.posterText.length = 0
      })
      await act(author, 'editListing', {
        entryId: item.id,
        updatedAt: row.updatedAt,
        title: row.title,
        category: row.category,
        body,
        priceFen: 4350,
        contact,
      })
      await phone.locator('.poster-summary[aria-pressed="false"]').waitFor()
      await released(phone, src)
      await phone.locator(preview).waitFor()
      src = await phone.locator(preview).getAttribute('src')
      assert.ok(!/43\.50/.test(await phone.evaluate(() => window.posterText.join(''))))
    }
    await tap(phone, '.share-close')
    await closed(phone, src)
  }
  console.log('PASS landscape, 320px long topic, progress, titled and untitled notes, listing')

  await visit(desktop, feedback)
  const pending = await render(desktop, feedback, { owner: false })
  await desktop.evaluate(() => {
    window.posterText.length = 0
  })
  await act(admin, 'topicProgress', {
    entryId: feedback.id,
    version: 0,
    status: 'processing',
    note: progressNote,
  })
  await desktop.locator('.poster-invite[aria-pressed="true"]').waitFor()
  await released(desktop, pending)
  await desktop.locator(preview).waitFor()
  assert.ok(!(await desktop.evaluate(() => window.posterText.join(''))).includes(feedback.title))
  feedback.extra[2] = '处理中'
  await render(desktop, feedback, { owner: false, button: '.poster-summary' })
  const processing = await render(desktop, feedback, {
    owner: false,
    button: theme('studio'),
    selected: 'studio',
  })
  await save(desktop, feedback, 'feedback')
  await tap(desktop, '.share-close')
  await closed(desktop, processing)
  const returning = await open(member, false, { url: links['topic-feedback.png'], item: feedback })
  await returning.locator('.detail .story').waitFor()
  assert.ok(new URL(returning.url()).hash.includes('id=' + feedback.id))
  await returning.close()
  console.log(
    'PASS nonparticipant event, feedback progress change, invitation fallback and member topic login',
  )

  let guest
  for (const item of [event, topic, note, listing]) {
    const url = links[item.kind === 'event' ? 'event-summary.png' : item.kind + '-night.png']
    if (item === event) guest = await open(member, true, { url, item })
    else if (item === topic) {
      await guest.close()
      guest = await open(admin, false, { url, item, register: true })
    } else {
      await guest.goto('about:blank')
      await guest.goto(url)
    }
    await guest
      .locator(item.kind === 'listing' ? '.listing-detail .listing-title' : '.detail .story')
      .waitFor()
    assert.ok(new URL(guest.url()).hash.includes('id=' + item.id))
  }
  await guest.close()
  console.log(
    'PASS decoded QR scans, member login, invitation registration, four detail targets, consent reset after edit',
  )

  for (const item of [listing, titledNote, event, topic]) {
    await visit(desktop, item)
    let src = await render(desktop, item, { owner: false })
    assert.equal(await desktop.locator('.poster-share:visible').count(), 0)
    if (!hasDetails(item)) {
      await capture(desktop, 'desktop-' + item.kind)
      await save(desktop, item, 'member')
      await desktop.keyboard.press('Escape')
      await desktop.locator('.share-poster').waitFor()
      await tap(desktop, '.share-close')
    } else {
      src = await memberDetails(desktop, item)
      if (item === event) await act(author, 'cancel', { entryId: item.id })
      else await act(author, 'remove', { entryId: item.id, version: 2 })
    }
    await closed(desktop, src)
  }
  assert.deepEqual(errors, [])
  writeFileSync(output + 'links.json', JSON.stringify(links, null, 2) + '\n')
  console.log(
    'PASS member edits, hiding, reset, privacy, Escape, live cancellation and deletion, PNG exports',
  )
} finally {
  await browser?.close()
  await site.close()
}
