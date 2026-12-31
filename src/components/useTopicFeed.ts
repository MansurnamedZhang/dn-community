import { computed, ref, shallowRef, watch, type Ref } from 'vue'
import type { Entry, Snapshot, TopicStatus, TopicType } from '../lib/model'
import { compareTopicPins, isTopicOpen, topicStatuses, topicTypeOf, topicTypes } from '../lib/topics'

export type TypeFilter = TopicType | 'all'
export type StatusFilter = TopicStatus | 'all'
export type PostOrder = 'latest' | 'waiting' | 'progress' | 'popular'
export type Participation = 'all' | 'mine' | 'replied' | 'followed'

function latestUpdate(entry: Entry) {
  const updates = entry.topic?.updates
  return updates?.[updates.length - 1]
}

// Keep histories and private lists of interested members out of the badge component.
export function topicPreview(entry: Entry) {
  if (entry.kind !== 'topic') return
  const tools = entry.engagement
  return {
    type: topicTypeOf(entry),
    status: entry.topic?.status,
    pinnedAt: entry.topic?.pinnedAt,
    open: isTopicOpen(entry),
    note: tools?.summary || latestUpdate(entry)?.note,
    summary: !!tools?.summary,
    accepted: !!tools?.acceptedId,
    assigned: !!tools?.handlerId,
    following: !!tools?.follow,
    responses: tools?.responseCount || 0,
  }
}
export type TopicPreview = NonNullable<ReturnType<typeof topicPreview>>

function counts<K extends string>(
  keys: readonly K[],
  entries: Entry[],
  keyOf: (entry: Entry) => K | undefined,
) {
  if (!keys.length) return []
  const totals = new Map<K, number>()
  for (const entry of entries) {
    const key = keyOf(entry)
    if (key) totals.set(key, (totals.get(key) || 0) + 1)
  }
  return [
    { key: 'all' as const, count: entries.length },
    ...keys.map((key) => ({ key, count: totals.get(key) || 0 })),
  ]
}

