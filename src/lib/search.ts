import { computed } from 'vue'
import { state, eventTime } from './store'
import { identityText } from './memberBadges'
import { priceLabel } from './money'
import { commentParts } from './stickers'
import type { Entry, Listing } from './model'

export interface CommentMatch {
  id: string
  before: string
  keyword: string
  after: string
}

export interface SearchHit {
  id: string
  type: string
  text: string
  subtitle: string
  comment?: CommentMatch
}

type CommentText = { id: string; text: string }
const labels = { event: '活动', topic: '话题', note: '动态' }

// Rebuild on snapshot changes, not on each keystroke. Only index visible posts and their replies.
const index = computed(() => {
  const names = new Map(state.members.map((user) => [user.id, identityText(user)]))
  const byEntry = new Map<string, CommentText[]>()
  function prepare(item: Entry | Listing) {
    const author = names.get(item.authorId) ?? '社区成员'
    const fields = [item.title, item.body, item.category]
    const comments: CommentText[] = []
    if ('kind' in item) {
      byEntry.set(item.id, comments)
      if (item.location) fields.push(item.location)
      for (const block of item.program?.blocks ?? []) {
        fields.push(block.title ?? '', block.text ?? '')
        for (const part of block.items ?? []) fields.push(part.label, part.text)
      }
    }
    fields.push(author)
    return { item, author, content: fields.join(' '), comments }
  }
  const entries = state.entries.filter((e) => !e.hidden).map(prepare)
  for (const reply of state.comments) {
    const comments = byEntry.get(reply.entryId)
    if (!comments) continue
    const text = commentParts(reply.body).text.replace(/\s+/g, ' ').trim()
    if (text) comments.push({ id: reply.id, text })
  }
  const listings = state.listings.filter((e) => e.status === 'active').map(prepare)
  return [...entries, ...listings]
})

function findComment(comments: CommentText[], term: RegExp): CommentMatch | undefined {
  // Snapshots order replies oldest first. Show just the most recent matching reply.
  for (let i = comments.length - 1; i >= 0; i--) {
    const { id, text } = comments[i]
    const match = term.exec(text)
    if (!match) continue
    const left = Array.from(text.slice(0, match.index))
    const right = Array.from(text.slice(match.index + match[0].length))
    return {
      id,
      before: (left.length > 5 ? '…' : '') + left.slice(-5).join(''),
      keyword: match[0],
      after: right.slice(0, 32).join('') + (right.length > 32 ? '…' : ''),
    }
  }
}

export function searchContent(query: string, people: SearchHit[] = []): SearchHit[] {
  const word = query.trim()
  if (!word) return []
  // Literal, case-insensitive matches with offsets into the original text, including emoji.
  const term = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
  const hits: SearchHit[] = []
  const commentHits: SearchHit[] = []
  for (const { item, author, content, comments } of index.value) {
    const direct = term.test(content)
    const comment = direct ? undefined : findComment(comments, term)
    if (!direct && !comment) continue
    const subtitle = [author]
    if (!('kind' in item)) subtitle.push(item.category, priceLabel(item.priceFen))
    else if (item.kind === 'event') {
      subtitle.push(eventTime(item.startsAt!))
      if (item.feeFen) subtitle.push(priceLabel(item.feeFen) + '/人')
      if (item.location) subtitle.push(item.location)
    } else subtitle.push(item.category)
    const group = direct ? hits : commentHits
    group.push({
      id: item.id,
      type: 'kind' in item ? labels[item.kind] : '橱窗',
      text: item.title || item.body || '图片分享',
      subtitle: subtitle.join(' · '),
      comment,
    })
  }
  // Keep the original results ahead of comment-only hits, including the desktop Enter target.
  return hits.concat(people, commentHits)
}
