// Run after the two shared builds. No community, CDN or WeChat account is contacted.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Response } from 'miniflare'
import { runtimeSite } from './runtime.mjs'
import { weixinFixture } from './weixin-fixture.mjs'
import { apiClient, clip, media, post } from './post-video-fixture.mjs'

const site = await runtimeSite({ outboundService: () => new Response(null, { status: 403 }) })
const api = apiClient(site.origin)
let mp
async function until(check, label) {
  const end = Date.now() + 12000
  while (!check()) {
    assert.ok(Date.now() < end, label)
    await sleep(30)
  }
}

try {
  const admin = await api('login', { invite: site.code, name: '社区管理员' })
  const web = (data, status) => api('action', data, admin.token, status)
  const { invite } = await web({ type: 'invite' })
  mp = weixinFixture(site)
  const { store } = mp
  assert.ok(await store.login({ invite, name: '帖子作者' }))
  await until(() => store.syncStatus.value === 'live', 'MP did not connect')
  assert.equal(store.state.postEditing, true)

  const created = await store.act('createVideoPost', post)
  assert.ok(created?.entryId)
  const { entryId } = created
  const find = (state) => state.entries.find((item) => item.id === entryId)
  const current = () => find(store.state)
  const first = current()
  const change = {
    kind: 'topic',
    entryId,
    version: 0,
    category: '邻里互助',
    title: '投影仪已定位',
    body: '新增现场说明',
  }
  await web({ type: 'editPost', ...change }, 403)
  await web({ type: 'like', entryId })
  await web({ type: 'comment', entryId, body: '收到，下午检查' })
  await web({ type: 'topicProgress', entryId, status: 'processing', version: 0, note: '已受理' })
  await until(() => current().topic.status === 'processing', 'MP did not receive progress')
  assert.ok(await store.act('editPost', change))
  const view = (await api('state', undefined, admin.token)).state
  const saved = find(view)
  assert.equal(saved.title, change.title)
  assert.equal(saved.postVersion, 1)
  assert.equal(saved.topic.status, 'processing')
  assert.equal(saved.createdAt, first.createdAt)
  assert.equal(saved.topic.updates.length, 1)
  assert.ok(saved.editedAt && saved.likes.includes(admin.state.me.id))
  assert.ok(view.comments.some((comment) => comment.entryId === entryId && comment.body === '收到，下午检查'))
  assert.deepEqual([...current().images], [...first.images])
  assert.equal(current().video, first.video)
  assert.equal(saved.images.length, 1)
  assert.ok(Buffer.from(await (await media(site.origin, saved.video)).arrayBuffer()).equals(clip))
  assert.equal((await store.act('createVideoPost', post)).entryId, entryId)
  assert.equal(current().body, change.body)
  console.log(
    'PASS MP edits an existing topic; web retains media, engagement and progress without duplicate publication',
  )

  const note = { kind: 'note', title: '', category: '日常闲聊', body: '周末散步' }
  const noteId = (await web({ type: 'create', ...note, images: post.images })).entryId
  const live = () => store.state.entries.find((item) => item.id === noteId)
  await until(() => live()?.images.length, 'MP missing new note')
  const link = live().images[0]
  const req = {
    ...note,
    type: 'editPost',
    entryId: noteId,
    version: 0,
    body: '路线更新',
    images: [],
    video: post.video,
  }
  await web(req)
  await until(() => live()?.postVersion === 1 && live().video, 'MP failed to receive web edit')
  assert.equal(live().body, req.body)
  assert.equal(live().images.length, 0)
  const headers = {
    Referer: 'https://servicewechat.com/' + site.appid + '/1/page-frame.html',
    'X-DN-Client': 'weixin',
  }
  assert.equal((await media(site.origin, link, headers)).status, 404)
  const oldVideo = live().video
  await web({ ...req, body: '过期版本' }, 409)
  await web({ ...req, version: 1, body: '最终路线', images: post.images, video: null })
  await until(() => live()?.postVersion === 2 && !live().video, 'MP failed to refresh attachments')
  assert.equal(live().body, '最终路线')
  assert.equal((await media(site.origin, oldVideo, headers)).status, 404)
  assert.ok(
    (await mp.loadImage(live().images[0])).equals(Buffer.from(post.images[0].split(',')[1], 'base64')),
  )
  assert.deepEqual(mp.errors, [])
  console.log(
    'PASS web edits sync live to MP, stale writes fail and removed photo/video URLs no longer resolve',
  )
} finally {
  mp?.close()
  await site.close()
}
