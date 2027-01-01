// Exercise the compiled WeChat exporter with a local canvas and in-memory platform callbacks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const markup = read('poster/SharePoster.wxml')
assert.match(read('components/ShareSheet.wxml'), /<button\b[^>]*\bshare-poster\b[^>]*>/)
assert.match(markup, /<canvas\b(?=[^>]*\bid="dn-poster-canvas")(?=[^>]*\btype="2d")[^>]*>/)
assert.match(markup, /<button\b[^>]*\bposter-save\b[^>]*>/)
for (const control of ['summary', 'invite', 'toggle-intro', 'toggle-location', 'reset']) {
  assert.match(markup, new RegExp(`<button\\b(?=[^>]*\\bposter-${control}\\b)[^>]*(?:bind|catch):?tap=`))
}
assert.match(markup, /<textarea\b(?=[^>]*\bposter-intro\b)[^>]*bind:?input=/)
assert.match(markup, /<input\b(?=[^>]*\bposter-location\b)[^>]*bind:?input=/)

// Run the emitted projection and its pure lib dependencies, without the page or a simulated DOM.
function loadLib(id) {
  assert.match(id, /^\.\/[\w-]+\.js$/)
  const filename = 'lib/' + id.slice(2)
  const exports = {}
  runInNewContext(read(filename), { exports, require: loadLib }, { filename })
  return exports
}
const { makePoster } = loadLib('./poster.js')
const common = {
  id: 'test',
  authorId: 'private-author',
  category: '兴趣生活',
  title: '周末读书会',
  body: '带一本喜欢的书。 https://private.invalid 微信号：private-contact',
  images: ['/api/images/private-image?access=private-token'],
  contact: 'private-contact',
  messages: [{ body: 'private-chat' }],
}
const event = {
  ...common,
  kind: 'event',
  startsAt: Date.UTC(2099, 0, 7, 8),
  deadline: Date.UTC(2099, 0, 6, 10, 30),
  location: '一楼咖啡吧',
  feeFen: 1990,
  capacity: 12,
  payNote: 'private-pay-note',
  attendees: ['private-attendee'],
  payments: [{ id: 'private-receipt', memberId: 'private-payer', status: 'paid' }],
  admission: { requests: [{ answers: [['private-answer']] }] },
  program: {
    endsAt: Date.UTC(2099, 0, 7, 10),
    rules: { mode: 'review', questions: [{ label: 'private-question' }] },
    blocks: [
      { type: 'link', text: 'private-link', url: 'https://private.invalid' },
      { type: 'place', text: 'private-place', point: '120.12345,30.12345' },
      { type: 'cost', text: 'private-cost' },
      { type: 'text', text: '交流读书心得。' },
      { type: 'text', text: 'private-second-paragraph' },
    ],
  },
}
const topic = {
  ...common,
  kind: 'topic',
  topic: { type: 'recruit', status: 'recruiting', updates: [{ note: 'private-update' }] },
}
const note = { ...common, kind: 'note', body: 'private-note' }
const listing = { ...common, status: 'active', category: '闲置', priceFen: 3250, body: 'private-listing' }

