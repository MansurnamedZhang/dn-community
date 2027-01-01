import { sessionHash } from './access.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { signImage } from './image-access.mjs'
import { makePhotoVariants } from './photo-variants.mjs'

// Immutable originals keep their existing URLs. Foreign keys remove all derived data with the source.
export const imageIndexSchema = `
  CREATE TABLE IF NOT EXISTS image_index (
    source TEXT PRIMARY KEY,
    imageRef TEXT UNIQUE REFERENCES images(id) ON DELETE CASCADE,
    listingRef TEXT UNIQUE REFERENCES listing_images(id) ON DELETE CASCADE,
    width INTEGER, height INTEGER, art TEXT, placeholder TEXT,
    thumb TEXT UNIQUE, thumbMime TEXT, thumbData BLOB,
    preview TEXT UNIQUE, previewMime TEXT, previewData BLOB,
    CHECK ((imageRef IS NOT NULL AND imageRef=source AND listingRef IS NULL)
        OR (listingRef IS NOT NULL AND listingRef=source AND imageRef IS NULL))
  );
`

// Exact copies of the public illustrations already shipped in both apps need no private download.
const packaged = new Map([
  ['85dfe824568e79d4fa4d3d5293e69d5532487b412722b09358ece4b63a723e23', 'coffee'],
  ['201133a0df029893c05d8d65086ad3583fdcac398cfa29512592caa71dc43321', 'lake'],
  ['6c1eb83dfaa2574a1bcdf1cf94b1b497f95de3a25b11fb0889ca6cc3b281cc56', 'studio'],
])

export function packagedArt(data, mime) {
  return mime === 'image/png' && packaged.get(createHash('sha256').update(new Uint8Array(data)).digest('hex'))
}

function rendition(value, originalLength, maxBytes) {
  if (!value?.data?.byteLength || value.data.byteLength >= originalLength || value.data.byteLength > maxBytes)
    return [null, null, null]
  return [randomBytes(24).toString('hex'), value.mime, value.data]
}

function indexPhoto(sql, { id, data, mime }, listing) {
  let variants
  const art = packagedArt(data, mime)
  if (art) variants = { width: 1080, height: 420 }
  else {
    try {
      variants = makePhotoVariants(data, mime)
      if (variants === undefined) return
    } catch {
      /* Keep the original available. */
    }
  }
  const [thumb, thumbMime, thumbData] = rendition(variants?.thumb, data.byteLength, 128 * 1024)
  const [preview, previewMime, previewData] = rendition(variants?.preview, data.byteLength, 512 * 1024)
  const hint = variants?.placeholder
  // A null-sized row also records a skipped format, so old files are never decoded on every refresh.
  sql.run(
    `INSERT OR IGNORE INTO image_index
    (source,imageRef,listingRef,width,height,art,placeholder,thumb,thumbMime,thumbData,preview,previewMime,previewData)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    listing ? null : id,
    listing ? id : null,
    variants?.width || null,
    variants?.height || null,
    art || null,
    hint && hint.length <= 1500 ? hint : null,
    thumb,
    thumbMime,
    thumbData,
    preview,
    previewMime,
    previewData,
  )
}

// Agent writes have no member snapshot. Prepare fresh renditions after commit so
// all three images can be mirrored even before the first member opens the post.
export function indexEntryImages(sql, entryId) {
  try {
    const entry = sql.get('SELECT images FROM entries WHERE id=?', entryId)
    for (const path of JSON.parse(entry.images)) {
      const id = path.slice('/api/images/'.length)
      const file = sql.get('SELECT * FROM images WHERE id=? AND entryId=?', id, entryId)
      if (file) indexPhoto(sql, file, false)
    }
  } catch {
    // The original is already committed. A later member snapshot can retry missing renditions.
  }
}

// Never include other members' hidden listings. Load just the authorized IDs, in
// bounded batches, without pulling every blurred placeholder into the Worker.
function imageMetadata(sql, session, { state, entryId }) {
  const sources = new Map()
  for (const group of [state.entries, state.listings]) {
    for (const item of group)
      for (const path of item.images) {
        const id = /^\/api\/images\/([a-f0-9]{48})\?access=/.exec(path)?.[1]
        if (id) sources.set(id, { listing: group === state.listings, fresh: item.id === entryId })
      }
  }
  const ids = [...sources.keys()]
  const fields = 'source,width,height,art,thumb,preview'
  const metadata = {}
  let migrations = 2
  let hintBudget = 12 * 1024
  for (let i = 0; i < ids.length; ) {
    const batch = ids.slice(i, i + (i === 0 ? 12 : 64))
    const cols = i === 0 ? fields + ',placeholder' : fields
    const rows = new Map(
      sql
        .all(
          'SELECT ' + cols + ' FROM image_index WHERE source IN (' + batch.map(() => '?').join(',') + ')',
          ...batch,
        )
        .map((row) => [row.source, row]),
    )
    i += batch.length
    for (const id of batch) {
      const { listing, fresh } = sources.get(id)
      let row = rows.get(id)
      // New uploads get indexed immediately. Also process at most two legacy files per request.
      if (!row && (fresh || migrations > 0)) {
        if (!fresh) migrations--
        const file = sql.get(
          listing ? 'SELECT * FROM listing_images WHERE id=?' : 'SELECT * FROM images WHERE id=?',
          id,
        )
        if (!file) continue
        try {
          indexPhoto(sql, file, listing)
          row = sql.get('SELECT ' + cols + ' FROM image_index WHERE source=?', id)
        } catch {
          // Indexing is optional. Storage pressure must not take the original or a login down with it.
          migrations = 0
          continue
        }
      }
      if (!row?.width) continue
      const info = { width: row.width, height: row.height }
      if (row.art) info.art = row.art
      if (row.thumb) info.thumb = signImage(session, '/api/images/' + row.thumb)
      if (row.preview) info.preview = signImage(session, '/api/images/' + row.preview)
      if (row.placeholder && row.placeholder.length <= hintBudget) {
        hintBudget -= row.placeholder.length
        info.placeholder = row.placeholder
      }
      metadata[id] = info
    }
  }
  return metadata
}

// Called synchronously after the original transaction commits. Each derived row
// is an independent, atomic insert. Failure leaves a usable original-only snapshot.
export function withImageMetadata(sql, result, authorization) {
  const { state, token } = result
  if (!state?.me?.active || state.identityOnly) return result
  const hash = sessionHash(token ? 'Bearer ' + token : authorization)
  const session = sql.get(
    'SELECT rowid,imageKey FROM sessions WHERE hash=? AND userId=? AND expires>?',
    hash,
    state.me.id,
    Date.now(),
  )
  if (!session) return result
  const imageMeta = imageMetadata(sql, session, result)
  if (Object.keys(imageMeta).length) state.imageMeta = imageMeta
  return result
}
