import { createHmac, timingSafeEqual } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { check, image } from './input.mjs'
import { blockedEvents, viewerParams } from './event-access.mjs'

// Native <image> requests cannot attach the bearer token. Sign just this path with
// a per-session key that can be rotated independently of the login credentials.
function signature(key, path) {
  return createHmac('sha256', key).update(path).digest()
}

function signedPath(session, path, suffix) {
  const mac = signature(session.imageKey, path + suffix).toString('hex')
  return path + '?access=' + session.rowid + '.' + mac + suffix
}

export function signImage(session, path) {
  return path.startsWith('/api/images/') ? signedPath(session, path, '') : path
}

// Include the media kind in the signed payload so an image cannot authorize a video.
const videoSuffix = '&video=1'
export function signVideo(session, id) {
  return signedPath(session, '/api/images/' + id, videoSuffix)
}

export function replacementImages(sql, authorId, now, images, previous) {
  check(Array.isArray(images) && images.length <= 3, '最多上传 3 张图片')
  const removed = new Set(previous)
  const uploads = []
  const paths = images.map((value) => {
    // Only seed events have packaged photos. They cannot be added to arbitrary posts.
    if (typeof value === 'string' && value.startsWith('/static/') && removed.delete(value)) return value
    if (typeof value === 'string' && value.startsWith('/api/images/')) {
      const match = /^(\/api\/images\/[a-f0-9]{48})\?access=(\d{1,16})\.[a-f0-9]{64}$/.exec(value)
      check(match && removed.delete(match[1]), '只能保留此条目中已有的图片，且不能重复')
      const session = sql.get(
        `SELECT rowid, imageKey FROM sessions WHERE rowid=? AND userId=? AND expires>?
         AND NOT EXISTS (SELECT 1 FROM session_scopes WHERE hash=sessions.hash AND identityOnly=1)`,
        match[2],
        authorId,
        now,
      )
      check(session && signImage(session, match[1]) === value, '图片访问凭证无效，请刷新页面')
      return match[1]
    }
    const upload = image(value)
    uploads.push(upload)
    return '/api/images/' + upload.id
  })
  return { paths: JSON.stringify(paths), removed, uploads }
}

export function mediaSession(sql, url, path, video = false) {
  const access = new URLSearchParams(url.slice(path.length)).get('access')
  const match = /^(\d{1,16})\.([a-f0-9]{64})$/.exec(access)
  const session =
    match &&
    sql.get(
      `SELECT s.imageKey, s.userId, m.role FROM sessions s JOIN community_members m ON s.userId=m.id
    WHERE s.rowid=? AND s.expires>? AND m.active=1
    AND NOT EXISTS (SELECT 1 FROM session_scopes WHERE hash=s.hash AND identityOnly=1)`,
      match[1],
      Date.now(),
    )
  check(
    session &&
      timingSafeEqual(
        signature(session.imageKey, path + (video ? videoSuffix : '')),
        Buffer.from(match[2], 'hex'),
      ),
    video ? '视频访问凭证无效，请刷新页面' : '图片访问凭证无效，请刷新页面',
    403,
  )
  return session
}

export function readImage(sql, url, path, metadataOnly = false) {
  const session = mediaSession(sql, url, path)
  const id = path.slice('/api/images/'.length)
  const image = sql.get(
    `WITH blocked AS (${blockedEvents})
      SELECT mime${metadataOnly ? '' : ',data'} FROM images
      WHERE id=? AND entryId NOT IN (SELECT entryId FROM blocked) UNION ALL
      SELECT i.mime${metadataOnly ? '' : ',i.data'} FROM listing_images i JOIN listings l ON l.entryId=i.entryId
      JOIN members m ON m.id=l.authorId WHERE i.id=? AND ((l.status='active' AND m.active=1)
        OR l.authorId=? OR ?='admin')
      UNION ALL
      SELECT CASE WHEN v.thumb=? THEN v.thumbMime ELSE v.previewMime END AS mime
        ${metadataOnly ? '' : ',CASE WHEN v.thumb=? THEN v.thumbData ELSE v.previewData END AS data'}
      FROM image_index v
      LEFT JOIN images original ON original.id=v.imageRef
      LEFT JOIN listing_images i ON i.id=v.listingRef
      LEFT JOIN listings l ON l.entryId=i.entryId
      LEFT JOIN members m ON m.id=l.authorId
      WHERE (v.thumb=? OR v.preview=?) AND ((v.imageRef IS NOT NULL AND original.entryId NOT IN (SELECT entryId FROM blocked)) OR
        (l.status='active' AND m.active=1) OR l.authorId=? OR ?='admin') LIMIT 1`,
    ...viewerParams(session.role, session.userId),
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
