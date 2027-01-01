import { check, publicationFields } from './input.mjs'
import { replacementImages } from './image-access.mjs'
import { replaceVideo } from './video.mjs'

const fields = ['type', 'entryId', 'version', 'kind', 'category', 'title', 'body', 'images', 'video']
const imagePrefix = '/api/images/'

function postImages(sql, entry, images, now) {
  const previous = JSON.parse(entry.images)
  const photos =
    images === undefined
      ? { paths: entry.images, uploads: [], removed: new Set() }
      : replacementImages(sql, entry.authorId, now, images, previous)
  const paths = JSON.parse(photos.paths)
  const uploads = new Map(photos.uploads.map((file) => [imagePrefix + file.id, file]))
  let retainedBytes = 0
  for (const [index, path] of previous.entries()) {
    if (!path.startsWith(imagePrefix)) continue
    const id = path.slice(imagePrefix.length)
    if (photos.removed.has(path)) {
      // Re-selecting the same file in the same slot should keep its signed URL and renditions.
      const file = uploads.get(paths[index])
      if (
        !file ||
        !sql.get(
          'SELECT 1 FROM images WHERE id=? AND entryId=? AND mime=? AND data=?',
          id,
          entry.id,
          file.mime,
          file.data,
        )
      )
        continue
      uploads.delete(paths[index])
      photos.removed.delete(path)
      paths[index] = path
    }
    const row = sql.get('SELECT length(data) AS size FROM images WHERE id=? AND entryId=?', id, entry.id)
    check(row, '原图片已失效，请刷新后重新选择', 409)
    retainedBytes += row.size
  }
  return {
    paths: JSON.stringify(paths),
    uploads: [...uploads.values()],
    removed: photos.removed,
    retainedBytes,
  }
}

// Edits and removals check this version inside their write transaction, independently of topic progress.
export function checkPostVersion(sql, entryId, version) {
  const current = sql.get('SELECT postVersion FROM post_edits WHERE entryId=?', entryId)
  check(version === (current?.postVersion ?? 0), '内容已更新，请刷新后核对再操作', 409)
}

export function editPost(sql, me, entry, input, now) {
  check(['topic', 'note'].includes(entry.kind) && input.kind === entry.kind, '只能编辑原有话题或动态')
  check(me.active && me.id === entry.authorId, '只有原作者可以编辑话题或动态', 403)
  check(
    Object.keys(input).every((key) => fields.includes(key)),
    '包含不可编辑的字段',
  )
  checkPostVersion(sql, entry.id, input.version)
  const { category, title, body } = publicationFields(input)
  const { paths, uploads, removed, retainedBytes } = postImages(sql, entry, input.images, now)
  const videoChanged = replaceVideo(sql, entry.id, input.video, uploads, retainedBytes)
  if (
    !videoChanged &&
    paths === entry.images &&
    category === entry.category &&
    title === entry.title &&
    body === entry.body
  )
    return { entryId: entry.id }

  sql.run(
    'UPDATE entries SET category=?,title=?,body=?,images=? WHERE id=?',
    category,
    title,
    body,
    paths,
    entry.id,
  )
  for (const path of removed) {
    if (path.startsWith(imagePrefix))
      sql.run('DELETE FROM images WHERE id=? AND entryId=?', path.slice(imagePrefix.length), entry.id)
  }
  for (const file of uploads)
    sql.run('INSERT INTO images VALUES(?,?,?,?)', file.id, entry.id, file.mime, file.data)
  sql.run(
    `INSERT INTO post_edits(entryId,postVersion,editedAt) VALUES(?,1,?)
     ON CONFLICT(entryId) DO UPDATE SET postVersion=postVersion+1,editedAt=excluded.editedAt`,
    entry.id,
    now,
  )
  return { entryId: entry.id }
}
