import { ref, watch } from 'vue'
import { isShared, state, toast } from './store'

// Keep only opaque IDs for this origin, service mode and member. The current
// authenticated snapshot always determines which items are still accessible.
const key = () => 'dn-hz-saved-v1:' + (isShared.value ? 'shared:' : 'demo:') + state.me.id
export const saved = ref<string[]>([])
function restore() {
  saved.value = []
  if (!state.me.id || !state.me.active) return
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key()) || '[]')
    if (Array.isArray(ids)) saved.value = ids.filter((id) => typeof id === 'string')
  } catch {
    /* Reading browser storage is optional. */
  }
}
watch([() => state.me.id, () => state.me.active], restore, { immediate: true })
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === key()) restore()
})

export const isSaved = (id: string) => saved.value.includes(id)
export function toggleSaved(id: string) {
  if (!state.me.active || !state.entries.some((item) => item.id === id && !item.hidden)) return
  const next = isSaved(id) ? saved.value.filter((item) => item !== id) : [id, ...saved.value]
  try {
    localStorage.setItem(key(), JSON.stringify(next))
    saved.value = next
  } catch {
    toast('当前浏览器无法保存收藏，请检查存储权限')
  }
}
