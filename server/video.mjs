import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { check } from './input.mjs'
import { mediaSession, signVideo } from './image-access.mjs'
import { validateMp4 } from './mp4.mjs'

const maxBytes = 5 * 1024 * 1024
const chunkSize = 512 * 1024
const prefix = 'data:video/mp4;base64,'
const tooLarge = '视频和图片合计不能超过 5 MB'

export const videoSchema = `
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL UNIQUE REFERENCES entries ON DELETE CASCADE,
    size INTEGER NOT NULL CHECK(size BETWEEN 1 AND ${maxBytes})
  );
  CREATE TABLE IF NOT EXISTS video_chunks (
    videoId TEXT NOT NULL REFERENCES videos ON DELETE CASCADE,
    part INTEGER NOT NULL, data BLOB NOT NULL CHECK(length(data) BETWEEN 1 AND ${chunkSize}),
    PRIMARY KEY(videoId,part)
  );
`

function availableBytes(images, retainedBytes) {
  return maxBytes - images.reduce((total, image) => total + image.data.length, retainedBytes)
}

export function videoUpload(input, images, retainedBytes = 0) {
  check(typeof input === 'string' && input.startsWith(prefix), '请上传一个 MP4 视频')
  const available = availableBytes(images, retainedBytes)
  const encoded = input.slice(prefix.length)
  check(encoded.length <= 4 * Math.ceil(available / 3), tooLarge, 413)
  const data = Buffer.from(encoded, 'base64')
  check(data.length <= available, tooLarge, 413)
  check(data.toString('base64') === encoded, '视频编码不正确')
  validateMp4(data)
  return data
}

// Compare one chunk at a time to stay within the Worker SQLite row size limit.
function sameVideo(sql, current, data) {
  if (current?.size !== data.length) return false
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    const match = sql.get(
      'SELECT 1 FROM video_chunks WHERE videoId=? AND part=? AND data=?',
      current.id,
      offset / chunkSize,
      data.subarray(offset, offset + chunkSize),
    )
    if (!match) return false
  }
  return true
}

export function replaceVideo(sql, entryId, input, uploads, retainedBytes) {
  const current = sql.get('SELECT id,size FROM videos WHERE entryId=?', entryId)
  if (input === undefined) {
    check((current?.size ?? 0) <= availableBytes(uploads, retainedBytes), tooLarge, 413)
    return false
  }
  const data = input === null ? null : videoUpload(input, uploads, retainedBytes)
  if (data ? sameVideo(sql, current, data) : !current) return false
  if (current) sql.run('DELETE FROM videos WHERE entryId=?', entryId)
  if (data) insertVideo(sql, entryId, data)
  return true
}

export function insertVideo(sql, entryId, data) {
  const id = randomBytes(24).toString('hex')
  sql.run('INSERT INTO videos VALUES(?,?,?)', id, entryId, data.length)
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    sql.run(
      'INSERT INTO video_chunks VALUES(?,?,?)',
      id,
      offset / chunkSize,
      data.subarray(offset, offset + chunkSize),
    )
  }
}

const visibleVideos = `SELECT v.id,v.entryId,v.size FROM videos v
  JOIN entries e ON e.id=v.entryId JOIN members m ON m.id=e.authorId
  WHERE m.active=1 AND e.kind IN ('topic','note')`

export function attachVideos(sql, byId, session, userId) {
  for (const { id, entryId, size } of sql.all(visibleVideos)) {
    const entry = byId.get(entryId)
    if (!entry) continue
    entry.video = signVideo(session, id)
    if (entry.authorId === userId) entry.postVideoBytes = size
  }
}

function byteRange(range, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match) return null
  const [, left, right] = match
  const start = left ? Number(left) : Math.max(0, size - Number(right))
  const end = left && right ? Math.min(size - 1, Number(right)) : size - 1
  return start <= end ? { start, end } : null
}

// Read only the chunks intersecting the requested range. No BLOB reads for HEAD or 416.
export function readVideo(sql, url, path, method, range) {
  mediaSession(sql, url, path, true)
  const id = path.slice('/api/images/'.length)
  const video = sql.get(visibleVideos + ' AND v.id=?', id)
  check(video, '视频不存在', 404)
  const { size } = video
  const headers = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
  }
  const requested = method === 'GET' && range != null
  const span = requested ? byteRange(range, size) : { start: 0, end: size - 1 }
  if (!span) {
    headers['Content-Range'] = `bytes */${size}`
    headers['Content-Length'] = '0'
    return { status: 416, headers, body: null }
  }
  const { start, end } = span
  if (requested) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  headers['Content-Length'] = String(end - start + 1)
  const status = requested ? 206 : 200
  if (method === 'HEAD') return { status, headers, body: null }
  // SQLite substr() uses one-based byte positions on BLOBs and clips at the
  // end of each part. A two-byte playback probe need only return two bytes.
  const chunks = sql.all(
    `SELECT substr(data, max(0, ? - part * ${chunkSize}) + 1, ? - max(?, part * ${chunkSize})) AS data
      FROM video_chunks WHERE videoId=? AND part BETWEEN ? AND ? ORDER BY part`,
    start,
    end + 1,
    start,
    id,
    Math.floor(start / chunkSize),
    Math.floor(end / chunkSize),
  )
  const parts = chunks.map(({ data }) => (ArrayBuffer.isView(data) ? data : new Uint8Array(data)))
  const body = parts.length === 1 ? parts[0] : Buffer.concat(parts)
  check(body.byteLength === end - start + 1, '视频数据不完整', 500)
  return { status, headers, body }
}
