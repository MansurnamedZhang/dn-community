import { computed, ref, watch, type Ref } from 'vue'
import type { Entry, Snapshot, TopicStatus, TopicType } from '../lib/model'
import { compareTopicPins, isTopicOpen, topicStatuses, topicTypeOf, topicTypes } from '../lib/topics'

export type TypeFilter = TopicType | 'all'
export type StatusFilter = TopicStatus | 'all'

// Keep full progress histories out of the mini program's nested list components.
export function topicPreview(entry: Entry) {
  const topic = entry.topic
  if (entry.kind !== 'topic' || !topic || (topic.type === 'discussion' && !topic.pinnedAt)) return
  const { type, status, pinnedAt, updates } = topic
  return { type, status, pinnedAt, open: isTopicOpen(entry), note: updates[updates.length - 1]?.note }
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

export function useTopicFeed(
  state: Snapshot,
  mode: Ref<number>,
  category: () => string,
  score?: (entry: Entry) => number,
) {
  const type = ref<TypeFilter>('all')
  const status = ref<StatusFilter>('all')
  watch(mode, () => {
    type.value = 'all'
    status.value = 'all'
  })
  function selectType(next: TypeFilter) {
    if (type.value === next) return
    type.value = next
    status.value = 'all'
  }

  const entries = computed(() => {
    const channel = category()
    const id = state.me.id
    const engaged =
      mode.value === 2 ? new Set(state.comments.filter((c) => c.authorId === id).map((c) => c.entryId)) : null
    return state.entries.filter((entry) => {
      if (entry.kind === 'event' || (channel && entry.category !== channel)) return false
      if (engaged)
        return (
          entry.authorId === id ||
          entry.likes.includes(id) ||
          engaged.has(entry.id) ||
          entry.topic?.updates.some((item) => item.actorId === id)
        )
      return entry.kind === (mode.value === 0 ? 'topic' : 'note')
    })
  })
  const typed = computed(() =>
    mode.value === 0 && type.value !== 'all'
      ? entries.value.filter((entry) => topicTypeOf(entry) === type.value)
      : entries.value,
  )
  // Counts ignore the filter they describe, so zero-result selections can be changed in place.
  const types = computed(() => counts(topicTypes, entries.value, topicTypeOf))
  const statuses = computed(() =>
    type.value === 'all'
      ? []
      : counts(topicStatuses[type.value], typed.value, (entry) => entry.topic?.status),
  )
  const filters = computed(() => ({
    type: type.value,
    status: status.value,
    types: types.value,
    statuses: statuses.value,
  }))
  const posts = computed(() => {
    const topics = mode.value === 0
    const list =
      topics && status.value !== 'all'
        ? typed.value.filter((entry) => entry.topic?.status === status.value)
        : typed.value.slice()
    return list.sort(
      (a, b) =>
        (topics ? compareTopicPins(a, b) : 0) ||
        (score ? score(b) - score(a) : 0) ||
        b.createdAt - a.createdAt,
    )
  })
  function writePath() {
    const channel = category()
    return (
      '/pages/write?kind=' +
      (mode.value === 1 ? 'note' : 'topic') +
      (channel ? '&category=' + encodeURIComponent(channel) : '') +
      (mode.value === 0 && type.value !== 'all' ? '&topicType=' + type.value : '')
    )
  }
  return { posts, filters, type, status, selectType, writePath }
}

export type TopicFilterOptions = ReturnType<typeof useTopicFeed>['filters']['value']