for (const item of [event, topic, note, listing]) {
  const kind = item.kind ?? 'listing'
  const target = { kind, id: item.id }
  const url = 'https://example.invalid/#/pages/share?kind=' + kind + '&id=' + item.id
  const invite = { url, theme: 'night' }
  const poster = (entry, viewer = 'member', include = true, link = url) =>
    makePoster(target, entry, viewer, link, invite.theme, include)
  assert.equal(poster(item, ''), undefined)
  assert.equal(poster(undefined), undefined)
  assert.equal(poster({ ...item, id: 'other' }), undefined)
  assert.equal(poster({ ...item, kind: kind === 'topic' ? 'event' : 'topic' }), undefined)
  const invalid =
    kind === 'listing' ? [{ status: 'hidden' }, { status: 'sold' }] : [{ hidden: true }, { cancelled: true }]
  for (const flag of invalid) assert.equal(poster({ ...item, ...flag }), undefined)
  for (const link of [url + '-other', url + '&access=private-token', url.replace('share?', 'chat?')])
    assert.equal(poster(item, 'member', true, link), undefined)

  for (const viewer of ['member', item.authorId]) {
    assert.deepEqual({ ...poster(item, viewer, false) }, invite)
    const result = poster(item, viewer)
    if ((kind === 'note' || kind === 'listing') && viewer !== item.authorId) {
      assert.deepEqual({ ...result }, invite)
      continue
    }
    assert.doesNotMatch(JSON.stringify(result), /private-|private\.invalid|120\.12345|30\.12345/, kind)
    const { summary, ...base } = result
    assert.deepEqual(base, invite)
    assert.equal(summary.kind, kind)
    assert.equal(summary.title, item.title)
    if (kind === 'note' || kind === 'listing') {
      assert.match(summary.detail, kind === 'listing' ? /闲置.*32\.50/ : /兴趣生活/)
      assert.deepEqual({ ...poster({ ...item, title: '  ' }, viewer) }, invite)
      continue
    }
    const samplePhone = '13' + '0'.repeat(9)
    const cleaned = poster({
      ...item,
      title: 'https://example.invalid',
      body: `读书会\n电话：${samplePhone}\n邀请码： ABCDEF123456\n登录码：TEST101\n入驻码 001-002\n门禁码：\n003004`,
    }).summary
    assert.equal(cleaned.title, kind === 'event' ? '社区活动' : '社区话题')
    assert.equal(cleaned.intro, '读书会')
    const auto = (fields) => poster({ ...item, ...fields }, viewer).summary
    assert.equal(auto({ title: '读书会 恢复码：DEMO-RECOVER' }).title, '读书会')
    for (const field of [
      '邀请码\nDEMO-INVITE',
      '门禁码：\n#123456#',
      '恢复码：\n“DEMO-AB12”',
      '邀请码\n【DEMO-AB12】',
      '设备码 \r\n["DEMO-ID"]',
      '恢复码：\n「DEMO-KEY」',
      '邀请码\nAB12\nCD34\nEF56',
      '登录码：\n• DEMO-FIELD',
      '登录码\r\n  - “DEMO-FIELD”',
      '恢复码：\n●「DEMO-KEY」',
      '邀请码：\n• 【AB12\nCD34\nEF56】',
      '设备码：\n> DEMO DEVICE 0000',
      '邀请码：\n“🔹「AB12\nCD34\nEF56」”',
      '恢复码：\n1、▶️ 【DEMO-KEY】',
      '邀请码：\n- [ ] AB12 CD34 EF56',
      '设备码：\n[ ] “DEMO-DEVICE”',
      '登录码：\n- [x] 【AB12CD34EF56】',
      '口令：[demo sample]',
      '口令：[2099-01-07 Demo]',
      '口令：- [x] 99-99 sample',
      '密码：[19:30 demo]',
      '登录码：\n- [x] demo1 sample',
      '邀请码：\n- [ ] DEMO-XYZ sample',
      '邀请码：\n- [x] demo sample',
      '邀请码：\n- [x] demo\u3000sample',
      '密码：\n- [ ] [demo sample42]',
      '邀\u200b请码：\nDEMO-VALUE',
      '登录码 \r\n \t\r\n DEMO LOGIN 0000',
      '恢复码：\n\nDEMO-RECALL',
      '入驻码为 DEMO-ENTRY 验证码\nDEMO-CHECK',
      '密码：\n邀请码\nDEMO-JOIN\n配对码=DEMO-PAIR',
      '电话：\n恢复码\r\nDEMO-RESET',
      '登录码是\nDEMO-DEVICE\n门禁码\n000-000',
      '设备码\nDEMO-DEVICE 激活码：DEMO-START',
      '登录凭证：DEMO-CREDENTIAL 令牌\nDEMO-TOKEN',
      '口令：茶香四溢',
    ]) {
      assert.equal(auto({ body: '读书会\n' + field + '\n欢迎参加。' }).intro, '读书会 欢迎参加。', field)
    }
    for (const mark of ['▪️', '▪︎', '▫️', '🔹', '➤', '▸', '▶️', '1、', '2.', '3)']) {
      const body = '读书会\n邀请码：\n' + mark + ' AB12CD34EF56\n欢迎参加。'
      assert.equal(auto({ body }).intro, '读书会 欢迎参加。', mark)
    }
    assert.equal(auto({ body: '到场后 邀请码：DEMO-SAMPLE 请签到。' }).intro, '到场后 请签到。')
    assert.equal(auto({ body: '恢复码：DEMO-AB12 Welcome back!' }).intro, 'Welcome back!')
    assert.equal(auto({ body: '恢复码：“DEMO-AB12” 19:30 见' }).intro, '19:30 见')
    assert.equal(auto({ body: '恢复码 DEMO CODE 2099-01-07 开放。' }).intro, '2099-01-07 开放。')
    assert.equal(auto({ body: '登录码：\n• DEMO-FIELD 19:30 见' }).intro, '19:30 见')
    assert.equal(auto({ body: '入驻码：\n- [x] DEMO 请签到。' }).intro, '请签到。')
    assert.equal(auto({ body: '请保管门禁码：\n- [ ] DEMO 请签到。' }).intro, '请保管 请签到。')
    assert.equal(auto({ body: '如何获取口令：[1-2 sample]' }).intro, '如何获取')
    assert.equal(auto({ body: '口令：[demo sample] Welcome back!' }).intro, 'Welcome back!')
    assert.equal(auto({ body: '登录码：\n• abcdefabcdef Welcome back!' }).intro, 'Welcome back!')
    for (const prose of [
      '无需邀请码，欢迎参加。如何申请恢复码？',
      '请妥善保管登录码\n下周继续交流。',
      '无需邀请码\n12/30 14:00 开始。',
      '如何获取邀请码：\n请联系管理员。',
      '如何领取邀请码\n2099-01-07 开放咨询。',
      '邀请码 7 天内有效，登录码 10 分钟内有效。',
      '如何领取邀请码：\n• 向管理员申请。\n• 到场签到。',
      '无需登录码\n- Welcome back!',
      '无需邀请码\n• 2099-01-07 开放咨询。',
      '无需登录码\n- 19:30 集合。',
      '请保管好验证码：\n• 10 分钟内有效。',
      '无需邀请码\n1、2099-01-07 签到。\n2、带书参加。',
      '无需登录码\n▪️ 19:30 集合。',
      '如何领取邀请码：\n🔹 请联系管理员。',
      '如何领取邀请码：\n- [ ] 联系前台。\n- [x] 核实身份。',
      '无需登录码\n[ ] 19:30 集合。',
      '无需口令\n- [x] [19:30] 集合。',
      '验证码[10分钟]内有效。',
      '无需登录码\n- [x] AI 分享会。',
      '无需口令\n- [ ] Welcome back!',
      '无须口令\n- [x] Welcome back!',
      '无需口令\n- [ ] Check-in at noon.',
      '如何领取邀请码：\n- [ ] Open 交流日签到。',
    ]) {
      assert.equal(auto({ body: prose }).intro, prose.replaceAll('\n', ' '))
    }
    assert.equal(summary.intro, '带一本喜欢的书。')
    assert.equal(summary.category, item.category)
    if (kind === 'topic') {
      assert.match(summary.detail, /招募搭子/)
      assert.equal(summary.status, '招募中')
    } else {
      assert.equal(auto({ location: '一楼大厅\r\n门禁码\r\nDEMO-DOOR' }).location, '一楼大厅')
      const blocks = [{ type: 'text', text: '恢复码\nDEMO-BLOCK\n交流读书心得。' }]
      assert.equal(auto({ body: ' ', program: { ...event.program, blocks } }).intro, '交流读书心得。')
      assert.equal(summary.location, event.location)
      assert.match(summary.detail, /2099\.01\.07.*16:00.*18:00/)
      assert.match(summary.deadline, /2099\.01\.06.*18:30/)
      assert.match(summary.price, /19\.90/)
      assert.match(summary.limit, /12\s*人/)
      assert.match(summary.mode, /审核/)
    }
  }
  if (kind === 'event') {
    const demo = {
      ...event,
      title: '【示例】活动报名演练',
      body: '请勿转账。\n想试试报名流程，可以点「立即报名」查看示例收款说明，体验后直接退出即可。',
    }
    const expired = poster({ ...demo, deadline: 1 }).summary
    assert.equal(expired.mode, '报名已截止')
    assert.doesNotMatch(expired.intro, /立即报名/)
    assert.match(expired.intro, /报名已截止/)
    const variant = poster({ ...demo, body: demo.body.replace('可以点', '可点'), deadline: 1 }).summary
    assert.match(variant.intro, /报名已截止/)
    assert.match(poster(demo).summary.intro, /立即报名/)
    assert.match(poster({ ...demo, body: demo.body.split('\n')[1], deadline: 1 }).summary.intro, /立即报名/)
    assert.match(poster({ ...demo, title: '自写的活动', deadline: 1 }).summary.intro, /立即报名/)
    assert.equal(poster({ ...event, body: ' ' }).summary.intro, '交流读书心得。')
    const blocks = event.program.blocks.filter((block) => block.type !== 'text')
    const noText = poster({ ...event, body: '', program: { ...event.program, blocks } })
    assert.ok(!noText.summary.intro, 'A link, place or payment block cannot supply an introduction')
  }
}
console.log('PASS compiled WeChat poster fields, private data exclusions, permissions and target validation')

