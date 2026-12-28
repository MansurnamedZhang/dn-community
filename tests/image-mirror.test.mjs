import assert from 'node:assert/strict'
import { createDecipheriv } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { openDatabase } from '../server/database.mjs'
import {
  imageMirrorSchema,
  mirrorBatch,
  mirrorKeys,
  resumeMirror,
  resumePausedMirrors,
} from '../server/image-mirror.mjs'
import { seedData } from '../server/seed.mjs'

const id = (n) => n.toString(16).padStart(48, '0')
function fixture(t) {
  const sql = openDatabase(':memory:', seedData)
  t.after(() => sql.close())
  // The Worker applies individual DDL statements, including on subsequent startups.
  for (const stmt of imageMirrorSchema.split(';')) if (stmt.trim()) sql.run(stmt)
  sql.run(`INSERT INTO listings VALUES ('listing','member','画册','样品','产品','[]',0,0,'','active',0)`)
  const objects = new Map()
  const transport = {
    async put(key, bytes) {
      objects.set(key, bytes)
    },
    async remove(key) {
      objects.delete(key)
    },
  }
  function add(n, data = Buffer.from('original-' + n), listing = false) {
    const table = listing ? 'listing_images' : 'images'
    sql.run(`INSERT INTO ${table} VALUES(?,?,?,?)`, id(n), listing ? 'listing' : 'coffee', 'image/png', data)
  }
  return { sql, objects, transport, add }
}

function decrypt(key, bytes) {
  const cipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), bytes.subarray(0, 12))
  cipher.setAuthTag(bytes.subarray(-16))
  return Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()])
}

test('分批补传历史原图及橱窗，独立加密迟到的派生图，跳过已索引和未索引包内素材', async (t) => {
  const { sql, objects, transport, add } = fixture(t)
  const art = readFileSync(new URL('../src/static/art/coffee.png', import.meta.url))
  add(1)
  add(2, undefined, true)
  add(3, art)
  add(4, art, true)
  sql.run("INSERT INTO image_index(source,listingRef,art) VALUES(?,?,'coffee')", id(4), id(4))
  const first = await mirrorBatch(sql, transport, 1)
  assert.equal(first.processed, 1)
  assert.ok(first.nextAt !== null && first.nextAt <= Date.now())
  await mirrorBatch(sql, transport)
  assert.equal(objects.size, 2)
  assert.equal(mirrorKeys(sql, [id(3), id(4)]).size, 0)
  const original = objects.get(id(1))
  const expected = new Map([
    [id(1), 'original-1'],
    [id(2), 'original-2'],
  ])
  for (const [n, ref] of [
    [1, 'imageRef'],
    [2, 'listingRef'],
  ]) {
    const thumb = id(n * 2 + 3),
      preview = id(n * 2 + 4)
    sql.run(
      `INSERT INTO image_index(source,${ref},thumb,thumbData,preview,previewData)
      VALUES(?,?,?,?,?,?)`,
      id(n),
      id(n),
      thumb,
      Buffer.from('thumb-' + n),
      preview,
      Buffer.from('preview-' + n),
    )
    expected.set(thumb, 'thumb-' + n)
    expected.set(preview, 'preview-' + n)
  }
  // Durable Object SQL returns ArrayBuffer, unlike Node's Uint8Array.
  const worker = {
    ...sql,
    get(stmt, ...args) {
      const row = sql.get(stmt, ...args)
      if (row?.data) row.data = Uint8Array.from(row.data).buffer
      return row
    },
  }
  assert.deepEqual(await mirrorBatch(worker, transport), { processed: 4, nextAt: null })
  assert.equal(objects.get(id(1)), original)
  const keys = mirrorKeys(sql, [...expected.keys()])
  assert.equal(new Set(keys.values()).size, 6)
  for (const [key, data] of expected) {
    const bytes = objects.get(key)
    assert.equal(bytes.length, data.length + 28)
    assert.equal(decrypt(keys.get(key), bytes).toString(), data)
  }
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: null })
  assert.equal(
    Buffer.from(sql.get('SELECT data FROM images WHERE id=?', id(1)).data).toString(),
    'original-1',
  )
  sql.run("DELETE FROM listings WHERE entryId='listing'")
  assert.equal(mirrorKeys(sql, [...expected.keys()]).size, 3)
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 3, nextAt: null })
  assert.deepEqual(new Set(objects.keys()), new Set([id(1), id(5), id(6)]))
  assert.deepEqual(sql.all('PRAGMA foreign_key_check'), [])
})

