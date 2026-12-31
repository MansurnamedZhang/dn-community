import { categories, type Entry, type TopicType } from './model'
import { topicTypes } from './topics'

export type PostDraft = {
  kind: 'topic' | 'note'
  topicType: TopicType
  category: string
  title: string
  body: string
  photoCount: number
  hasVideo?: boolean
  attempt?: { id: string; pending: boolean; replayable: boolean }
}

export function postDraftKey(base: string, shared: boolean, id: string, slot: 'draft' | 'pending' = 'draft') {
  return id ? 'dn-event-v1:' + JSON.stringify([base, shared, id]) + ':post:' + slot : ''
}

// Both modes share one editable document. Only the photo count survives a restart.
function clean(data: PostDraft): PostDraft | undefined {
  if (!data || (data.kind !== 'note' && data.kind !== 'topic')) return
  const { kind, title, body, category, topicType, photoCount, attempt } = data
  if (
    typeof title !== 'string' ||
    title.length > 120 ||
    typeof body !== 'string' ||
    body.length > 4000 ||
    !categories.some((item) => item === category) ||
    !topicTypes.includes(topicType) ||
    !Number.isInteger(photoCount) ||
    photoCount < 0 ||
    photoCount > 3
  )
    return
  const draft: PostDraft = { kind, title, body, category, topicType, photoCount }
  if (data.hasVideo === true) draft.hasVideo = true
  if (attempt) {
    const { id, pending, replayable } = attempt
    if (
      typeof id !== 'string' ||
      !/^[A-Za-z0-9_-]{16,80}$/.test(id) ||
      typeof pending !== 'boolean' ||
      typeof replayable !== 'boolean'
    )
      return
    draft.attempt = { id, pending, replayable }
  }
  return draft
}

function readSlot(key: string) {
  const raw = uni.getStorageSync(key)
  if (!raw) return
  // Treat malformed legacy JSON the same way during reads and compare-before-write.
  // Storage access errors still abort writes to protect a possibly newer draft.
  try {
    return clean(JSON.parse(raw))
  } catch {
    return
  }
}

export function samePostDraft(a?: PostDraft, b?: PostDraft) {
  return JSON.stringify(a && clean(a)) === JSON.stringify(b && clean(b))
}

export function readPostDraft(key: string) {
  if (!key) return
  try {
    return readSlot(key)
  } catch {
    // Missing storage or invalid data must not block opening the editor.
  }
}

// A delayed success or an older page leaving must not delete a newer draft.
export function updatePostDraft(key: string, expected?: PostDraft, next?: PostDraft) {
  if (!key) return false
  try {
    if (!samePostDraft(readSlot(key), expected)) return false
    if (!next) uni.removeStorageSync(key)
    else {
      const value = clean(next)
      if (!value) return false
      uni.setStorageSync(key, JSON.stringify(value))
    }
    return true
  } catch {
    return false
  }
}

export function newPostId() {
  return (
    'post_' +
    Date.now().toString(36) +
    '_' +
    Array.from({ length: 4 }, () =>
      Math.floor(Math.random() * 0x100000000)
        .toString(36)
        .padStart(7, '0'),
    ).join('')
  )
}

export function publishedPost(entries: Entry[], author: string, attempt?: PostDraft['attempt']) {
  if (!author || !attempt?.replayable) return
  return entries.find((item) => item.authorId === author && item.clientPostId === attempt.id)?.id
}