const source = read('lib/posterExport.js')
const photoSource = read('lib/posterPhoto.js')
const file = 'wxfile://tmp/test-poster.png'
const photo = 'wxfile://tmp/album.jpg'
const custom = { key: 'custom', src: photo, fit: 'contain' }
const posterArt = loadLib('./posterArt.js')
const keys = Array.from(posterArt.illustrations, ({ key }) => key)
assert.deepEqual([...keys].sort(), ['coffee', 'lotus', 'rain', 'ride', 'studio', 'tea'])
const builtIns = keys.map((key) => {
  const art = posterArt.illustration(key)
  const src = key === 'tea' ? '/static/posters/tea.jpg' : `/poster/static/${key}.jpg`
  assert.deepEqual({ ...art }, { key, src, fit: 'cover' })
  assert.ok(readFileSync(new URL('../.qa/mp-shared' + art.src, import.meta.url)).length, art.src)
  return art
})
const content = { theme: 'lake', url: 'https://example.invalid/#/pages/share?kind=event&id=test' }

function fixture({ native = true, missing = false, hold = false } = {}) {
  const host = {}
  const ctx = {}
  const images = [],
    choices = [],
    inspections = [],
    draws = []
  const canvas = {
    getContext(type) {
      assert.equal(type, '2d')
      return ctx
    },
    createImage() {
      assert.deepEqual([canvas.width, canvas.height], [1080, 1440], 'Initialize before decoding')
      const image = { width: 1200, height: 800 }
      images.push(image)
      return image
    },
  }
  const timers = new Set()
  const saves = [],
    shares = [],
    removed = []
  let output
  const api = {
    chooseMedia: (options) => choices.push(options),
    getImageInfo: (options) => inspections.push(options),
    createSelectorQuery() {
      let scope, selector, callback
      return {
        in(component) {
          scope = component
          return this
        },
        select(id) {
          selector = id
          return this
        },
        node(fn) {
          callback = fn
          return this
        },
        exec() {
          assert.equal(scope, host)
          assert.equal(selector, '#dn-poster-canvas')
          queueMicrotask(() => callback(missing ? null : { node: canvas }))
        },
      }
    },
    canvasToTempFilePath(options) {
      assert.deepEqual(draws.at(-1)?.poster, content)
      assert.equal(options.canvas, canvas)
      const { width, height, destWidth, destHeight, fileType } = options
      assert.deepEqual([width, height, destWidth, destHeight, fileType], [1080, 1440, 1080, 1440, 'png'])
      output = options
      if (!hold) queueMicrotask(() => options.success({ tempFilePath: file }))
    },
    getFileSystemManager: () => ({ unlinkSync: (path) => removed.push(path) }),
    saveImageToPhotosAlbum: (options) => saves.push(options),
  }
  if (native) api.showShareImageMenu = (options) => shares.push(options)
  const modules = {
    '../common/vendor.js': { index: api },
    './posterArt.js': posterArt,
    './posterDraw.js': {
      drawPoster(context, poster, art, image) {
        assert.equal(context, ctx)
        assert.deepEqual([canvas.width, canvas.height], [1080, 1440])
        draws.push({ poster, art, image })
      },
    },
  }
  function load(code, name) {
    const exports = {}
    runInNewContext(
      code,
      {
        exports,
        wx: api,
        uni: api,
        require(id) {
          assert.ok(Object.hasOwn(modules, id), id)
          return modules[id]
        },
        setTimeout(fn) {
          timers.add(fn)
          return fn
        },
        clearTimeout: (fn) => timers.delete(fn),
      },
      { filename: 'lib/' + name },
    )
    return exports
  }
  const picker = (modules['./posterPhoto.js'] = load(photoSource, 'posterPhoto.js'))
  const exporter = load(source, 'posterExport.js')
  return {
    create: (current, art) => exporter.createPosterImage(content, host, current, art),
    pick: picker.pickPosterPhoto,
    draws,
    images,
    choices,
    inspections,
    timers,
    saves,
    shares,
    removed,
    get output() {
      return output
    },
    expire() {
      for (const fn of [...timers]) {
        timers.delete(fn)
        fn()
      }
    },
  }
}

