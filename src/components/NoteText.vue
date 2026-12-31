<template>
  <view class="note-text">
    <view class="note-body body">{{ expanded || !preview ? text : preview + '…' }}</view>
    <button
      v-if="preview"
      class="note-expand"
      role="button"
      tabindex="0"
      :aria-expanded="expanded"
      @tap.stop="expanded = !expanded"
      @keydown.enter.prevent="expanded = !expanded"
      @keydown.space.prevent="expanded = !expanded"
    >
      {{ expanded ? '收起全文' : '展开全文' }}
    </button>
  </view>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue'
const props = defineProps<{ text: string }>()
const expanded = ref(false)
const preview = computed(() => {
  // Keep the toggle in sync with actual truncation, including posts with many short lines.
  const lines = props.text.split('\n', 6)
  const chars = Array.from(lines.slice(0, 5).join('\n'))
  return lines.length > 5 || chars.length > 128 ? chars.slice(0, 128).join('').trimEnd() : ''
})
</script>
<style scoped>
.note-text {
  margin-top: 10px;
  color: #273e33;
  font-size: 15px;
  line-height: 1.75;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.note-body {
  white-space: pre-line;
}
.note-expand {
  width: fit-content;
  padding: 4px 8px 4px 0;
  font-size: 14px;
  color: #146c4c;
  font-weight: 600;
}
@media screen and (min-width: 960px) {
  .note-text {
    font-size: 16px;
  }
}
</style>
