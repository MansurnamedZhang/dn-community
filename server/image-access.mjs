import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { check } from './input.mjs'

// Native <image> requests cannot attach the bearer token. Sign just this path with
// a per-session key that can be rotated independently of the login credentials.
function signature(key, path) {
  return createHmac('sha256', key).update(path).digest()
}

export function signImage(session, path) {
  if (!path.startsWith('/api/images/')) return path
  return path + '?access=' + session.rowid + '.' + signature(session.imageKey, path).toString('hex')
}

export function readImage(sql, url, path, metadataOnly = false) {
  const access = new URLSearchParams(url.slice(path.length)).get('access')
  const match = /^(\d{1,16})\.([a-f0-9]{64})$/.exec(access)
  const session =
    match &&
    sql.get(
      `SELECT s.imageKey, s.userId, m.role FROM sessions s JOIN members m ON s.userId=m.id
    WHERE s.rowid=? AND s.expires>? AND m.active=1`,
      match[1],
      Date.now(),
    )
  check(
    session && timingSafeEqual(signature(session.imageKey, path), Buffer.from(match[2], 'hex')),
    '图片访问凭证无效，请刷新页面',
    403,
  )
  const id = path.slice('/api/images/'.length)
  const image = sql.get(
    `SELECT mime${metadataOnly ? '' : ',data'} FROM images WHERE id=? UNION ALL
      SELECT i.mime${metadataOnly ? '' : ',i.data'} FROM listing_images i JOIN listings l ON l.entryId=i.entryId
      JOIN members m ON m.id=l.authorId WHERE i.id=? AND ((l.status='active' AND m.active=1)
        OR l.authorId=? OR ?='admin')
      UNION ALL
      SELECT CASE WHEN v.thumb=? THEN v.thumbMime ELSE v.previewMime END AS mime
        ${metadataOnly ? '' : ',CASE WHEN v.thumb=? THEN v.thumbData ELSE v.previewData END AS data'}
      FROM image_index v
      LEFT JOIN listing_images i ON i.id=v.listingRef
      LEFT JOIN listings l ON l.entryId=i.entryId
      LEFT JOIN members m ON m.id=l.authorId
      WHERE (v.thumb=? OR v.preview=?) AND (v.imageRef IS NOT NULL OR
        (l.status='active' AND m.active=1) OR l.authorId=? OR ?='admin') LIMIT 1`,
    id,
    id,
    session.userId,
    session.role,
    id,
    ...(metadataOnly ? [] : [id]),
    id,
    id,
    session.userId,
    session.role,
  )
  check(image, '图片不存在', 404)
  return image
}
