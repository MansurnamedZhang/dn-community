import assert from 'node:assert/strict'
import test from 'node:test'
import { applyAgentAction, authenticated, startSession } from '../server/community.mjs'
import { openDatabase, schema } from '../server/database.mjs'
import { readImage } from '../server/image-access.mjs'
import { seedData } from '../server/seed.mjs'
import { readVideo } from '../server/video.mjs'
import { clip, paddedClip, post, videoUrl } from './post-video-fixture.mjs'

const find = (state, id) => state.entries.find((entry) => entry.id === id)
const edit = ({ id, kind, category, title, body, postVersion = 0 }, changes) => ({
  type: 'editPost',
  entryId: id,
  kind,
  category,
  title,
  body,
  version: postVersion,
  ...changes,
})
const note = { type: 'create', kind: 'note', category: '日常闲聊', title: '', body: '测试动态' }
const image = post.images[0]
const fail = (status, fn) => assert.throws(fn, { status })

function fixture(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  function as(id) {
    const auth = 'Bearer ' + startSession(sql, id, Date.now()).token
    const send = (input) => sql.transaction(!!input, () => authenticated(sql, auth, input))
    const state = () => send().state
    const read = (id) => find(state(), id)
    return { send, state, read }
  }
  return { sql, as, author: as('member'), admin: as('admin'), other: as('other') }
}

test('旧库首次编辑保留顺序、旧讨论和内置图片，无变化不创建版本，删除时清理版本', (t) => {
  const { sql, author, other } = fixture(t)
  sql.run('DROP TABLE post_edits')
  for (const stmt of schema.split(';')) if (stmt.trim()) sql.run(stmt)
  const before = author.state()
  assert.equal(before.postEditing, true)
  for (const [user, entryId] of [
    [author, 'workspace'],
    [other, 'desk'],
  ]) {
    const entry = user.read(entryId)
    assert.equal(entry.postVersion ?? 0, 0)
    assert.equal(entry.editedAt, undefined)
    assert.equal(
      user.send(edit(entry, { body: ' ' + entry.body, images: entry.images, video: null })).entryId,
      entryId,
    )
    assert.deepEqual(user.read(entryId), entry)
    const result = user.send(edit(entry, { body: '更新正文' }))
    const changed = find(result.state, entryId)
    assert.equal(result.entryId, entryId)
    assert.ok(changed.editedAt > 0)
    assert.deepEqual(changed, { ...entry, body: '更新正文', postVersion: 1, editedAt: changed.editedAt })
    assert.deepEqual(
      result.state.entries.map((e) => e.id),
      before.entries.map((e) => e.id),
    )
    assert.deepEqual(result.state.comments, before.comments)
  }
  assert.equal(sql.get('SELECT count(*) AS n FROM post_edits').n, 2)
  const remove = { type: 'remove', entryId: 'workspace' }
  fail(409, () => author.send(remove))
  author.send({ ...remove, postVersion: 1 })
  assert.equal(sql.get('SELECT count(*) AS n FROM post_edits').n, 1)
  fail(404, () => author.send(edit(find(before, 'workspace'))))
})

test('删除和举报移除同时校验正文与进度版本，旧客户端仍能删未编辑的内容和评论', (t) => {
  const { author, admin, other } = fixture(t)
  const { entryId } = author.send(post)
  const { commentId } = other.send({ type: 'comment', entryId, body: '评论' })
  other.send({ type: 'report', entryId, reason: '内容重复' })
  author.send({ type: 'report', entryId, commentId, reason: '评论重复' })
  const reports = admin.state().reports.filter((r) => r.entryId === entryId)
  const resolve = { type: 'resolve', remove: true, reportId: reports.find((r) => !r.commentId).id }
  const remove = { type: 'remove', entryId }
  author.send(edit(author.read(entryId), { body: '更新后的内容' }))
  for (const params of [{ version: 0 }, { version: 0, postVersion: 0 }, { version: 1, postVersion: 1 }]) {
    fail(409, () => admin.send({ ...resolve, ...params }))
    fail(409, () => author.send({ ...remove, ...params }))
  }
  assert.deepEqual(
    admin.state().reports.filter((r) => r.entryId === entryId),
    reports,
  )
  admin.send({ ...resolve, reportId: reports.find((r) => r.commentId === commentId).id })
  assert.ok(!author.state().comments.some((c) => c.id === commentId))
  assert.equal(author.read(entryId).body, '更新后的内容')
  admin.send({ ...resolve, version: 0, postVersion: 1 })
  assert.equal(author.read(entryId), undefined)
  const untouched = author.send(note).entryId
  author.send({ type: 'remove', entryId: untouched })
  assert.equal(author.read(untouched), undefined)
})

