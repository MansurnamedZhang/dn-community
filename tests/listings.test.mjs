import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import { createServer } from '../server/app.mjs'
import { authenticated, login as loginMember } from '../server/community.mjs'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const draft = {
  title: '桌面收纳盒',
  body: '可在一楼自取',
  category: '闲置',
  priceFen: 1500,
  contact: '示例联系号-wx123',
  images: [],
}
const find = (state, id) => state.listings.find((item) => item.id === id)
const version = ({ id, updatedAt }) => ({ entryId: id, updatedAt })

async function start(t) {
  const server = createServer({ dbPath: ':memory:' })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const base = 'http://127.0.0.1:' + server.address().port
  async function request(path, token, input, expected = 200) {
    const response = await fetch(base + '/api/' + path, {
      method: input ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(input),
    })
    const result = await response.json()
    if (expected) assert.equal(response.status, expected, result.error)
    return { ...result, status: response.status }
  }
  async function login(demo) {
    const { token } = await request('login', null, { demo })
    return {
      state: async () => (await request('state', token)).state,
      act: (type, fields, expected) => request('action', token, { type, ...fields }, expected),
    }
  }
  const imageStatus = async (path) => (await fetch(base + path, { method: 'HEAD' })).status
  return { login, imageStatus }
}

test('橱窗内容与原图独立存储，回退到仅读取普通表的服务也不会暴露下架内容', (t) => {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  const { token } = sql.transaction(true, () => loginMember(sql, { demo: 'member' }))
  const act = (type, fields) =>
    sql.transaction(true, () => authenticated(sql, 'Bearer ' + token, { type, ...fields }))
  const { entryId, state } = act('createListing', { ...draft, images: [png] })
  const item = find(state, entryId)
  const imageId = item.images[0].split('?')[0].slice('/api/images/'.length)
  const checkIsolation = () => {
    assert.equal(sql.get('SELECT * FROM entries WHERE id=?', entryId), undefined)
    assert.equal(sql.get('SELECT * FROM images WHERE id=? OR entryId=?', imageId, entryId), undefined)
    assert.equal(sql.get('SELECT title FROM listings WHERE entryId=?', entryId).title, item.title)
    const file = sql.get('SELECT data FROM listing_images WHERE id=? AND entryId=?', imageId, entryId)
    assert.equal(Buffer.from(file.data).toString('base64'), png.split(',')[1])
  }
  checkIsolation()
  const hidden = act('listingStatus', { ...version(item), status: 'hidden' })
  checkIsolation()
  act('remove', version(find(hidden.state, entryId)))
  assert.equal(sql.get('SELECT * FROM listings WHERE entryId=?', entryId), undefined)
  assert.equal(sql.get('SELECT * FROM listing_images WHERE entryId=?', entryId), undefined)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('联系方式仅本人快照可见，在售时可单独查看且不产生通知，橱窗不混入动态', async (t) => {
  const { login } = await start(t)
  const owner = await login('member')
  const other = await login('other')
  const admin = await login('admin')
  const { entryId, state } = await owner.act('createListing', {
    ...draft,
    images: undefined,
    authorId: 'other',
    status: 'sold',
  })
  const item = find(state, entryId)
  assert.equal(item.authorId, 'member')
  assert.equal(item.status, 'active')
  assert.deepEqual(item.images, [])
  assert.equal(item.contact, draft.contact)
  for (const reader of [other, admin]) {
    const snapshot = await reader.state()
    assert.equal(find(snapshot, entryId).priceFen, draft.priceFen)
    assert.equal('contact' in find(snapshot, entryId), false)
    assert.equal(JSON.stringify(snapshot).includes(draft.contact), false)
    assert.equal(
      snapshot.entries.some((entry) => entry.id === entryId),
      false,
    )
    const result = await reader.act('listingContact', { entryId })
    assert.equal(result.contact, draft.contact)
    assert.deepEqual(result.state.notices, snapshot.notices)
    assert.equal('contact' in find(result.state, entryId), false)
    await reader.act('editListing', { ...version(item), ...draft }, 403)
    await reader.act('listingStatus', { ...version(item), status: 'hidden' }, 403)
  }
  assert.deepEqual((await owner.state()).notices, state.notices)
  await other.act('like', { entryId }, 404)
  await other.act('comment', { entryId, body: '询问' }, 404)
})

test('仅接受有效分类、标题、介绍、联系方式和整数分价格，区分面议与免费', async (t) => {
  const { login } = await start(t)
  const owner = await login('member')
  const initial = await owner.state()
  for (const invalid of [
    ...[undefined, '1', true, -1, 1.25, 100000000].map((priceFen) => ({ priceFen })),
    { category: '其他' },
    { title: '  ' },
    { title: '字'.repeat(61) },
    { body: '' },
    { body: '字'.repeat(2001) },
    { contact: ' ' },
    { contact: '字'.repeat(101) },
    { images: [png, png, png, png] },
    { images: ['data:image/png;base64,AAAA'] },
  ]) {
    await owner.act('createListing', { ...draft, ...invalid }, 400)
  }
  assert.deepEqual((await owner.state()).listings, initial.listings)
  for (const [category, priceFen] of [
    ['产品', null],
    ['服务', 0],
    ['闲置', 1],
    ['产品', 99999999],
  ]) {
    const { state, entryId } = await owner.act('createListing', { ...draft, category, priceFen })
    assert.equal(find(state, entryId).priceFen, priceFen)
    assert.equal(find(state, entryId).category, category)
  }
})

test('同一毫秒并发编辑只接受一次，旧版本不可覆盖新状态，更新后置顶', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const { login } = await start(t)
  const owner = await login('member')
  const second = await login('member')
  const { entryId, state } = await owner.act('createListing', draft)
  const original = find(state, entryId)
  const newer = await owner.act('createListing', { ...draft, title: '新物品' })
  assert.equal(newer.state.listings[0].id, newer.entryId)
  await owner.act('editListing', { ...draft, entryId }, 400)
  await owner.act('listingStatus', { ...version(original), status: 'other' }, 400)
  const attempts = await Promise.all(
    [owner, second].map((client, index) =>
      client.act('editListing', { ...draft, ...version(original), title: '编辑' + index, priceFen: null }, 0),
    ),
  )
  assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 409])
  const current = (await owner.state()).listings[0]
  assert.equal(current.id, entryId)
  assert.equal(current.title, '编辑' + attempts.findIndex((result) => result.status === 200))
  assert.equal(current.priceFen, null)
  assert.equal(current.createdAt, original.createdAt)
  assert.ok(current.updatedAt > original.updatedAt)
  await owner.act('listingStatus', { ...version(original), status: 'sold' }, 409)
  await owner.act('listingStatus', { ...version(current), status: 'sold' })
  await second.act('editListing', { ...draft, ...version(current) }, 409)
  assert.equal(find(await owner.state(), entryId).status, 'sold')
})

