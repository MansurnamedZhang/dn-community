import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'
import { apiClient, checkPlayback, checkVideoLimit, clip, media, post } from './post-video-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const api = apiClient(site.origin)
let mp

async function until(check, label) {
  const deadline = Date.now() + 8000
  while (!check()) {
    assert.ok(Date.now() < deadline, label)
    await sleep(25)
  }
}

try {
  const admin = await api('login', { invite: site.code, name: '视频管理员' })
  const web = (action, status) => api('action', action, admin.token, status)
  const { invite } = await web({ type: 'invite' })
  mp = weixinFixture(site)
  const { store } = mp
  const find = (id) => store.state.entries.find((entry) => entry.id === id)
  assert.ok(await store.login({ invite, name: '视频成员' }))
  await until(() => store.syncStatus.value === 'live', 'MP did not connect')
  assert.equal(store.state.videoPosts, true)

  const { entryId, state } = await web(post)
  const original = state.entries.find((entry) => entry.id === entryId)
  await until(() => find(entryId)?.video, 'MP did not receive the topic video')
  const topic = find(entryId)
  assert.equal(topic.topic.type, post.topicType)
  assert.equal(topic.clientPostId, undefined)
  assert.equal(topic.images.length, 1)
  assert.ok((await mp.loadImage(topic.images[0])).equals(Buffer.from(post.images[0].split(',')[1], 'base64')))
  assert.notEqual(topic.video, original.video)
  assert.equal(store.img(topic.video), store.img('/api/state').slice(0, -'/api/state'.length) + topic.video)
  const referer = 'https://servicewechat.com/' + site.appid + '/1/page-frame.html'
  const headers = { Referer: referer, 'X-DN-Client': 'weixin' }
  await checkPlayback(site.origin, topic.video, headers)
  assert.equal((await media(site.origin, topic.video + '&delivery=1', headers)).status, 400)
  assert.equal((await media(site.origin, topic.video, { Origin: 'https://invalid.example' })).status, 403)
  assert.equal((await web(post)).entryId, entryId)
  await web({ ...post, images: [] }, 409)
  await web({ ...post, clientPostId: 'bad_video_12345678', video: post.images[0] }, 400)

  const draft = { ...post, kind: 'note', title: '', topicType: undefined, images: [] }
  const publish = () => store.act('createVideoPost', draft)
  const note = await publish()
  assert.ok(note?.entryId, mp.errors.join(', '))
  assert.notEqual(note.entryId, entryId)
  assert.equal((await publish()).entryId, note.entryId)
  assert.equal(find(note.entryId).clientPostId, draft.clientPostId)
  const snapshot = (await api('state', undefined, admin.token)).state
  const saved = snapshot.entries.find((entry) => entry.id === note.entryId)
  assert.equal(saved.authorId, store.state.me.id)
  assert.equal(saved.kind, 'note')
  assert.equal(saved.clientPostId, undefined)
  assert.deepEqual(saved.images, [])
  const response = await media(site.origin, saved.video)
  assert.equal(response.status, 200)
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(clip))

  await web({ type: 'remove', entryId, version: 0 })
  await until(() => !find(entryId), 'MP did not receive topic removal')
  assert.equal((await media(site.origin, topic.video, { Range: 'bytes=0-1', Referer: referer })).status, 404)
  await web(post, 409)
  await checkVideoLimit(site.origin, web)
  await api('logout', {}, admin.token)
  assert.equal((await media(site.origin, saved.video)).status, 403)
  const download = await media(site.origin, find(note.entryId).video, headers)
  assert.equal(download.status, 200)
  assert.ok(Buffer.from(await download.arrayBuffer()).equals(clip))
  assert.deepEqual(mp.errors, [])
  console.log('视频话题与动态通过本机 Worker 和编译后的小程序 store 双向读写、签名、分段读取和删除验证')
} finally {
  mp?.close()
  await site.close()
}
