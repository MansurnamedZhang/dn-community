import { computed, reactive, watch } from 'vue'
import { state } from './store'
import type { Reply } from './model'

// Drafts survive list reordering and filters, but never outlive the current
// identity or enter persistent storage.
// Share the pending flag too, so remounting a story cannot submit the same draft twice.
type CommentDraft = { text: string; code: string; sending: boolean }
export const commentDrafts = reactive(new Map<string, CommentDraft>())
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
