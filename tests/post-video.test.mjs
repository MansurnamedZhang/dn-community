import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { listenLoopback } from './loopback.mjs'
import {
  apiClient,
  checkPlayback,
  checkVideoLimit,
  paddedClip,
  clip,
  media,
  post,
  videoUrl,
} from './post-video-fixture.mjs'

const find = (state, id) => state.entries.find((entry) => entry.id === id)
const note = { ...post, kind: 'note', title: '', topicType: undefined, images: [] }

async function fixture(t) {
  const server = createServer({ dbPath: ':memory:' })
  const origin = await listenLoopback(server)
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const api = apiClient(origin)
  const login = async (demo) => {
    const { token, state } = await api('login', { demo })
    assert.equal(state.videoPosts, true)
    return {
      send: (input, status) => api('action', input, token, status),
      read: async (id) => find((await api('state', undefined, token)).state, id),
      logout: () => api('logout', {}, token),
    }
  }
  return { api, origin, login, author: await login('member') }
}

test('视频和图片均参与话题回执校验，同一作者并发重试只发布一次，删除后不能重放', async (t) => {
  const { author, origin, login } = await fixture(t)
  const second = await login('member')
  const admin = await login('admin')
  const [first, retry] = await Promise.all([author.send(post), second.send(post)])
  const { entryId } = first
  assert.ok(entryId)
  assert.equal(retry.entryId, entryId)
  const entry = find(first.state, entryId)
  assert.equal(entry.clientPostId, post.clientPostId)
  assert.equal(entry.topic.status, 'pending')
  assert.equal(entry.images.length, 1)
  assert.match(entry.images[0], /^\/api\/images\/[0-9a-f]{48}\?access=\d+\.[0-9a-f]{64}$/)
  assert.notEqual(entry.video, find(retry.state, entryId).video)
  assert.equal((await admin.read(entryId)).clientPostId, undefined)
  await second.send({ ...post, images: [] }, 409)
  await second.send({ ...post, video: videoUrl(paddedClip(clip.length + 16)) }, 409)
  const { state } = await second.send(post)
  assert.equal(state.entries.filter((item) => item.clientPostId === post.clientPostId).length, 1)
  await author.send({ type: 'remove', entryId, version: 0 })
  await second.send(post, 409)
  assert.equal(await second.read(entryId), undefined)
  for (const path of [entry.video, entry.images[0], find(retry.state, entryId).video]) {
    assert.equal((await media(origin, path, { Range: 'bytes=0-1' })).status, 404)
  }
})

test('动态视频支持完整与分段读取，拒绝伪造签名、跨类型读取和已撤销的会话', async (t) => {
  const { author, api, login, origin } = await fixture(t)
  const other = await login('other')
  const admin = await login('admin')
  await api('action', note, undefined, 401)
  const { entryId, state } = await author.send(note)
  const entry = find(state, entryId)
  assert.deepEqual(entry.images, [])
  const viewer = await other.read(entryId)
  assert.notEqual(viewer.video, entry.video)
  await checkPlayback(origin, viewer.video)
  assert.equal((await media(origin, viewer.video + '&delivery=1')).status, 400)
  await other.send({ type: 'remove', entryId }, 403)
  const path = viewer.video.split('?')[0]
  for (const url of [
    path + '?video=1',
    viewer.video.replace('&video=1', ''),
    viewer.video.replace(/\.[a-f0-9]{64}/, '.' + '0'.repeat(64)),
  ]) {
    assert.equal((await media(origin, url, { Range: 'bytes=0-1' })).status, 403)
  }
  await other.logout()
  assert.equal((await media(origin, viewer.video)).status, 403)
  const full = await media(origin, entry.video)
  assert.equal(full.status, 200)
  assert.equal(full.headers.get('content-type'), 'video/mp4')
  assert.match(full.headers.get('cache-control'), /no-store/)
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), clip)
  const adminUrl = (await admin.read(entryId)).video
  await admin.send({ type: 'membership', memberId: 'member', active: false })
  await author.send(note, 403)
  assert.equal((await media(origin, entry.video)).status, 403)
  assert.equal((await media(origin, adminUrl)).status, 404)
})

test('拒绝假 MP4、截断内容、无效编号和从其他发布入口夹带视频，失败不占用回执', async (t) => {
  const { author } = await fixture(t)
  const zeroed = Buffer.from(clip)
  const mdat = clip.indexOf('mdat') - 4
  assert.equal(mdat + clip.readUInt32BE(mdat), clip.length)
  zeroed.fill(0, mdat + 8)
  const noVideoTrack = Buffer.from(clip)
  noVideoTrack.write('soun', clip.indexOf('vide'))
  for (const video of [
    undefined,
    null,
    [post.video],
    'https://invalid.example/video.mp4',
    post.video.replace('video/mp4', 'video/webm'),
    post.video + '!',
    videoUrl(Buffer.from(post.images[0].split(',')[1], 'base64')),
    videoUrl(clip.subarray(0, 32)),
    videoUrl(clip.subarray(0, -1)),
    videoUrl(noVideoTrack),
    videoUrl(zeroed),
  ])
    await author.send({ ...post, video }, 400)
  for (const clientPostId of [undefined, 'short', 'a'.repeat(81), 'video.invalid_1234'])
    await author.send({ ...post, clientPostId }, 400)
  for (const change of [
    { type: 'create' },
    { type: 'createTopic' },
    { kind: 'event', topicType: undefined },
    { videos: [post.video] },
    { images: Array(4).fill(post.images[0]) },
    { images: [post.video] },
  ])
    await author.send({ ...post, ...change }, 400)
  assert.ok((await author.send(post)).entryId)
})

test('只接受非分片 AVC/HEVC，校验配置、参数集及视频帧，不能只改编码标识', async (t) => {
  const { author } = await fixture(t)
  const format = clip.indexOf('avc1', clip.indexOf('stsd'))
  const config = clip.indexOf('avcC') + 4
  const payload = clip.indexOf('mdat') + 4
  assert.ok(format > 0 && config > format && payload > config)
  const send = (data, status) => author.send({ ...note, video: videoUrl(data) }, status)
  for (const unsupported of ['mp4v', 'av01', 'vp09', 'hvc1', 'hev1']) {
    const changed = Buffer.from(clip)
    changed.write(unsupported, format)
    await send(changed, 400)
  }
  for (const offset of [config, config + 8]) {
    const invalidConfig = Buffer.from(clip)
    invalidConfig[offset] = 0
    await send(invalidConfig, 400)
  }
  const metadataOnly = Buffer.from(clip)
  for (let pos = payload; pos < clip.length; pos += 4 + clip.readUInt32BE(pos)) metadataOnly[pos + 4] = 6 // SEI rather than any coded picture
  await send(metadataOnly, 400)
  const fragmented = paddedClip(clip.length + 8)
  fragmented.write('moof', clip.length + 4)
  await send(fragmented, 400)
  const avc3 = Buffer.from(clip)
  avc3.write('avc3', format)
  assert.ok((await send(avc3, 200)).entryId)
})

test('图和视频合计恰好 5 MiB 可跨块读取，多 1 字节即拒绝', async (t) => {
  const { author, origin } = await fixture(t)
  await checkVideoLimit(origin, author.send)
})
