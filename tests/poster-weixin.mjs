// Exercise the compiled WeChat exporter with a local canvas and in-memory platform callbacks.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

const read = (path) => readFileSync(new URL('../.qa/mp-shared/' + path, import.meta.url), 'utf8')
const markup = read('components/SharePoster.wxml')
assert.match(read('components/ShareSheet.wxml'), /<button\b[^>]*\bshare-poster\b[^>]*>/)
assert.match(markup, /<canvas\b(?=[^>]*\bid="dn-poster-canvas")(?=[^>]*\btype="2d")[^>]*>/)
assert.match(markup, /<button\b[^>]*\bposter-save\b[^>]*>/)

const source = read('lib/posterExport.js')
const photoSource = read('lib/posterPhoto.js')
const file = 'wxfile://tmp/test-poster.png'
const photo = 'wxfile://tmp/album.jpg'
const custom = { key: 'custom', src: photo, fit: 'contain' }
const builtIn = { key: 'tea', src: '/static/posters/tea.jpg', fit: 'cover' }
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
for (const art of [builtIn, custom]) {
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
for (const art of [custom, builtIn]) {
  const test = fixture()
  await assert.rejects(test.create(undefined, { ...art, src: 'https://example.invalid/file.jpg' }), /本地/)
  assert.equal(test.images.length, 0)
}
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