test('仅按批读取源 BLOB，每次就绪密钥查询最多绑定 64 个 ID', async (t) => {
  const { sql, transport, add } = fixture(t)
  const ids = Array.from({ length: 70 }, (_, i) => id(i))
  ids.forEach((_, i) => add(i))
  let reads = 0
  const measured = {
    ...sql,
    get(stmt, ...args) {
      const row = sql.get(stmt, ...args)
      if (row?.data) reads++
      return row
    },
    all(stmt, ...args) {
      assert.ok(args.length <= 64)
      const rows = sql.all(stmt, ...args)
      assert.ok(rows.every((row) => !row.data))
      return rows
    },
  }
  await mirrorBatch(measured, transport, 3)
  assert.equal(reads, 3)
  assert.equal(mirrorKeys(measured, ids).size, 3)
  await mirrorBatch(measured, transport, 64)
  assert.deepEqual(await mirrorBatch(measured, transport), { processed: 3, nextAt: null })
  assert.equal(mirrorKeys(measured, ids).size, 70)
  assert.equal(reads, 70)
})

test('远端写入后丢失响应和进程中断均可续传，成功前不给密钥，每次重新生成 IV', async (t) => {
  const { sql, add } = fixture(t)
  add(1)
  const attempts = []
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const transport = {
    async put(_, bytes) {
      attempts.push(bytes)
      if (attempts.length <= 2) throw new Error('lost response')
    },
  }
  const one = await mirrorBatch(sql, transport)
  assert.ok(one.nextAt > now)
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: one.nextAt })
  assert.equal(mirrorKeys(sql, [id(1)]).size, 0)
  const delay = one.nextAt - now
  now = one.nextAt
  const two = await mirrorBatch(sql, transport)
  assert.ok(two.nextAt - now > delay)
  now = two.nextAt
  const interrupted = {
    ...sql,
    run(stmt, ...args) {
      if (stmt.startsWith('UPDATE image_mirror SET due=NULL')) throw new Error('process stopped')
      return sql.run(stmt, ...args)
    },
  }
  await assert.rejects(mirrorBatch(interrupted, transport), /process stopped/)
  assert.equal(mirrorKeys(sql, [id(1)]).size, 0)
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 1, nextAt: null })
  const key = mirrorKeys(sql, [id(1)]).get(id(1))
  assert.equal(new Set(attempts.map((bytes) => bytes.subarray(0, 12).toString('hex'))).size, 4)
  for (const bytes of attempts) assert.equal(decrypt(key, bytes).toString(), 'original-1')
})

test('在上传退避期间删除源立即进入清理队列，清理失败不阻塞其他上传', async (t) => {
  const { sql, add, objects, transport } = fixture(t)
  add(1)
  let now = 100000
  t.mock.method(Date, 'now', () => now)
  const failed = await mirrorBatch(sql, {
    async put(key, bytes) {
      objects.set(key, bytes)
      throw new Error('lost response')
    },
  })
  assert.ok(failed.nextAt > now)
  sql.run('DELETE FROM images WHERE id=?', id(1))
  add(2)
  const cleanup = await mirrorBatch(sql, {
    ...transport,
    async remove() {
      throw new Error('unavailable')
    },
  })
  assert.equal(cleanup.processed, 2)
  assert.ok(cleanup.nextAt > now)
  assert.deepEqual([...mirrorKeys(sql, [id(1), id(2)]).keys()], [id(2)])
  assert.equal(objects.size, 2)
  now = cleanup.nextAt
  const recheck = await mirrorBatch(sql, transport)
  assert.deepEqual(recheck, { processed: 1, nextAt: now + 60000 })
  assert.deepEqual([...objects.keys()], [id(2)])
  now = recheck.nextAt
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 1, nextAt: null })
})

for (const lost of [false, true]) {
  test('上传途中删除源立即擦除密钥并持久排队清理，远端' + (lost ? '响应丢失' : '返回成功'), async (t) => {
    const { sql, add, objects } = fixture(t)
    add(1)
    add(2)
    let now = 100000,
      removals = 0
    t.mock.method(Date, 'now', () => now)
    const gate = Promise.withResolvers()
    const transport = {
      async put(key, bytes) {
        await gate.promise
        objects.set(key, bytes)
        if (lost) throw new Error('lost response')
      },
      async remove(key) {
        if (++removals === 1) throw new Error('unavailable')
        objects.delete(key)
      },
    }
    const pending = mirrorBatch(sql, transport)
    assert.equal(mirrorKeys(sql, [id(1)]).size, 0)
    assert.equal(sql.get('SELECT count(*) AS n FROM image_mirror').n, 1)
    sql.run('DELETE FROM images')
    assert.equal(sql.get('SELECT count(*) AS n FROM image_mirror').n, 0)
    gate.resolve()
    assert.deepEqual(await pending, { processed: 1, nextAt: now })
    assert.equal(objects.size, 1)
    assert.equal(mirrorKeys(sql, [id(1), id(2)]).size, 0)
    const failed = await mirrorBatch(sql, transport)
    assert.ok(failed.nextAt > now)
    assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: failed.nextAt })
    now = failed.nextAt
    const cleanup = await mirrorBatch(sql, transport)
    assert.equal(objects.size, 0)
    assert.deepEqual(cleanup, { processed: 1, nextAt: lost ? now + 60000 : null })
    if (lost) {
      // Emulate COS finishing the timed-out write after the first successful DELETE.
      objects.set(id(1), Buffer.from('late ciphertext'))
      assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: cleanup.nextAt })
      now = cleanup.nextAt
      assert.deepEqual(await mirrorBatch(sql, transport), { processed: 1, nextAt: null })
      assert.equal(objects.size, 0)
    }
    assert.equal(removals, lost ? 3 : 2)
    assert.equal(sql.get('SELECT count(*) AS n FROM image_mirror_objects').n, 0)
  })
}