const picked = (tempFilePath = photo, size = 1000) => ({ tempFiles: [{ tempFilePath, size }] })
const decoded = { width: 1200, height: 800, type: 'jpeg' }
for (const when of ['before', 'during']) {
  const test = fixture()
  let active = true
  let closed = false
  const pending = test.pick({
    active: () => active,
    closed: () => {
      closed = true
    },
  })
  assert.equal(closed, false)
  if (when === 'before') active = false
  test.choices[0].success(picked())
  await flush()
  assert.equal(closed, true, 'Stop ignoring page hide before image inspection completes')
  if (when === 'before') assert.equal(test.inspections.length, 0)
  else {
    active = false
    test.inspections[0].success(decoded)
  }
  assert.equal(await pending, undefined, 'A closed sheet cannot select an image')
}
{
  const test = fixture()
  assert.equal(test.choices.length, 0)
  const pending = test.pick()
  const [choice] = test.choices
  assert.equal(choice.count, 1)
  assert.deepEqual([...choice.sourceType], ['album'])
  assert.deepEqual([...choice.mediaType], ['image'])
  assert.deepEqual([...choice.sizeType], ['compressed'])
  choice.success(picked())
  await flush()
  assert.equal(test.inspections[0].src, photo)
  test.inspections[0].success(decoded)
  const selection = await pending
  assert.equal(selection.src, photo)
  selection.dispose()
  assert.deepEqual(test.removed, [], 'The album file is owned by the picker')
  assert.equal(test.timers.size, 0)
}
{
  const test = fixture()
  const cancelled = test.pick()
  test.choices[0].fail({ errMsg: 'chooseMedia:fail cancel' })
  assert.equal(await cancelled, undefined)
  const denied = test.pick()
  test.choices[1].fail({ errMsg: 'chooseMedia:fail auth deny' })
  await assert.rejects(denied, /相册权限/)
  const expired = assert.rejects(test.pick(), /超时/)
  test.expire()
  await expired
  test.choices[2].success(picked())
  await flush()
  assert.equal(test.inspections.length, 0, 'No reads from a stale selection')
  assert.equal(test.timers.size, 0)
}
for (const [result, message] of [
  [picked('https://example.invalid/album.jpg'), /读取失败/],
  [picked(photo, 13 * 1024 * 1024), /12 MB/],
  [picked(photo, 0), /读取失败/],
]) {
  const test = fixture()
  const pending = test.pick()
  test.choices[0].success(result)
  await assert.rejects(pending, message)
  assert.equal(test.inspections.length, 0)
}
for (const [info, message] of [
  [{ ...decoded, type: 'svg' }, /JPG/],
  [{ ...decoded, width: 8000, height: 6000 }, /2400 万像素/],
  [null, /读取失败/],
  [undefined, /超时/],
]) {
  const test = fixture()
  const pending = test.pick()
  test.choices[0].success(picked())
  await flush()
  if (info === undefined) test.expire()
  else if (info === null) test.inspections[0].fail()
  else test.inspections[0].success(info)
  await assert.rejects(pending, message)
  assert.deepEqual(test.removed, [])
  assert.equal(test.timers.size, 0)
}
for (const art of [...builtIns, custom]) {
  const test = fixture()
  const pending = test.create(undefined, art)
  await flush()
  const [image] = test.images
  assert.equal(image.src, art.src)
  assert.equal(test.draws.length, 0)
  image.onload()
  const rendered = await pending
  assert.deepEqual(test.draws, [{ poster: content, art, image }])
  assert.equal(test.draws[0].image, image)
  assert.equal(test.choices.length, 0, 'Rendering must never open the picker')
  rendered.dispose()
  assert.deepEqual(test.removed, [file], 'Only the exported PNG is ours')
  assert.equal(test.timers.size, 0)
}
for (const [scenario, message] of [
  ['stale', /已更新/],
  ['error', /读取失败/],
  ['timeout', /超时/],
]) {
  const test = fixture()
  let current = true
  const pending = assert.rejects(
    test.create(() => current, custom),
    message,
  )
  await flush()
  const [image] = test.images
  const late = image.onload
  if (scenario === 'stale') {
    current = false
    image.onload()
  } else if (scenario === 'error') image.onerror()
  else test.expire()
  await pending
  assert.equal(image.onload, null)
  assert.equal(image.onerror, null)
  late()
  await flush()
  assert.equal(test.draws.length, 0)
  assert.equal(test.output, undefined)
  assert.equal(test.timers.size, 0)
}
{
  const test = fixture({ hold: true })
  let current = true
  const pending = test.create(() => current, custom)
  await flush()
  test.images[0].onload()
  await flush()
  current = false
  test.output.success({ tempFilePath: file })
  await assert.rejects(pending, /已更新/)
  assert.deepEqual(test.removed, [file])
}
async function rejectSource(art, src) {
  const test = fixture()
  const rejected = assert.rejects(test.create(undefined, { ...art, src }), /本地/)
  await flush()
  assert.equal(test.images.length, 0, `${art.key} must reject ${src} before decoding`)
  await rejected
}
for (const [index, art] of builtIns.entries()) {
  if (art.key !== 'tea') await rejectSource(art, `/static/posters/${art.key}.jpg`)
  await rejectSource(art, builtIns[(index + 1) % builtIns.length].src)
  await rejectSource(art, 'https://example.invalid' + art.src)
}
await rejectSource(custom, 'https://example.invalid/file.jpg')
console.log('PASS compiled WeChat album selection, validation, canvas images and stale callbacks')

