import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { cleanupWeixinImages, fetchWeixinImage } from '../src/lib/weixinImage.ts'

const base = 'https://community.test'
const prefix = base + '/dn-community'
const path = '/api/images/' + 'ab'.repeat(24) + '?access=42.' + 'ef'.repeat(32)
const dir = 'wxfile://usr'
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  ),
).buffer
const jpeg = (size = 16) => {
  const bytes = new Uint8Array(size)
  bytes.set([0xff, 0xd8, 0xff])
  bytes.set([0xff, 0xd9], size - 2)
  return bytes.buffer
}
const webp = (kind) => Uint8Array.from(Buffer.from('RIFF\x0c\0\0\0WEBP' + kind + '\0\0\0\0')).buffer

function fixture(t) {
  const files = new Map()
  const fs = {
    writeFile: t.mock.fn(({ filePath, data, success }) => {
      files.set(filePath, data)
      queueMicrotask(success)
    }),
    readdirSync: t.mock.fn(() => [...files.keys()].map((file) => file.slice(dir.length + 1))),
    unlinkSync: t.mock.fn((file) => files.delete(file)),
  }
  const api = {
    env: { USER_DATA_PATH: dir },
    getFileSystemManager: () => fs,
    request: t.mock.fn(({ success }) => success({ statusCode: 200, data: png })),
  }
  globalThis.uni = api
  t.after(() => delete globalThis.uni)
  return { files, fs, api }
}

test('微信图片仅请求本站完整签名地址，拒绝相似域名、越界前缀、凭据及附加参数', async (t) => {
  const { api } = fixture(t)
  for (const url of [
    base + '.evil.test' + path,
    base + '@evil.test' + path,
    base + ':443' + path,
    prefix + path,
    base + '/..' + path,
    base + path.split('?')[0],
    base + path.slice(0, -1),
    base + path + '#x',
    base + path + '&token=x',
    base + path.replace('42.', '12345678901234567.'),
    base + path.replace('ab', 'zz'),
  ])
    await assert.rejects(fetchWeixinImage(url, base), /图片地址无效/)
  for (const bad of ['', 'http://community.test', 'https://a@community.test', base + '/other', base + '?x']) {
    await assert.rejects(fetchWeixinImage(bad + path, bad), /图片地址无效/)
  }
  await assert.rejects(fetchWeixinImage(base + path, prefix), /图片地址无效/)
  assert.equal(api.request.mock.callCount(), 0)
})

test('微信图片以无登录凭据的 GET 读取原始字节，按内容选择短路径扩展名', async (t) => {
  const { api, files } = fixture(t)
  for (const [type, data] of [
    ['png', png],
    ['jpg', jpeg()],
    ['webp', webp('VP8 ')],
    ['webp', webp('VP8L')],
    ['webp', webp('VP8X')],
  ]) {
    api.request.mock.mockImplementationOnce(({ success }) => success({ statusCode: 200, data }))
    const image = await fetchWeixinImage(prefix + path, prefix)
    const [options] = api.request.mock.calls.at(-1).arguments
    assert.equal(options.url, prefix + path)
    assert.equal(options.method, 'GET')
    assert.deepEqual(options.header, { 'X-DN-Client': 'weixin' })
    assert.equal(options.responseType, 'arraybuffer')
    assert.equal(options.dataType, 'text')
    assert.ok(options.timeout > 0 && options.timeout <= 30000)
    assert.deepEqual(Object.keys(image).sort(), ['path', 'release'])
    assert.ok(image.path.startsWith(dir + '/') && image.path.endsWith('.' + type))
    assert.ok(image.path.length < 80 && !image.path.includes('access'))
    assert.equal(files.get(image.path), data)
    image.release()
    assert.equal(files.size, 0)
  }
})