test('仅部署更高的恢复版本才重启已暂停的上传和清理', async (t) => {
  const { sql, add, transport, objects } = fixture(t)
  add(1)
  await mirrorBatch(sql, transport)
  sql.run('DELETE FROM images WHERE id=?', id(1))
  add(2)
  const fail = async () => {
    throw Object.assign(new Error('disabled'), { permanent: true })
  }
  const broken = { put: fail, remove: fail }
  assert.equal((await mirrorBatch(sql, broken)).processed, 2)
  for (const version of [undefined, 0, true, '1', 1.1]) resumePausedMirrors(sql, version)
  assert.equal((await mirrorBatch(sql, transport)).processed, 0)
  resumePausedMirrors(sql, 2)
  assert.equal((await mirrorBatch(sql, broken)).processed, 2)
  for (const version of [2, 1]) resumePausedMirrors(sql, version)
  assert.equal((await mirrorBatch(sql, transport)).processed, 0)
  resumePausedMirrors(sql, 3)
  assert.equal((await mirrorBatch(sql, transport)).processed, 2)
  assert.deepEqual([...objects.keys()], [id(2)])
})

for (const permanent of [true, false]) {
  test(
    (permanent ? '永久错误立即' : '普通错误耗尽预算后') + '暂停上传和删除，修复后可按 ID 恢复',
    async (t) => {
      const { sql, add, transport, objects } = fixture(t)
      let now = 100000
      t.mock.method(Date, 'now', () => now)
      const attempts = permanent ? 1 : 8
      for (const op of ['put', 'remove']) {
        const key = id(op === 'put' ? 1 : 2)
        if (op === 'put') add(1)
        else {
          add(2)
          await mirrorBatch(sql, transport)
          sql.run('DELETE FROM images WHERE id=?', key)
        }
        let calls = 0
        const broken = {
          async [op]() {
            calls++
            throw Object.assign(new Error('storage error'), { permanent })
          },
        }
        for (let i = 1; i <= attempts; i++) {
          const batch = await mirrorBatch(sql, broken)
          assert.equal(batch.processed, 1)
          if (i === attempts) assert.equal(batch.nextAt, null)
          else {
            assert.ok(batch.nextAt > now)
            now = batch.nextAt
          }
        }
        now += 365 * 86400000
        assert.deepEqual(await mirrorBatch(sql, broken), { processed: 0, nextAt: null })
        assert.equal(calls, attempts)
        assert.equal(mirrorKeys(sql, [key]).size, 0)
        resumeMirror(sql, [id(99)])
        assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: null })
        resumeMirror(sql, [key])
        assert.deepEqual(await mirrorBatch(sql, transport), { processed: 1, nextAt: null })
        assert.equal(objects.has(key), op === 'put')
        assert.equal(mirrorKeys(sql, [key]).has(key), op === 'put')
      }
    },
  )
}

test('按 ID 断点扫描，删除断点并在先前区间新增原图、补写变体不漏传', async (t) => {
  const { sql, add, transport, objects } = fixture(t)
  for (const n of [10, 20, 30, 40, 50]) add(n)
  const seeks = []
  const measured = {
    ...sql,
    all(stmt, ...params) {
      if (stmt.includes('FROM images f')) seeks.push(params[0])
      return sql.all(stmt, ...params)
    },
  }
  await mirrorBatch(measured, transport, 2)
  assert.deepEqual(seeks, [''])
  sql.run('DELETE FROM images WHERE id=?', id(20))
  add(1)
  add(2, undefined, true)
  sql.run(
    'INSERT INTO image_index(source,imageRef,thumb,thumbData) VALUES(?,?,?,?)',
    id(10),
    id(10),
    id(3),
    Buffer.from('thumb'),
  )
  await mirrorBatch(measured, transport, 2)
  assert.deepEqual(seeks, ['', id(20)])
  for (let i = 0; i < 10; i++) {
    const result = await mirrorBatch(measured, transport, 2)
    if (result.nextAt === null) break
  }
  assert.deepEqual(new Set(objects.keys()), new Set([1, 2, 3, 10, 30, 40, 50].map(id)))
  assert.deepEqual(await mirrorBatch(sql, transport), { processed: 0, nextAt: null })
})
