import { Buffer } from 'node:buffer'
import { createCipheriv, randomBytes } from 'node:crypto'
import { packagedArt } from './image-index.mjs'

// Deleting the local source also destroys its key. The separate object ledger survives
// the cascade, even if the process stops between sending a PUT and recording its result.
export const imageMirrorSchema = `
  CREATE TABLE IF NOT EXISTS image_mirror (
    id TEXT PRIMARY KEY,
    imageRef TEXT UNIQUE REFERENCES images(id) ON DELETE CASCADE,
    listingRef TEXT UNIQUE REFERENCES listing_images(id) ON DELETE CASCADE,
    thumbRef TEXT UNIQUE REFERENCES image_index(thumb) ON DELETE CASCADE,
    previewRef TEXT UNIQUE REFERENCES image_index(preview) ON DELETE CASCADE,
    secret BLOB, due INTEGER, failures INTEGER NOT NULL DEFAULT 0,
    CHECK ((imageRef IS NOT NULL)+(listingRef IS NOT NULL)+(thumbRef IS NOT NULL)+(previewRef IS NOT NULL)=1),
    CHECK (id=coalesce(imageRef,listingRef,thumbRef,previewRef)),
    CHECK (CASE WHEN secret IS NULL THEN due IS NULL ELSE length(secret)=32 END)
  );
  CREATE INDEX IF NOT EXISTS image_mirror_due ON image_mirror(due);
  CREATE TABLE IF NOT EXISTS image_mirror_objects (
    id TEXT PRIMARY KEY, live TEXT REFERENCES image_mirror(id) ON DELETE SET NULL,
    due INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS image_mirror_cleanup ON image_mirror_objects(live,due);
  CREATE TABLE IF NOT EXISTS image_mirror_uncertain (
    id TEXT PRIMARY KEY REFERENCES image_mirror_objects(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS image_mirror_cursor (
    slot INTEGER PRIMARY KEY CHECK(slot=1), ref TEXT NOT NULL, afterId TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS image_mirror_recovery (
    slot INTEGER PRIMARY KEY CHECK(slot=1), version INTEGER NOT NULL
  );
`

const sources = {
  imageRef: ['images', 'id', 'data'],
  listingRef: ['listing_images', 'id', 'data'],
  thumbRef: ['image_index', 'thumb', 'thumbData'],
  previewRef: ['image_index', 'preview', 'previewData'],
}

// Seek through the four covering indexes, including variants created after an original
// was mirrored. The cursor is only a hint within a backfill, never a permanent watermark.
function discover(sql, limit, cursor) {
  const rows = []
  const refs = Object.keys(sources)
  for (let i = Math.max(0, refs.indexOf(cursor?.ref)); i < refs.length && rows.length < limit; i++) {
    const ref = refs[i]
    const [table, column] = sources[ref]
    const found = sql.all(
      `SELECT f.${column} AS id FROM ${table} f
       WHERE f.${column}>?
         AND NOT EXISTS (SELECT 1 FROM image_mirror m WHERE m.id=f.${column})
         AND NOT EXISTS (SELECT 1 FROM image_mirror_objects o WHERE o.id=f.${column})
         AND NOT EXISTS (SELECT 1 FROM image_index i
           WHERE i.${column === 'id' ? 'source' : column}=f.${column} AND i.art IS NOT NULL)
       ORDER BY f.${column} LIMIT ?`,
      cursor?.ref === ref ? cursor.afterId : '',
      limit - rows.length,
    )
    for (const { id } of found) rows.push({ id, ref })
  }
  return rows
}

// The caller supplies only IDs authorized for the current viewer.
export function mirrorKeys(sql, ids) {
  const keys = new Map()
  for (let i = 0; i < ids.length; i += 64) {
    const batch = ids.slice(i, i + 64)
    const rows = sql.all(
      `SELECT id, lower(hex(secret)) AS keyHex FROM image_mirror
       WHERE due IS NULL AND secret IS NOT NULL AND id IN (${batch.map(() => '?').join(',')})`,
      ...batch,
    )
    for (const row of rows) keys.set(row.id, row.keyHex)
  }
  return keys
}

function seal(data, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([iv, cipher.update(new Uint8Array(data)), cipher.final(), cipher.getAuthTag()])
}

// NULL means ready (or packaged). Negative due is paused and must never publish a key.
const paused = -1
function retry(sql, table, { id, failures = 0 }, error) {
  const stop = error?.permanent === true || failures + 1 >= 8
  const due = stop ? paused : Date.now() + 5000 * 2 ** failures
  sql.run(`UPDATE ${table} SET failures=failures+1, due=? WHERE id=?`, due, id)
}

// An operator can request one retry cycle after a configuration repair, including
// orphan deletions. A restart, rollback or repeated alarm must not reset the limit.
export function resumePausedMirrors(sql, version) {
  if (!Number.isSafeInteger(version) || version < 1) return
  // Called synchronously within the hub's storage transaction.
  const prior = sql.get('SELECT version FROM image_mirror_recovery WHERE slot=1')
  if (prior && prior.version >= version) return
  for (const table of ['image_mirror', 'image_mirror_objects']) {
    sql.run(`UPDATE ${table} SET due=0, failures=0 WHERE due=?`, paused)
  }
  sql.run('INSERT OR REPLACE INTO image_mirror_recovery(slot,version) VALUES(1,?)', version)
}