test('编辑只保留本条目本人签名的图片，拒绝跨项复用和篡改，移除旧图立即失效', async (t) => {
  const { login, imageStatus } = await start(t)
  const owner = await login('member')
  const other = await login('other')
  const { entryId, state } = await owner.act('createListing', { ...draft, images: [png, png, png] })
  const item = find(state, entryId)
  const [first, second, third] = item.images
  const foreign = await owner.act('createListing', { ...draft, images: [png] })
  const foreignUrl = find(foreign.state, foreign.entryId).images[0]
  const readerUrl = find(await other.state(), entryId).images[0]
  assert.notEqual(readerUrl, first)
  assert.equal(await imageStatus(readerUrl), 200)
  await owner.act('createListing', { ...draft, images: [first] }, 400)
  for (const images of [
    undefined,
    [foreignUrl],
    [readerUrl],
    [first, first],
    [first.split('?')[0]],
    [first + '&extra=1'],
    [first.slice(0, -1) + (first.endsWith('0') ? '1' : '0')],
  ]) {
    await owner.act('editListing', { ...draft, ...version(item), images }, 400)
  }
  assert.deepEqual(find(await owner.state(), entryId), item)
  const edited = await owner.act('editListing', {
    ...draft,
    ...version(item),
    images: [third, png, first],
    contact: '新联系号',
  })
  assert.equal(edited.entryId, entryId)
  const changed = find(edited.state, entryId)
  assert.equal(changed.images[0], third)
  assert.notEqual(changed.images[1], second)
  assert.equal(changed.images[2], first)
  assert.equal((await other.act('listingContact', { entryId })).contact, '新联系号')
  assert.equal(await imageStatus(second), 404)
  for (const url of [...changed.images, foreignUrl]) assert.equal(await imageStatus(url), 200)
  await owner.act('remove', version(item), 409)
  assert.deepEqual(find(await owner.state(), entryId), changed)
  await owner.act('remove', version(changed))
  assert.equal(find(await owner.state(), entryId), undefined)
  assert.equal(await imageStatus(first), 404)
  assert.equal(await imageStatus(foreignUrl), 200)
  await other.act('listingContact', { entryId }, 404)
})