{
  const { create, saves, removed } = fixture({ native: false })
  const image = await create()
  assert.equal(image.src, file)
  assert.equal(image.share, undefined)
  assert.equal(saves.length, 0, 'Preview must not request album access')
  const denied = image.save()
  assert.equal(saves[0].filePath, file)
  saves[0].fail({ errMsg: 'saveImageToPhotosAlbum:fail auth deny' })
  await assert.rejects(denied, /设置.*相册/)
  assert.equal(removed.length, 0, 'Keep the preview available after denial')
  assert.equal(saves.length, 1, 'No automatic retry')
  const saving = image.save()
  image.dispose()
  assert.equal(removed.length, 0, 'Closing must not interrupt a pending save')
  saves[1].success({})
  await saving
  assert.deepEqual(removed, [file])
  image.dispose()
  assert.deepEqual(removed, [file])
}

{
  const { create, saves, shares, removed } = fixture()
  const image = await create()
  assert.equal(shares.length, 0)
  const sharing = image.share()
  assert.equal(shares[0].path, file)
  assert.equal(shares[0].needShowEntrance, false)
  shares[0].success({})
  await sharing
  const cancelled = image.share()
  image.dispose()
  assert.equal(removed.length, 0)
  shares[1].fail({ errMsg: 'showShareImageMenu:fail cancel' })
  await assert.rejects(cancelled, { name: 'AbortError' })
  assert.deepEqual(removed, [file])
  assert.equal(saves.length, 0, 'Sharing must not save to the album')
}