// Local maintenance of selected IDs.
export function resumeMirror(sql, ids) {
  if (!Array.isArray(ids) || ids.length > 64) throw new RangeError('每次最多恢复 64 个对象')
  if (!ids.length) return
  for (const table of ['image_mirror', 'image_mirror_objects']) {
    sql.run(
      `UPDATE ${table} SET due=0, failures=0 WHERE due=? AND id IN (${ids.map(() => '?').join(',')})`,
      paused,
      ...ids,
    )
  }
}

async function upload(sql, transport, candidate) {
  const { id } = candidate
  // Pick up a retry key only when needed. A prior await might have invalidated it.
  const row = candidate.ref
    ? candidate
    : sql.get('SELECT * FROM image_mirror WHERE id=? AND due IS NOT NULL', id)
  if (!row) return false
  const ref = row.ref || Object.keys(sources).find((key) => row[key] === id)
  const [table, column, data] = sources[ref]
  const file = sql.get(
    `SELECT ${data} AS data${column === 'id' ? ',mime' : ''} FROM ${table} WHERE ${column}=?`,
    id,
  )
  if (!file) return false // Removed while a previous object was in flight.
  let key
  if (row.secret) key = Buffer.from(row.secret)
  else {
    // Historical originals may not yet have an image_index row. Remember packaged
    // originals without a key so they cannot consume a slot on every subsequent batch.
    const skip = file.mime && packagedArt(file.data, file.mime)
    key = skip ? null : randomBytes(32)
    sql.run(`INSERT INTO image_mirror(id,${ref},secret,due) VALUES(?,?,?,?)`, id, id, key, skip ? null : 0)
    if (skip) return false
  }
  sql.run('INSERT OR IGNORE INTO image_mirror_objects(id,live) VALUES(?,?)', id, id)
  // A timeout or process interruption does not prove that COS discarded the PUT.
  // Keep an earlier ambiguous attempt marked even if a subsequent retry succeeds.
  const fresh = sql.run('INSERT OR IGNORE INTO image_mirror_uncertain(id) VALUES(?)', id).changes > 0
  try {
    await transport.put(id, seal(file.data, key))
  } catch (error) {
    if (fresh && error?.permanent === true) sql.run('DELETE FROM image_mirror_uncertain WHERE id=?', id)
    retry(sql, 'image_mirror', row, error)
    return true
  }
  if (fresh) sql.run('DELETE FROM image_mirror_uncertain WHERE id=?', id)
  // Never reinsert after the await. The cascade may have already queued a DELETE.
  sql.run('UPDATE image_mirror SET due=NULL, failures=0 WHERE id=? AND secret=?', id, key)
  return true
}

async function remove(sql, transport, row) {
  try {
    await transport.remove(row.id)
  } catch (error) {
    retry(sql, 'image_mirror_objects', row, error)
    return
  }
  if (sql.get('SELECT 1 FROM image_mirror_uncertain WHERE id=?', row.id)) {
    // A late PUT can overtake the first DELETE. Keep the ledger until a second sweep.
    sql.run('UPDATE image_mirror_objects SET due=?, failures=0 WHERE id=?', Date.now() + 60000, row.id)
    sql.run('DELETE FROM image_mirror_uncertain WHERE id=?', row.id)
    return
  }
  sql.run('DELETE FROM image_mirror_objects WHERE id=? AND live IS NULL', row.id)
}

// The hub serializes batches. Never hold a SQLite transaction across an object-store request.
export async function mirrorBatch(sql, transport, limit = 4) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('无效的图片批次大小')
  limit = Math.min(64, limit)
  const now = Date.now()
  const deletes = sql.all(
    'SELECT id,failures FROM image_mirror_objects WHERE live IS NULL AND due BETWEEN 0 AND ? ORDER BY due LIMIT ?',
    now,
    limit,
  )
  const uploads = sql.all(
    'SELECT id FROM image_mirror WHERE due BETWEEN 0 AND ? ORDER BY due LIMIT ?',
    now,
    limit - deletes.length,
  )
  const capacity = limit - deletes.length - uploads.length
  const cursor = capacity ? sql.get('SELECT ref,afterId FROM image_mirror_cursor WHERE slot=1') : null
  const candidates = capacity ? discover(sql, capacity + 1, cursor) : []
  const more = candidates.length > capacity
  uploads.push(...candidates.slice(0, capacity))
  let processed = deletes.length
  for (const row of deletes) await remove(sql, transport, row)
  for (const row of uploads) if (await upload(sql, transport, row)) processed++
  if (more) {
    const { ref, id } = uploads.at(-1)
    sql.run('INSERT OR REPLACE INTO image_mirror_cursor(slot,ref,afterId) VALUES(1,?,?)', ref, id)
    return { processed, nextAt: Date.now() }
  }
  if (cursor) sql.run('DELETE FROM image_mirror_cursor WHERE slot=1')
  const { due } = sql.get(`SELECT min(due) AS due FROM (
    SELECT min(due) AS due FROM image_mirror WHERE due>=0
    UNION ALL SELECT min(due) AS due FROM image_mirror_objects WHERE live IS NULL AND due>=0
  )`)
  const end = Date.now()
  // Wrap once at the end, catching random IDs inserted behind the cursor or during any await.
  const immediate =
    (due !== null && due <= end) || ((cursor || uploads.length || deletes.length) && discover(sql, 1).length)
  return { processed, nextAt: immediate ? end : due }
}
