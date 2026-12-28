import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { Resvg } from '@resvg/resvg-js'
import { openDatabase } from '../server/database.mjs'
import { seedData } from '../server/seed.mjs'
import { authenticated, login, logout } from '../server/community.mjs'
import { readImage } from '../server/image-access.mjs'
import { withImageMetadata } from '../server/image-index.mjs'

const image = new Resvg(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1000"><defs><linearGradient id="sky" x2="100%" y2="85%"><stop stop-color="#2069bd"/><stop offset="1" stop-color="#fde995"/></linearGradient></defs><rect width="1500" height="1000" fill="url(#sky)"/><circle r="430" cx="750" cy="500" fill="#fae95c"/></svg>',
)
  .render()
  .asPng()
const photoUrl = (bytes) => 'data:image/png;base64,' + bytes.toString('base64')
const base = {
  kind: 'topic',
  category: '兴趣生活',
  title: '橱窗测试',
  body: '测试素材',
  images: [photoUrl(image)],
}
const source = (value) => value.split('?')[0].split('/').at(-1)
const metadata = (state, path) => state.imageMeta?.[source(path)]
function setup(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  function client(demo) {
    const { token } = sql.transaction(true, () => login(sql, { demo }))
    const auth = 'Bearer ' + token
    return {
      act: (type, fields = {}) =>
        withImageMetadata(
          sql,
          sql.transaction(true, () => authenticated(sql, auth, { type, ...fields })),
          auth,
        ),
      read: () =>
        withImageMetadata(
          sql,
          sql.transaction(false, () => authenticated(sql, auth)),
          auth,
        ).state,
      exit: () => sql.transaction(true, () => logout(sql, auth)),
    }
  }
  const read = (url) => readImage(sql, url, url.split('?')[0])
  return { sql, client, read, host: client('member'), guest: client('other'), admin: client('admin') }
}

test('旧图补缩略图时保持原地址和原始字节，同一文件重新读取不再生成，删除原图级联清理', (t) => {
  const { sql, host, guest, read } = setup(t)
  const { entryId } = host.act('create', base)
  const original = guest.read().entries.find((e) => e.id === entryId).images[0]
  const id = source(original)
  sql.run('DELETE FROM image_index WHERE source=?', id)
  const upgraded = guest.read()
  const meta = metadata(upgraded, original)
  assert.equal(meta.width, 1500)
  assert.equal(meta.height, 1000)
  assert.match(meta.placeholder, /^data:image\/png;base64,/)
  assert.ok(meta.thumb && meta.preview)
  assert.ok(Buffer.from(read(original).data).equals(image))
  assert.ok(read(meta.thumb).data.byteLength < read(meta.preview).data.byteLength)
  assert.ok(read(meta.preview).data.byteLength < image.length)
  assert.deepEqual(metadata(guest.read(), original), meta)
  assert.notEqual(metadata(host.read(), original).thumb, meta.thumb)
  assert.throws(() => read(meta.thumb.split('?')[0] + '?' + original.split('?')[1]), { status: 403 })
  host.act('remove', { entryId })
  for (const path of [original, meta.thumb, meta.preview]) assert.throws(() => read(path), { status: 404 })
  assert.equal(sql.get('SELECT 1 FROM image_index WHERE source=?', id), undefined)
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('下架、登出、停用即时阻止对应的大小图，其他成员快照不泄漏已下架图片元数据', (t) => {
  const { host, guest, admin, client, read } = setup(t)
  const { entryId } = host.act('createListing', {
    ...base,
    category: '闲置',
    priceFen: null,
    contact: '虚构',
  })
  const get = (state) => state.listings.find((l) => l.id === entryId)
  const state = guest.read()
  const path = get(state).images[0]
  const meta = metadata(state, path)
  const paths = [path, meta.thumb, meta.preview]
  const adminPath = metadata(admin.read(), path).thumb
  assert.ok(paths.every((url) => read(url).data.byteLength))
  const second = client('other')
  const otherPath = metadata(second.read(), path).thumb
  second.exit()
  assert.throws(() => read(otherPath), { status: 403 })
  host.act('listingStatus', { entryId, status: 'hidden', updatedAt: get(state).updatedAt })
  assert.equal(metadata(guest.read(), path), undefined)
  for (const url of paths) assert.throws(() => read(url), { status: 404 })
  assert.ok(read(adminPath).data.byteLength)
  host.act('listingStatus', { entryId, status: 'active', updatedAt: get(host.read()).updatedAt })
  admin.act('membership', { memberId: 'other', active: false })
  for (const url of paths) assert.throws(() => read(url), { status: 403 })
  assert.equal(guest.read().imageMeta, undefined)
  host.act('remove', { entryId, updatedAt: get(host.read()).updatedAt })
  assert.throws(() => read(adminPath), { status: 404 })
})

test('索引写入失败不影响发布或原图访问，恢复后补齐旧图', (t) => {
  const { sql, host, guest, read } = setup(t)
  const run = sql.run
  let failures = 0
  sql.run = (query, ...args) => {
    if (query.includes('INTO image_index')) {
      failures++
      throw new Error('no space for optional renditions')
    }
    return run(query, ...args)
  }
  const { state, entryId } = host.act('create', base)
  const path = state.entries.find((e) => e.id === entryId).images[0]
  assert.equal(metadata(state, path), undefined)
  assert.ok(Buffer.from(read(path).data).equals(image))
  assert.equal(metadata(guest.read(), path), undefined)
  assert.equal(failures, 2)
  sql.run = run
  const restored = guest.read()
  assert.ok(metadata(restored, path).thumb)
  assert.ok(metadata(restored, path).preview)
})

test('只有与包内插画字节完全相同的文件使用静态图，旧客户端仍能读原图', (t) => {
  const { host, read } = setup(t)
  for (const key of ['coffee', 'studio', 'lake']) {
    const bytes = readFileSync('src/static/art/' + key + '.png')
    const { state, entryId } = host.act('create', { ...base, images: [photoUrl(bytes)] })
    const original = state.entries.find((e) => e.id === entryId).images[0]
    assert.equal(metadata(state, original).art, key)
    assert.ok(Buffer.from(read(original).data).equals(bytes))
  }
  const { state, entryId } = host.act('create', base)
  assert.equal(metadata(state, state.entries.find((e) => e.id === entryId).images[0]).art, undefined)
})
