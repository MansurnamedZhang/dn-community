import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  claimPlayback,
  cleanupPostVideos,
  postVideoUrl,
  requestPostVideo,
  watchPlaybackPage,
} from '../src/lib/postPlayback.ts'

const base = 'https://community.test/dn-community'
const path = '/api/images/' + 'ab'.repeat(24) + '?access=42.' + 'ef'.repeat(32) + '&video=1'
const dir = 'wxfile://usr'
const current = () => true
function clip(size = 48) {
  const bytes = Buffer.alloc(size)
  for (const [index, name] of ['ftyp', 'moov', 'mdat'].entries()) {
    bytes.writeUInt32BE(index === 2 ? size - 32 : 16, index * 16)
    bytes.write(name, index * 16 + 4)
  }
  return bytes.buffer
}

function fixture(t) {
  const files = new Map()
  const fs = {
    readdirSync: () => [...files.keys()].map((file) => file.slice(dir.length + 1)),
    unlinkSync: (file) => files.delete(file),
    writeFile: t.mock.fn(({ filePath, data, success }) => {
      files.set(filePath, data)
      queueMicrotask(success)
    }),
  }
  const request = t.mock.fn(({ success }) => success({ statusCode: 200, data: clip() }))
  globalThis.uni = { env: { USER_DATA_PATH: dir }, getFileSystemManager: () => fs, request }
  t.after(() => delete globalThis.uni)
  return { files, fs, request }
}

test('只接受当前服务的签名视频路径，网页保留相对地址', async (t) => {
  const { request } = fixture(t)
  assert.equal(postVideoUrl(path, ''), path)
  for (const bad of [base + path, '/' + path, path.split('&')[0], path + '&x=1', path + '#', path.slice(1)])
    await assert.rejects(requestPostVideo(bad, base, { current }))
  for (const bad of ['', 'http://community.test', base + '/..', 'https://x@y.test'])
    await assert.rejects(requestPostVideo(path, bad, { current }))
  await assert.rejects(requestPostVideo(path, base, { current: () => false }))
  assert.equal(request.mock.callCount(), 0)
})

test('微信无凭据读取 5 MiB 视频，清扫保留当前文件及其他业务文件', async (t) => {
  const { request, files } = fixture(t)
  const data = runInNewContext('Uint8Array.from(bytes).buffer', {
    bytes: new Uint8Array(clip(5 * 1024 * 1024)),
  })
  request.mock.mockImplementationOnce(({ success }) => success({ statusCode: 200, data }))
  files.set(dir + '/dn-clip-v1-11-1.mp4', true)
  files.set(dir + '/other.mp4', true)
  const file = await requestPostVideo(path, base, { current })
  const [options] = request.mock.calls[0].arguments
  assert.equal(options.url, base + path)
  assert.deepEqual(options.header, { 'X-DN-Client': 'weixin' })
  assert.equal(options.responseType, 'arraybuffer')
  assert.equal(options.redirect, 'manual')
  assert.equal(options.enableCookie || options.withCredentials || options.enableCache, false)
  assert.equal(files.size, 2)
  cleanupPostVideos()
  assert.equal(files.get(file.filePath), data)
  file.release()
  file.release()
  assert.deepEqual([...files.keys()], [dir + '/other.mp4'])
})

test('拒绝过期、部分响应、截断和超限内容，禁止写盘', async (t) => {
  const { request, fs } = fixture(t)
  for (const [statusCode, data] of [
    [403, clip()],
    [206, clip()],
    [200, '<html>'],
    [200, clip().slice(0, -1)],
    [200, clip(5 * 1024 * 1024 + 1)],
  ]) {
    request.mock.mockImplementationOnce(({ success }) => success({ statusCode, data }))
    await assert.rejects(requestPostVideo(path, base, { current }))
  }
  assert.equal(fs.writeFile.mock.callCount(), 0)
})

test('切换视频取消正在下载的请求，旧播放清理不影响新播放', async (t) => {
  const { request, files } = fixture(t)
  const abort = t.mock.fn()
  request.mock.mockImplementationOnce(() => ({ abort }))
  const transfer = { current }
  const first = claimPlayback(() => transfer.abort())
  const pending = requestPostVideo(path, base, transfer)
  const stop = t.mock.fn()
  const second = claimPlayback(stop)
  first()
  await assert.rejects(pending)
  assert.equal(abort.mock.callCount(), 1)
  const third = claimPlayback(() => {})
  second()
  third()
  assert.equal(stop.mock.callCount(), 1)
  assert.equal(files.size, 0)
})

test('权限在写盘时失效或写盘失败时清理残留文件', async (t) => {
  const { fs, files } = fixture(t)
  for (const outcome of ['success', 'fail']) {
    let valid = true
    fs.writeFile.mock.mockImplementationOnce((options) => {
      files.set(options.filePath, options.data)
      valid = false
      options[outcome]()
    })
    await assert.rejects(requestPostVideo(path, base, { current: () => valid }))
    assert.equal(files.size, 0)
  }
})

test('同页重复播放只挂一次隐藏回调，离开时关闭当前播放器', (t) => {
  const page = {}
  const bind = t.mock.fn()
  watchPlaybackPage(page, bind)
  watchPlaybackPage(page, bind)
  assert.equal(bind.mock.callCount(), 1)
  const stop = t.mock.fn()
  const release = claimPlayback(stop)
  const [hide] = bind.mock.calls[0].arguments
  hide()
  assert.equal(stop.mock.callCount(), 1)
  release()
})