const pageSize = 16
export function useTopicFeed(
  state: Snapshot,
  mode: Ref<number>,
  category: () => string,
  navigate: (url: string) => void,
) {
  const type = ref<TypeFilter>('all')
  const status = ref<StatusFilter>('all')
  const order = ref<PostOrder>('latest')
  const relation = ref<Participation>('all')
  const collapsed = ref(false)
  const limit = ref(pageSize)
  const readingIds = shallowRef<Set<string>>()

  function reset() {
    type.value = 'all'
    status.value = 'all'
    order.value = 'latest'
    relation.value = 'all'
    collapsed.value = false
    readingIds.value = undefined
  }
  watch(mode, reset, { flush: 'sync' })
  watch([mode, category, type, status, order, relation], () => {
    limit.value = pageSize
    readingIds.value = undefined
  })
  watch(
    () => state.topicTools,
    (enabled) => {
      if (!enabled && relation.value === 'followed') relation.value = 'all'
    },
  )

  function selectType(next: TypeFilter) {
    if (type.value === next) return
    type.value = next
    status.value = 'all'
  }

  // One pass for the whole feed, including the mobile comment counts and popularity scores.
  const replies = computed(() => {
    const index = new Map<string, { count: number; mine: boolean; latest: number; other: boolean }>()
    const authors = new Map(state.entries.map((e) => [e.id, e.authorId]))
    for (const c of state.comments) {
      const row = index.get(c.entryId) || { count: 0, mine: false, latest: 0, other: false }
      row.count++
      row.mine ||= c.authorId === state.me.id
      row.other ||= c.authorId !== authors.get(c.entryId)
      row.latest = Math.max(row.latest, c.createdAt)
      index.set(c.entryId, row)
    }
    return index
  })
  const popularity = (e: Entry) => e.likes.length + (replies.value.get(e.id)?.count || 0) * 2
  const progress = (e: Entry) =>
    Math.max(
      latestUpdate(e)?.createdAt || 0,
      e.engagement?.updatedAt || 0,
      replies.value.get(e.id)?.latest || 0,
    )
  const channelPosts = computed(() => {
    const channel = category()
    return state.entries.filter((e) => e.kind !== 'event' && (!channel || e.category === channel))
  })
  const entries = computed(() => {
    const id = state.me.id
    return channelPosts.value.filter((entry) => {
      if (mode.value === 1) return entry.kind === 'note'
      if (mode.value === 2) {
        const mine = entry.authorId === id
        const replied = replies.value.get(entry.id)?.mine
        const followed = entry.kind === 'topic' && !!entry.engagement?.follow
        if (relation.value === 'mine') return mine
        if (relation.value === 'replied') return replied
        if (relation.value === 'followed') return followed
        return (
          mine ||
          replied ||
          followed ||
          entry.likes.includes(id) ||
          entry.engagement?.responded ||
          entry.engagement?.handlerId === id ||
          entry.topic?.updates.some((item) => item.actorId === id)
        )
      }
      if (entry.kind !== 'topic') return false
      if (order.value === 'waiting') {
        const stage = entry.topic?.status
        return (stage === 'seeking' || stage === 'recruiting') && !replies.value.get(entry.id)?.other
      }
      return order.value !== 'progress' || progress(entry) > 0
    })
  })
  const typed = computed(() =>
    mode.value === 0 && type.value !== 'all'
      ? entries.value.filter((entry) => topicTypeOf(entry) === type.value)
      : entries.value,
  )
  const sorted = computed(() => {
    const list =
      status.value !== 'all'
        ? typed.value.filter((entry) => entry.topic?.status === status.value)
        : typed.value.slice()
    if (order.value === 'waiting') return list.sort((a, b) => a.createdAt - b.createdAt)
    if (order.value === 'progress')
      return list.sort((a, b) => progress(b) - progress(a) || b.createdAt - a.createdAt)
    return list.sort(
      (a, b) =>
        (mode.value === 0 ? compareTopicPins(a, b) : 0) ||
        (order.value === 'popular' ? popularity(b) - popularity(a) : 0) ||
        b.createdAt - a.createdAt,
    )
  })
  // Keep only IDs while reading. A refresh must still remove deleted or inaccessible posts immediately.
  const current = computed(() => {
    const ids = readingIds.value
    if (!ids) return sorted.value
    const kept = sorted.value.filter((e) => ids.has(e.id) || e.authorId === state.me.id)
    return kept.length ? kept : sorted.value
  })
  const pending = computed(() => sorted.value.length - current.value.length)
  function setReading(away: boolean) {
    if (!away) {
      if (!pending.value) readingIds.value = undefined
    } else if (!readingIds.value && sorted.value.length) {
      readingIds.value = new Set(state.entries.map((e) => e.id))
    }
  }
  function showNew() {
    readingIds.value = undefined
  }
  const pinCount = computed(() => {
    if (mode.value !== 0 || order.value === 'waiting' || order.value === 'progress') return 0
    let count = 0
    while (current.value[count]?.topic?.pinnedAt) count++
    return count
  })
  const posts = computed(() =>
    collapsed.value && pinCount.value ? current.value.slice(pinCount.value) : current.value,
  )
  const visible = computed(() => posts.value.slice(0, limit.value))
  function loadMore() {
    limit.value += pageSize
  }

  const filters = computed(() => ({
    mode: mode.value,
    type: type.value,
    status: status.value,
    types: mode.value === 0 ? counts(topicTypes, entries.value, topicTypeOf) : [],
    statuses:
      type.value === 'all' ? [] : counts(topicStatuses[type.value], typed.value, (e) => e.topic?.status),
    order: order.value,
    relation: relation.value,
    canFollow: !!state.topicTools,
    collapsed: collapsed.value,
    pinCount: pinCount.value,
    pending: pending.value,
  }))
  const empty = computed(() => {
    if (sorted.value.length) return
    const count = (kind: 'topic' | 'note') => channelPosts.value.filter((e) => e.kind === kind).length
    return {
      filtered: !!category() || type.value !== 'all' || order.value !== 'latest' || relation.value !== 'all',
      topics: mode.value === 0 ? 0 : count('topic'),
      notes: mode.value === 1 ? 0 : count('note'),
    }
  })
  function writePath(kind = mode.value === 1 ? 'note' : 'topic') {
    const channel = category()
    return (
      '/pages/write?kind=' +
      kind +
      (channel ? '&category=' + encodeURIComponent(channel) : '') +
      (mode.value === 0 && type.value !== 'all' ? '&topicType=' + type.value : '')
    )
  }
  function chooseWrite() {
    if (mode.value !== 2) return navigate(writePath())
    const paths = [writePath('topic'), writePath('note')]
    uni.showActionSheet({
      itemList: ['发话题 · 想听建议，跟进结果', '发动态 · 晒近况，打个招呼'],
      success: ({ tapIndex }) => {
        if (paths[tapIndex]) navigate(paths[tapIndex])
      },
    })
  }
  return {
    filters,
    empty,
    posts,
    visible,
    loadMore,
    setReading,
    showNew,
    replies,
    popularity,
    status,
    order,
    relation,
    collapsed,
    selectType,
    reset,
    writePath,
    chooseWrite,
  }
}

export type TopicFilterOptions = ReturnType<typeof useTopicFeed>['filters']['value']
export type EmptyOptions = ReturnType<typeof useTopicFeed>['empty']['value']
