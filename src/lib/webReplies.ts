import { computed, reactive, watch } from 'vue'
import { state } from './store'
import type { Reply } from './model'

// Drafts survive list reordering and filters, but never outlive the current
// identity or enter persistent storage.
export const commentDrafts = reactive(new Map<string, string>())
watch([() => state.me.id, () => state.me.active], () => commentDrafts.clear(), { flush: 'sync' })

export const repliesByEntry = computed(() => {
  const groups = new Map<string, Reply[]>()
  for (const comment of state.comments) {
    const list = groups.get(comment.entryId)
    if (list) list.push(comment)
    else groups.set(comment.entryId, [comment])
  }
  for (const list of groups.values()) list.sort((a, b) => a.createdAt - b.createdAt)
  return groups
})