test('微信桥接返回的跨上下文 ArrayBuffer 仍可直接写入', async (t) => {
  const { api, files } = fixture(t)
  const data = runInNewContext('Uint8Array.from(bytes).buffer', { bytes: new Uint8Array(png) })
  api.request.mock.mockImplementationOnce(({ success }) => success({ statusCode: 200, data }))
  const image = await fetchWeixinImage(base + path, base)
  assert.equal(files.get(image.path), data)
  image.release()
})

test('拒绝网络失败、非 200、错误页、截断、格式伪造和超限图片，不写磁盘', async (t) => {
  const { api, fs } = fixture(t)
  api.request.mock.mockImplementationOnce(({ fail }) => fail())
  await assert.rejects(fetchWeixinImage(base + path, base))
  for (const [statusCode, data] of [
    [403, png],
    [206, png],
    [200, '<html>'],
    [200, new ArrayBuffer(64)],
    [200, png.slice(0, -1)],
    [200, jpeg().slice(0, -1)],
    [200, webp('VP8Z')],
    [200, webp('VP8L').transfer(24)],
    [200, jpeg(1.5 * 1024 * 1024)],
  ]) {
    api.request.mock.mockImplementationOnce(({ success }) => success({ statusCode, data }))
    await assert.rejects(fetchWeixinImage(base + path, base))
  }
  assert.equal(fs.writeFile.mock.callCount(), 0)
})

test('同图并发各自持有文件，重复释放安全，冷启动无下载时也只清理专属残留', async (t) => {
  const { api, files, fs } = fixture(t)
  t.mock.method(Date, 'now', () => 1700000000000)
  const load = () => fetchWeixinImage(base + path, base)
  const [a, b] = await Promise.all([load(), load()])
  assert.notEqual(a.path, b.path)
  cleanupWeixinImages()
  assert.deepEqual([...files.keys()], [a.path, b.path])
  a.release()
  a.release()
  assert.equal(fs.unlinkSync.mock.callCount(), 1)
  assert.deepEqual([...files.keys()], [b.path])

  const unrelated = [dir + '/avatar.png', dir + '/dn-view-v1-42-1.png.bak']
  for (const name of unrelated) files.set(name, png)
  const restart = await import('../src/lib/weixinImage.ts?restart')
  restart.cleanupWeixinImages()
  assert.equal(api.request.mock.callCount(), 2)
  assert.deepEqual([...files.keys()], unrelated)
})

test('冷启动目录不可用不影响启动，首次写入补清理，重复清理保留正在写入的图片', async (t) => {
  const { files, fs } = fixture(t)
  const restart = await import('../src/lib/weixinImage.ts?retry')
  const stale = dir + '/dn-view-v1-123-1.webp'
  files.set(stale, png)
  fs.readdirSync.mock.mockImplementationOnce(() => {
    throw new Error('busy')
  })
  assert.doesNotThrow(restart.cleanupWeixinImages)
  assert.equal(files.has(stale), true)
  fs.writeFile.mock.mockImplementationOnce(({ filePath, data, success }) => {
    files.set(filePath, data)
    restart.cleanupWeixinImages()
    success()
  })
  const image = await restart.fetchWeixinImage(base + path, base)
  assert.deepEqual([...files.keys()], [image.path])
  assert.equal(fs.readdirSync.mock.callCount(), 3)
  image.release()
  assert.equal(files.size, 0)
})

test('写入失败移除部分文件，存储不可用或删除异常时安全退出', async (t) => {
  const { api, fs, files } = fixture(t)
  fs.writeFile.mock.mockImplementationOnce(({ filePath, data, fail }) => {
    files.set(filePath, data)
    fail()
  })
  await assert.rejects(fetchWeixinImage(base + path, base), /图片保存失败/)
  assert.equal(files.size, 0)
  const image = await fetchWeixinImage(base + path, base)
  fs.unlinkSync.mock.mockImplementationOnce(() => {
    throw new Error('busy')
  })
  assert.doesNotThrow(image.release)
  delete api.env
  await assert.rejects(fetchWeixinImage(base + path, base), /图片存储不可用/)
})