test('下架和已售隔离联系方式及图片，停用再恢复不会自动上架', async (t) => {
  const { login, imageStatus } = await start(t)
  const owner = await login('member')
  const other = await login('other')
  const admin = await login('admin')
  const { entryId } = await owner.act('createListing', { ...draft, images: [png] })
  const [url] = find(await other.state(), entryId).images
  for (const status of ['hidden', 'sold']) {
    const previous = find(await owner.state(), entryId)
    await owner.act('listingStatus', { ...version(previous), status })
    const managed = find(await admin.state(), entryId)
    assert.equal(managed.status, status)
    assert.equal('contact' in managed, false)
    assert.equal(find(await other.state(), entryId), undefined)
    assert.equal(await imageStatus(url), 404)
    assert.equal(await imageStatus(managed.images[0]), 200)
    assert.equal(await imageStatus(previous.images[0]), 200)
    await admin.act('listingContact', { entryId }, 404)
    await other.act('listingContact', { entryId }, 404)
    assert.equal((await owner.act('listingContact', { entryId })).contact, draft.contact)
  }
  const sold = find(await owner.state(), entryId)
  await owner.act('editListing', { ...draft, ...version(sold), images: sold.images })
  const edited = find(await owner.state(), entryId)
  assert.equal(edited.status, 'sold')
  await owner.act('listingStatus', { ...version(edited), status: 'active' })
  const active = find(await other.state(), entryId)
  assert.equal(active.status, 'active')
  assert.equal(await imageStatus(active.images[0]), 200)
  await admin.act('membership', { memberId: 'member', active: false })
  assert.deepEqual((await owner.state()).listings, [])
  await owner.act('listingContact', { entryId }, 403)
  await other.act('listingContact', { entryId }, 404)
  assert.equal(await imageStatus(active.images[0]), 404)
  await admin.act('membership', { memberId: 'member', active: true })
  assert.equal(find(await owner.state(), entryId).status, 'hidden')
  assert.equal(find(await other.state(), entryId), undefined)
  await owner.act('listingStatus', { ...version(active), status: 'active' }, 409)
})

test('管理员保留在售橱窗内容后，举报人的通知指向对应条目', async (t) => {
  const { login } = await start(t)
  const owner = await login('member')
  const other = await login('other')
  const admin = await login('admin')
  const { entryId } = await owner.act('createListing', draft)
  await other.act('report', { entryId, reason: '请核实描述' })
  const managed = await admin.state()
  const report = managed.reports.find((row) => row.entryId === entryId)
  const result = await admin.act('resolve', {
    reportId: report.id,
    remove: false,
    updatedAt: find(managed, entryId).updatedAt,
  })
  assert.equal(
    result.state.reports.some((row) => row.id === report.id),
    false,
  )
  const snapshot = await other.state()
  const notice = snapshot.notices.find((row) => row.entryId === entryId)
  assert.match(notice.text, /保留/)
  assert.ok(!notice.removed)
  assert.equal(find(snapshot, notice.entryId).status, 'active')
  await owner.act('remove', version(find(await owner.state(), entryId)))
  const expired = (await other.state()).notices.find((row) => row.id === notice.id)
  assert.equal(expired.removed, true)
  assert.equal(expired.entryId, undefined)
})

test('在售时被举报的内容下架后仍可由管理员移除，举报记录和原图随之清除', async (t) => {
  const { login, imageStatus } = await start(t)
  const owner = await login('member')
  const other = await login('other')
  const admin = await login('admin')
  const { entryId, state } = await owner.act('createListing', { ...draft, images: [png] })
  const item = find(state, entryId)
  await other.act('remove', { entryId }, 403)
  await other.act('report', { entryId, reason: '描述不符' })
  await owner.act('listingStatus', { ...version(item), status: 'hidden' })
  await other.act('report', { entryId, reason: '重复举报' }, 404)
  const managed = await admin.state()
  const report = managed.reports.find((row) => row.entryId === entryId)
  assert.equal(report.excerpt, item.title)
  assert.equal(JSON.stringify(managed).includes(draft.contact), false)
  await admin.act('resolve', { reportId: report.id, remove: true, updatedAt: item.updatedAt }, 409)
  const latest = await admin.state()
  assert.ok(latest.reports.some((row) => row.id === report.id))
  assert.equal(find(latest, entryId).status, 'hidden')
  const result = await admin.act('resolve', {
    reportId: report.id,
    remove: true,
    updatedAt: find(latest, entryId).updatedAt,
  })
  assert.equal(
    result.state.reports.some((row) => row.entryId === entryId),
    false,
  )
  assert.equal(find(await owner.state(), entryId), undefined)
  assert.equal(await imageStatus(item.images[0]), 404)
})