await assert.rejects(fixture({ missing: true }).create(), /生成失败/)
{
  const test = fixture()
  let current = true
  const pending = test.create(() => current)
  current = false
  await assert.rejects(pending, /已更新/)
  assert.equal(test.output, undefined, 'No drawing/export after consent changed during node selection')
}
{
  const test = fixture()
  const image = await test.create()
  const pending = assert.rejects(image.save(), /系统尚未/)
  test.expire()
  await pending
  await assert.rejects(image.save(), /重复操作/)
  assert.equal(test.saves.length, 1)
  image.dispose()
  assert.deepEqual(test.removed, [])
  test.saves[0].success({})
  await flush()
  assert.deepEqual(test.removed, [file])
}
for (const timeout of [false, true]) {
  const test = fixture({ hold: true })
  const failed = assert.rejects(test.create(), timeout ? /超时/ : /生成失败/)
  await flush()
  assert.ok(test.output)
  if (timeout) test.expire()
  else test.output.fail({ errMsg: 'canvasToTempFilePath:fail' })
  await failed
  assert.deepEqual(test.removed, [])
  if (timeout) {
    test.output.success({ tempFilePath: file })
    await flush()
    assert.deepEqual(test.removed, [file], 'Remove a late export after timeout')
  }
}
console.log('PASS compiled WeChat poster controls, PNG export, explicit save, native share and cleanup')
