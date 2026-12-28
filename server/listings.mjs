import { randomUUID } from 'node:crypto'
import { listingCategories } from '../src/lib/model.ts'
import { check, image, text } from './input.mjs'
import { signImage } from './image-access.mjs'

// Older servers read entries and images unconditionally. Keep listings outside both tables.
export const listingSchema = `
  CREATE TABLE IF NOT EXISTS listings (
    entryId TEXT PRIMARY KEY, authorId TEXT NOT NULL REFERENCES members,
    title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL,
    images TEXT NOT NULL, createdAt INTEGER NOT NULL,
    priceFen INTEGER CHECK(priceFen IS NULL OR (typeof(priceFen)='integer' AND priceFen BETWEEN 0 AND 99999999)),
    contact TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','hidden','sold')),
    updatedAt INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS listing_images (
    id TEXT PRIMARY KEY, entryId TEXT NOT NULL REFERENCES listings(entryId) ON DELETE CASCADE,
    mime TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE INDEX IF NOT EXISTS listing_images_by_entry ON listing_images(entryId);
`

export function listingsFor(sql, me, session) {
  if (!me.active) return []
  return sql
    .all(
      `SELECT l.entryId AS id, l.authorId, l.title, l.body, l.category, l.images, l.createdAt,
        l.priceFen, l.status, l.updatedAt, CASE WHEN l.authorId=? THEN l.contact END AS contact
      FROM listings l JOIN members m ON m.id=l.authorId
      WHERE (l.status='active' AND m.active=1) OR l.authorId=? OR ?='admin'
      ORDER BY l.updatedAt DESC, l.rowid DESC`,
      me.id,
      me.id,
      me.role,
    )
    .map(({ contact, images, ...listing }) => ({
      ...listing,
      images: JSON.parse(images).map((path) => signImage(session, path)),
      ...(listing.authorId === me.id && { contact }),
    }))
}

export function hideMemberListings(sql, memberId, now) {
  sql.run(
    `UPDATE listings SET status='hidden', updatedAt=max(updatedAt+1, ?)
    WHERE status='active' AND authorId=?`,
    now,
    memberId,
  )
}

function listingImages(sql, authorId, now, images, previous) {
  check(Array.isArray(images) && images.length <= 3, '最多上传 3 张图片')
  const removed = new Set(previous)
  const uploads = []
  const paths = images.map((value) => {
    if (typeof value === 'string' && value.startsWith('/api/images/')) {
      const match = /^(\/api\/images\/[a-f0-9]{48})\?access=(\d{1,16})\.[a-f0-9]{64}$/.exec(value)
      check(match && removed.delete(match[1]), '只能保留此条目中已有的图片，且不能重复')
      const session = sql.get(
        'SELECT rowid, imageKey FROM sessions WHERE rowid=? AND userId=? AND expires>?',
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

function saveListing(sql, me, input, now, current) {
  const title = text(input.title, '标题', 60)
  const body = text(input.body, '介绍', 2000)
  const contact = text(input.contact, '联系方式', 100)
  const { category, priceFen, images = [] } = input
  check(listingCategories.includes(category), '请选择有效的橱窗分类')
  check(
    priceFen === null || (Number.isInteger(priceFen) && priceFen >= 0 && priceFen <= 99999999),
    '请填写有效价格，最高 999999.99 元',
  )
  const previous = current ? JSON.parse(current.images) : []
  check(!previous.length || input.images !== undefined, '请确认需要保留的图片')
  const { paths, uploads, removed } = listingImages(sql, me.id, now, images, previous)
  const entryId = current?.id ?? randomUUID()
  if (current) {
    sql.run(
      `UPDATE listings SET title=?, body=?, category=?, images=?, priceFen=?, contact=?,
        updatedAt=max(updatedAt+1, ?) WHERE entryId=?`,
      title,
      body,
      category,
      paths,
      priceFen,
      contact,
      now,
      entryId,
    )
    for (const path of removed) {
      sql.run(
        'DELETE FROM listing_images WHERE id=? AND entryId=?',
        path.slice('/api/images/'.length),
        entryId,
      )
    }
  } else {
    sql.run(
      `INSERT INTO listings(entryId, authorId, title, body, category, images, createdAt, priceFen, contact, status, updatedAt)
      VALUES(?,?,?,?,?,?,?,?,?,'active',?)`,
      entryId,
      me.id,
      title,
      body,
      category,
      paths,
      now,
      priceFen,
      contact,
      now,
    )
  }
  for (const file of uploads) {
    sql.run('INSERT INTO listing_images VALUES(?,?,?,?)', file.id, entryId, file.mime, file.data)
  }
  return { entryId }
}

// The caller runs the version check and all related writes in one write transaction.
export function listingAction(sql, me, input, now) {
  check(me.active, '成员资格已停用', 403)
  if (input.type === 'createListing') return saveListing(sql, me, input, now)
  const id = text(input.entryId, '橱窗编号', 80)
  const current = sql.get(
    `SELECT l.entryId AS id, l.authorId, l.images, l.updatedAt, l.contact, l.status, m.active
    FROM listings l JOIN members m ON m.id=l.authorId
    WHERE l.entryId=?`,
    id,
  )
  check(current, '橱窗内容不存在或已移除', 404)
  if (input.type === 'listingContact') {
    check(
      current.authorId === me.id || (current.status === 'active' && current.active),
      '橱窗内容不存在或已下架',
      404,
    )
    return { contact: current.contact }
  }
  check(current.authorId === me.id, '只能修改自己的橱窗内容', 403)
  check(Number.isSafeInteger(input.updatedAt), '缺少有效的更新时间，请刷新页面')
  check(current.updatedAt === input.updatedAt, '橱窗内容已更新，请刷新后再操作', 409)
  if (input.type === 'editListing') return saveListing(sql, me, input, now, current)
  check(
    input.type === 'listingStatus' && ['active', 'hidden', 'sold'].includes(input.status),
    '请选择有效状态',
  )
  if (current.status !== input.status) {
    sql.run(
      'UPDATE listings SET status=?, updatedAt=max(updatedAt+1, ?) WHERE entryId=?',
      input.status,
      now,
      id,
    )
  }
}