test('仅作者看到与原图顺序对应的字节数和视频大小，内置图不占上传额度', (t) => {
  const { author, admin, other } = fixture(t)
  const bytes = Buffer.from(image.split(',')[1], 'base64').length
  const { entryId } = author.send(post)
  const topic = author.read(entryId)
  assert.deepEqual(topic.postImageBytes, [bytes])
  assert.equal(topic.postVideoBytes, clip.length)
  for (const user of [admin, other]) {
    const view = user.read(entryId)
    assert.equal(view.postImageBytes, undefined)
    assert.equal(view.postVideoBytes, undefined)
  }
  const workspace = author.read('workspace')
  assert.deepEqual(workspace.postImageBytes, [0])
  author.send(edit(workspace, { images: [image, ...workspace.images], video: post.video }))
  const mixed = author.read(workspace.id)
  assert.deepEqual(mixed.postImageBytes, [bytes, 0])
  assert.equal(mixed.postVideoBytes, clip.length)
  author.send(edit(mixed, { images: [...mixed.images].reverse(), video: null }))
  const reordered = author.read(workspace.id)
  assert.deepEqual(reordered.postImageBytes, [0, bytes])
  assert.equal(reordered.postVideoBytes, undefined)
  const event = other.state().entries.find((e) => e.kind === 'event' && e.authorId === 'other')
  assert.equal(event.postImageBytes, undefined)
})

test('仅活跃原作者可编辑，不允许 Agent、管理员代改、改变类型或夹带互动字段', (t) => {
  const { sql, author, admin, other } = fixture(t)
  const entry = author.read(author.send(post).entryId)
  const input = edit(entry, { title: '修改后的标题' })
  for (const user of [admin, other]) fail(403, () => user.send(input))
  fail(403, () => applyAgentAction(sql, author.state().me, input))
  const event = author.state().entries.find((e) => e.kind === 'event' && e.authorId === 'other')
  fail(400, () => other.send(edit(event, { kind: 'topic' })))
  for (const change of [
    { kind: 'note' },
    { kind: undefined },
    { title: ' ' },
    { title: '标题'.repeat(31) },
    { body: '' },
    { body: '字'.repeat(2001) },
    { category: '无效分类' },
    { topicType: 'help' },
    { status: 'resolved' },
    { pinnedAt: 123 },
    { engagement: {} },
    { authorId: 'member' },
    { createdAt: 1 },
    { likes: [] },
    { clientPostId: post.clientPostId },
    { videos: [] },
  ])
    fail(400, () => author.send({ ...input, ...change }))
  for (const version of [undefined, '0', null, -1, 1]) fail(409, () => author.send({ ...input, version }))
  assert.deepEqual(author.read(entry.id), entry)
  const own = admin.read(admin.send(note).entryId)
  assert.equal(admin.send(edit(own, { body: '自己的动态' })).entryId, own.id)
  admin.send({ type: 'membership', memberId: 'member', active: false })
  fail(403, () => author.send(input))
})

test('原地编辑保留采纳、关注、置顶、评论、点赞、举报和原发布回执，进度版本独立', (t) => {
  const { author, admin, other, as } = fixture(t)
  const second = as('member')
  const original = { ...post, topicType: 'help' }
  const { entryId } = author.send(original)
  const draft = second.read(entryId)
  other.send({ type: 'like', entryId })
  other.send({ type: 'topicFollow', entryId, mode: 'result' })
  const { commentId } = other.send({ type: 'comment', entryId, body: '有用的回答' })
  author.send({ type: 'topicAccept', entryId, commentId, version: 0 })
  admin.send({ type: 'topicPin', entryId, pinned: true, version: 1 })
  other.send({ type: 'report', entryId, reason: '请核对' })
  const before = other.state()
  const reports = admin.state().reports
  assert.equal(reports.find((r) => r.entryId === entryId).excerpt, post.title)
  const changed = { title: '新标题', body: '新正文', category: '邻里互助' }
  const saved = author.send(edit(draft, changed))
  assert.equal(saved.entryId, entryId)
  const after = other.state()
  const updated = find(after, entryId)
  assert.deepEqual(updated, {
    ...find(before, entryId),
    ...changed,
    postVersion: 1,
    editedAt: updated.editedAt,
  })
  assert.deepEqual(after.comments, before.comments)
  assert.deepEqual(after.notices, before.notices)
  assert.deepEqual(admin.state().reports, reports)
  assert.equal(author.read(entryId).clientPostId, original.clientPostId)
  assert.equal(second.send(original).entryId, entryId)
  fail(409, () => second.send(edit(draft, { body: '过期草稿', images: [], video: null })))
  assert.deepEqual(other.read(entryId), updated)
  admin.send({ type: 'topicPin', entryId, pinned: false, version: 2 })
  second.send(edit(updated, { body: '再次修改' }))
  const final = author.read(entryId)
  assert.equal(final.postVersion, 2)
  assert.equal(final.topic.version, 3)
  assert.equal(final.engagement.acceptedId, commentId)
})

test('图片校验所属帖子与本人签名，支持混排、替换、删除，视频只允许有效上传或移除', (t) => {
  const { sql, author, other } = fixture(t)
  const { entryId } = author.send({ ...note, images: [image, image] })
  const entry = author.read(entryId)
  const [first, second] = entry.images
  const unrelated = author.read(author.send(post).entryId)
  for (const images of [
    null,
    [first, first],
    [first.split('?')[0]],
    [first.replace(/\.[0-9a-f]+$/, '.' + '0'.repeat(64))],
    [other.read(entryId).images[0]],
    [unrelated.images[0]],
    ['/static/art/coffee.png'],
    [image, image, image, image],
    ['data:image/png;base64,AA=='],
  ])
    fail(400, () => author.send(edit(entry, { images })))
  for (const video of [unrelated.video, '', [], videoUrl(clip.subarray(0, 30))])
    fail(400, () => author.send(edit(entry, { images: [], video })))
  assert.deepEqual(author.read(entryId), entry)
  author.send(edit(entry, { images: [second, first, image], video: post.video }))
  const mixed = author.read(entryId)
  assert.deepEqual(mixed.images.slice(0, 2), [second, first])
  assert.equal(mixed.images.length, 3)
  assert.ok(mixed.video)
  author.send(edit(mixed, { images: [second, image, mixed.images[2]], video: post.video }))
  assert.deepEqual(author.read(entryId), mixed)
  const replacement = paddedClip(clip.length + 16)
  author.send(edit(mixed, { images: [second], video: videoUrl(replacement) }))
  const replaced = author.read(entryId)
  assert.equal(replaced.postVersion, 2)
  assert.deepEqual(replaced.images, [second])
  const video = (url) => readVideo(sql, url, url.split('?')[0], 'GET')
  const picture = (url) => readImage(sql, url, url.split('?')[0])
  assert.deepEqual(Buffer.from(video(replaced.video).body), replacement)
  fail(404, () => video(mixed.video))
  fail(404, () => picture(first))
  assert.equal(picture(second).mime, 'image/png')
  author.send(edit(replaced, { images: [], video: null }))
  const removed = author.read(entryId)
  assert.equal(removed.video, undefined)
  assert.deepEqual(removed.images, [])
  fail(404, () => picture(second))
  fail(404, () => video(replaced.video))
  assert.equal(picture(unrelated.images[0]).mime, 'image/png')
  assert.deepEqual(Buffer.from(video(unrelated.video).body), clip)
})

test('新旧媒体共同计入 5 MiB，写入失败回滚原文、版本、图片和视频分块', (t) => {
  const { sql, author } = fixture(t)
  const { entryId } = author.send(post)
  const entry = author.read(entryId)
  const bytes = 5 * 1024 * 1024 - Buffer.from(image.split(',')[1], 'base64').length
  fail(413, () => author.send(edit(entry, { video: videoUrl(paddedClip(bytes + 1)) })))
  author.send(edit(entry, { video: videoUrl(paddedClip(bytes)) }))
  const full = author.read(entryId)
  assert.equal(full.postVersion, 1)
  fail(413, () => author.send(edit(full, { images: [...full.images, image] })))
  sql.run(
    "CREATE TEMP TRIGGER fail_edit BEFORE UPDATE ON post_edits BEGIN SELECT RAISE(ABORT,'edit failed'); END",
  )
  assert.throws(() => author.send(edit(full, { body: '不应保存', images: [], video: null })), /edit failed/)
  assert.deepEqual(author.read(entryId), full)
  assert.ok(readImage(sql, full.images[0], full.images[0].split('?')[0]))
  const result = readVideo(sql, full.video, full.video.split('?')[0], 'GET', 'bytes=-2')
  assert.equal(result.headers['Content-Range'], `bytes ${bytes - 2}-${bytes - 1}/${bytes}`)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})
